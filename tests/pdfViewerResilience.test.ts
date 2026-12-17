import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { detectBlankRenderedBitmap } from '../src/services/pdfPageCache.ts';
import { haveResetKeysChanged } from '../src/components/ErrorBoundary.tsx';
import {
  computeReaderFontSizePx,
  getViewModeScrollPosition,
  loadBookViewerState,
  resolveReaderViewModeKey,
  saveBookViewerState,
  saveViewModeScrollPosition,
  textScaleFromFontScalePercent,
} from '../src/services/sessionStateStore.ts';

function makeMockCanvasContext(width: number, height: number, fillR: number, fillG: number, fillB: number, darkPixels: Array<[number, number]> = []): CanvasRenderingContext2D {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    data[off] = fillR;
    data[off + 1] = fillG;
    data[off + 2] = fillB;
    data[off + 3] = 255;
  }
  for (const [x, y] of darkPixels) {
    if (x >= 0 && x < width && y >= 0 && y < height) {
      const off = (y * width + x) * 4;
      data[off] = 20;
      data[off + 1] = 20;
      data[off + 2] = 20;
      data[off + 3] = 255;
    }
  }
  return {
    getImageData: () => ({ data, width, height, colorSpace: 'srgb' }) as unknown as ImageData,
  } as unknown as CanvasRenderingContext2D;
}

test('detectBlankRenderedBitmap catches blank/undersized pages without misclassifying printed pages', () => {
  assert.equal(detectBlankRenderedBitmap(makeMockCanvasContext(2, 2, 255, 255, 255), 2, 2), true);
  assert.equal(detectBlankRenderedBitmap(makeMockCanvasContext(128, 160, 255, 255, 255), 128, 160), true);

  // One isolated dark sample on grid still counts as blank (< 2), whereas printed strokes mark non-blank
  const stepX = Math.floor(128 / 64); // 2
  const stepY = Math.floor(160 / 80); // 2
  const firstSampleX = Math.floor(stepX / 2); // 1
  const firstSampleY = Math.floor(stepY / 2); // 1
  assert.equal(
    detectBlankRenderedBitmap(
      makeMockCanvasContext(128, 160, 255, 255, 255, [[firstSampleX, firstSampleY]]),
      128,
      160
    ),
    true
  );

  // Sparse ink (multiple dark pixels on grid) => NOT blank
  assert.equal(
    detectBlankRenderedBitmap(
      makeMockCanvasContext(128, 160, 255, 255, 255, [
        [firstSampleX, firstSampleY],
        [firstSampleX + stepX * 4, firstSampleY + stepY * 5],
      ]),
      128,
      160
    ),
    false
  );
});

test('haveResetKeysChanged compares boundary reset key arrays safely', () => {
  assert.equal(haveResetKeysChanged(undefined, undefined), false);
  assert.equal(haveResetKeysChanged([1, 'a'], undefined), true);
  assert.equal(haveResetKeysChanged(undefined, [1, 'a']), true);
  assert.equal(haveResetKeysChanged([1, 'a'], [1, 'a', true]), true);
  assert.equal(haveResetKeysChanged([1, 'a', Number.NaN], [1, 'a', Number.NaN]), false);
  assert.equal(haveResetKeysChanged(['book-1', 2, 115], ['book-1', 3, 115]), true);
});

test('sessionStateStore persists per-book viewer state and independent per-mode scroll positions', () => {
  const backing = new Map<string, string>();
  const mockStorage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => {
      backing.set(k, v);
    },
  };

  assert.equal(resolveReaderViewModeKey('original', false, true, true), 'original-pdf');
  assert.equal(resolveReaderViewModeKey('original', false, false, true), 'original-text');
  assert.equal(resolveReaderViewModeKey('translated', false, true, true), 'translated-pdf');
  assert.equal(resolveReaderViewModeKey('translated', false, true, false), 'translated-text');
  assert.equal(resolveReaderViewModeKey('chapters', false, true, true), 'chapters');
  assert.equal(resolveReaderViewModeKey('converter', false, true, true), 'converter');
  assert.equal(resolveReaderViewModeKey('translated', true, true, true), 'dual-pane');

  assert.equal(textScaleFromFontScalePercent(100), 'normal');
  assert.equal(textScaleFromFontScalePercent(115), 'large');
  assert.equal(textScaleFromFontScalePercent(145), 'xlarge');
  assert.ok(computeReaderFontSizePx(15, 115, 145) > computeReaderFontSizePx(15, 115, 100));

  saveBookViewerState(
    'book-alpha',
    {
      pdfPage: 14,
      chapterIndex: 3,
      fontScalePercent: 125,
      pdfFitWidth: false,
      zoomPercent: 130,
      subTab: 'translated',
      preservePdfLayout: true,
    },
    mockStorage
  );
  saveViewModeScrollPosition('book-alpha', 'original-pdf', 420, mockStorage);
  saveViewModeScrollPosition('book-alpha', 'translated-pdf', 880, mockStorage);
  saveViewModeScrollPosition('book-alpha', 'translated-text', 1560, mockStorage);
  saveViewModeScrollPosition('book-alpha', 'chapters', 95, mockStorage);

  const loaded = loadBookViewerState('book-alpha', mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.pdfPage, 14);
  assert.equal(loaded.chapterIndex, 3);
  assert.equal(loaded.fontScalePercent, 125);
  assert.equal(loaded.pdfFitWidth, false);
  assert.equal(loaded.zoomPercent, 130);

  assert.equal(getViewModeScrollPosition('book-alpha', 'original-pdf', mockStorage), 420);
  assert.equal(getViewModeScrollPosition('book-alpha', 'translated-pdf', mockStorage), 880);
  assert.equal(getViewModeScrollPosition('book-alpha', 'translated-text', mockStorage), 1560);
  assert.equal(getViewModeScrollPosition('book-alpha', 'chapters', mockStorage), 95);
  assert.equal(getViewModeScrollPosition('book-alpha', 'converter', mockStorage), 0);
});

