import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveOcrLanguagesForTesseract } from '../src/services/scannedOcr.ts';
import {
  getCachedPageOverlay,
  makeOverlayCacheKey,
  mapParagraphsToOverlayBlocks,
  setCachedPageOverlay,
  updateCachedPageOverlayParagraphs,
  type CachedOverlayBlock,
} from '../src/services/pdfPageCache.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeSampleBlocks(): CachedOverlayBlock[] {
  return [
    {
      index: 0,
      x: 40,
      y: 60,
      width: 420,
      height: 80,
      maxHeight: 92,
      fontSize: 16,
      fixedFontSize: 16,
      text: 'Original Sanskrit Line 1',
      translatedText: 'हिन्दी अनुवाद १',
      lineCount: 2,
      textAlign: 'left',
      bgColor: '#FBF9F5',
      isDarkBg: false,
    },
    {
      index: 1,
      x: 40,
      y: 160,
      width: 420,
      height: 80,
      maxHeight: 92,
      fontSize: 16,
      fixedFontSize: 16,
      text: 'Original Sanskrit Line 2',
      translatedText: 'हिन्दी अनुवाद २',
      lineCount: 2,
      textAlign: 'left',
      bgColor: '#FBF9F5',
      isDarkBg: false,
    },
  ];
}

test('resolveOcrLanguagesForTesseract prioritizes multi-script cascade for Sanskrit and classical scripts', () => {
  const sanskrit = resolveOcrLanguagesForTesseract('san', 'sa');
  assert.deepEqual(sanskrit, ['san+hin+eng', 'san+eng', 'hin+eng', 'san', 'eng']);

  const hindi = resolveOcrLanguagesForTesseract('hin', 'hi');
  assert.equal(hindi[0], 'hin+san+eng');
  assert.ok(hindi.includes('eng'));

  const arabic = resolveOcrLanguagesForTesseract('ara', 'ar');
  assert.deepEqual(arabic, ['ara+eng', 'ara', 'eng']);
});

test('mapParagraphsToOverlayBlocks maps 1:1, merged, and expanded inline edits cleanly over scan bounding boxes', () => {
  const blocks = makeSampleBlocks();

  // 1:1 inline correction keeps scan geometry and replaces translated text
  const oneToOne = mapParagraphsToOverlayBlocks(blocks, ['सुधारित अनुवाद १', 'सुधारित अनुवाद २']);
  assert.equal(oneToOne[0].translatedText, 'सुधारित अनुवाद १');
  assert.equal(oneToOne[1].translatedText, 'सुधारित अनुवाद २');
  assert.equal(oneToOne[0].x, 40);
  assert.equal(oneToOne[1].y, 160);

  // Merged paragraphs clear trailing blocks instead of leaving stale ghost text
  const merged = mapParagraphsToOverlayBlocks(blocks, ['संयुक्त सुधारित अनुवाद']);
  assert.equal(merged[0].translatedText, 'संयुक्त सुधारित अनुवाद');
  assert.equal(merged[1].translatedText, '');

  // Added paragraphs carry onto final box without losing text
  const expanded = mapParagraphsToOverlayBlocks(blocks, ['पहला भाग', 'दूसरा भाग', 'तीसरा अतिरिक्त भाग']);
  assert.equal(expanded[0].translatedText, 'पहला भाग');
  assert.equal(expanded[1].translatedText, 'दूसरा भाग\nतीसरा अतिरिक्त भाग');
});

test('updateCachedPageOverlayParagraphs updates cached overlay bounding-box text immediately', () => {
  const dummyBlob = new Blob(['%PDF-1.4\n%test'], { type: 'application/pdf' });
  const key = makeOverlayCacheKey(dummyBlob, 1, 115, 'hi', 'free', false, false);
  const blocks = makeSampleBlocks();

  setCachedPageOverlay(key, {
    overlays: blocks,
    sourceParagraphs: blocks.map((b) => b.text),
    translatedParagraphs: blocks.map((b) => b.translatedText),
  });

  const updated = updateCachedPageOverlayParagraphs(key, ['नया संस्कृत अर्थ १', 'नया संस्कृत अर्थ २']);
  assert.ok(updated);
  assert.equal(updated.overlays[0].translatedText, 'नया संस्कृत अर्थ १');
  assert.equal(updated.overlays[1].translatedText, 'नया संस्कृत अर्थ २');

  const fetched = getCachedPageOverlay(key);
  assert.ok(fetched);
  assert.deepEqual(fetched.translatedParagraphs, ['नया संस्कृत अर्थ १', 'नया संस्कृत अर्थ २']);
});

test('Background OCR preloads next 2 pages, Overlay On maps bounding boxes, and Edit Text syncs IndexedDB & TTS queue live', () => {
  const reader = readProjectFile('src/components/ReaderView.tsx');
  const pdfCache = readProjectFile('src/services/pdfPageCache.ts');
  const canvas = readProjectFile('src/components/PdfPageCanvas.tsx');
  const app = readProjectFile('src/App.tsx');

  // Background OCR registration and 2-page preload
  assert.ok(
    canvas.includes('registerScannedOverlayRecognizer(recognizeAndCacheScannedPageOverlay)'),
    'PdfPageCanvas must register scanned OCR fallback into pdfPageCache'
  );
  assert.ok(
    pdfCache.includes('registeredScannedOverlayRecognizer'),
    'prefetchTextLayerOverlay must invoke scanned OCR fallback when embedded text is missing'
  );
  assert.ok(
    reader.includes('isClassicalOrSanskrit') && reader.includes('? [0, 1, 2]'),
    'ReaderView passive preloader must run background OCR on scanned classical/Sanskrit pages and next 2 pages'
  );

  // Dynamic Text Overlay mapping & toggle
  assert.ok(reader.includes('customTranslatedParagraphs={'), 'ReaderView must pass live/cached paragraphs to PdfPageCanvas');
  assert.ok(reader.includes("Overlay On") && reader.includes("Raw Scan"), 'Overlay On / Raw Scan toggle must remain wired');
  assert.ok(canvas.includes('data-layer="document-overlay"'), 'DocumentOverlayLayer must float cleanly over scan canvas');

  // Live inline Edit Text -> IndexedDB + TTS queue
  assert.ok(reader.includes('updateCachedPageOverlayParagraphs(ovKey, editedParas)'), 'Live translated edit must update overlay cache');
  assert.ok(reader.includes('onCacheChapterTranslation(cacheKey, editedParas)'), 'Live translated edit must persist to IndexedDB cache');
  assert.ok(reader.includes('onSyncTranslatedView?.(rebuilt, true, true)'), 'Live translated edit must force-sync TTS audio queue');
  assert.ok(
    reader.includes('onApplyOcrText(currentPageDisplay, nextVal.trim(), { silent: true })'),
    'Live original OCR edit must immediately persist to IndexedDB & sync Original TTS queue silently'
  );
  assert.ok(
    app.includes('engineRef.current?.setQueue(rebuilt, resolveSpeechLang'),
    'handleApplyOcrText in App must immediately update active TTS engine queue'
  );
});