test('PdfPageCanvas keeps canvas mounted cleanly with ErrorBoundary isolation and recovery actions', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/PdfPageCanvas.tsx'), 'utf8');

  assert.equal(/<canvas[^>]*\bkey=/.test(src), false, 'Canvas element must never unmount via changing React keys');
  assert.ok(src.includes('minHeight: \'420px\'') || src.includes("minHeight: '420px'"));
  assert.ok(src.includes('invalidateCachedPdfDocument'));
  assert.ok(src.includes('scope="PDF Page Canvas"'));
  assert.ok(src.includes('scope="Translation Overlay Layer"'));
  assert.ok(src.includes('onAutoRecover'));
  assert.ok(src.includes('Retry Page'));
  assert.ok(src.includes('Reload PDF'));
  assert.ok(src.includes('Switch to Text View'));
});

test('ReaderView and ScanCopyQuickModal decouple view switching cleanly without unmounting PdfPageCanvas', () => {
  const readerSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ReaderView.tsx'), 'utf8');
  const scanSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ScanCopyQuickModal.tsx'), 'utf8');

  assert.equal(/<PdfPageCanvas[^>]*\bkey=/.test(readerSrc), false, 'ReaderView must not pass unmounting key props to PdfPageCanvas');
  assert.equal(/<PdfPageCanvas[^>]*\bkey=/.test(scanSrc), false, 'ScanCopyQuickModal must not pass unmounting key props to PdfPageCanvas');
  assert.ok(readerSrc.includes('scope="Original PDF Viewer"'));
  assert.ok(readerSrc.includes('scope="Translated PDF Viewer"'));
  assert.ok(readerSrc.includes('scope="Translated Text View"'));
  assert.ok(readerSrc.includes('scope="Original Text View"'));
  assert.ok(readerSrc.includes('scope="Chapters List"'));
  assert.ok(readerSrc.includes('scope="Text Converter"'));
  assert.ok(readerSrc.includes('fontScalePercent'));
  assert.ok(readerSrc.includes('pdfFitWidth'));
  assert.ok(scanSrc.includes('scope="Scan PDF Viewer"'));
});

test('PDF page-curl transition physics preserve mounted canvas invariants and respect reduced motion', () => {
  const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  const canvasSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/PdfPageCanvas.tsx'),
    'utf8'
  );
  const readerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ReaderView.tsx'),
    'utf8'
  );

  // Spine-anchored curl stage, leaf keyframes, crease shading, and reduced-motion override in CSS (2D iframe-safe)
  assert.ok(cssSrc.includes('.bb-pdf-curl-stage'));
  assert.equal(/perspective\s*:/.test(cssSrc), false);
  assert.equal(/rotateY\s*\(/.test(cssSrc), false);
  assert.ok(cssSrc.includes('.bb-pdf-curl-leaf-next'));
  assert.ok(cssSrc.includes('.bb-pdf-curl-leaf-prev'));
  assert.ok(cssSrc.includes('.bb-pdf-curl-crease-next'));
  assert.ok(cssSrc.includes('.bb-pdf-curl-crease-prev'));
  assert.ok(cssSrc.includes('@media (prefers-reduced-motion: reduce)'));

  // PdfPageCanvas snapshot curl leaf & crease layers without any <canvas key=...> unmounting
  assert.equal(/<canvas[^>]*\bkey=/.test(canvasSrc), false);
  assert.ok(canvasSrc.includes('data-layer="page-curl-leaf"'));
  assert.ok(canvasSrc.includes('data-layer="page-curl-crease"'));
  assert.ok(canvasSrc.includes('prefers-reduced-motion: reduce'));
  assert.ok(canvasSrc.includes('clearCanvasBuffer(curlCanvasRef.current)'));

  // ReaderView avoids stacking redundant opaque curl sheet atop live PDF bitmap viewer
  assert.ok(readerSrc.includes('isVisualOrigPdf'));
  assert.ok(readerSrc.includes('isVisualTransPdf'));
});

