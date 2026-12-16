import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  evictCachedPdfPage,
  getCachedPdfPage,
  getCanvasRetryDelayMs,
  MAX_CANVAS_AUTO_RETRIES,
  resolveCanvasFallbackState,
  shouldAutoRetryCanvasRender,
  shouldInitializeOverlayOnMountOrActivation,
} from '../src/services/pdfPageCache.ts';

test('canvas automatic retry schedule and bounds prevent infinite retry loops and skip aborts', () => {
  assert.equal(MAX_CANVAS_AUTO_RETRIES, 2);
  assert.equal(getCanvasRetryDelayMs(0), 240);
  assert.equal(getCanvasRetryDelayMs(1), 480);
  assert.equal(getCanvasRetryDelayMs(2), -1);
  assert.equal(getCanvasRetryDelayMs(-1), -1);
  assert.equal(getCanvasRetryDelayMs(Number.NaN), -1);

  assert.equal(
    shouldAutoRetryCanvasRender({
      attempt: 0,
      cancelled: false,
      error: new Error('Canvas buffer lost'),
      canvasReady: false,
    }),
    true
  );

  assert.equal(
    shouldAutoRetryCanvasRender({
      attempt: 1,
      cancelled: false,
      canvasReady: false,
    }),
    true
  );

  assert.equal(
    shouldAutoRetryCanvasRender({
      attempt: MAX_CANVAS_AUTO_RETRIES,
      cancelled: false,
      error: new Error('Still failing'),
      canvasReady: false,
    }),
    false,
    'Retries must stop cleanly once MAX_CANVAS_AUTO_RETRIES is exhausted'
  );

  assert.equal(
    shouldAutoRetryCanvasRender({
      attempt: 0,
      cancelled: true,
      error: new Error('Cancelled'),
      canvasReady: false,
    }),
    false
  );

  const abortErr = new Error('The user aborted a request.');
  abortErr.name = 'AbortError';
  assert.equal(
    shouldAutoRetryCanvasRender({
      attempt: 0,
      cancelled: false,
      error: abortErr,
      canvasReady: false,
    }),
    false
  );

  assert.equal(
    shouldAutoRetryCanvasRender({
      attempt: 0,
      cancelled: false,
      canvasReady: true,
    }),
    false
  );
});

test('shouldInitializeOverlayOnMountOrActivation only triggers when bitmap is painted and overlays are missing', () => {
  assert.equal(
    shouldInitializeOverlayOnMountOrActivation({
      hasTranslateLang: true,
      hasPaintedBitmap: true,
      isBlankScanPage: false,
      translatingOverlay: false,
      overlayCount: 0,
      error: null,
      ocrNotice: null,
    }),
    true
  );

  assert.equal(
    shouldInitializeOverlayOnMountOrActivation({
      hasTranslateLang: true,
      hasPaintedBitmap: false,
      isBlankScanPage: false,
      translatingOverlay: false,
      overlayCount: 0,
      error: null,
      ocrNotice: null,
    }),
    false
  );

  assert.equal(
    shouldInitializeOverlayOnMountOrActivation({
      hasTranslateLang: true,
      hasPaintedBitmap: true,
      isBlankScanPage: true,
      translatingOverlay: false,
      overlayCount: 0,
      error: null,
      ocrNotice: null,
    }),
    false
  );

  assert.equal(
    shouldInitializeOverlayOnMountOrActivation({
      hasTranslateLang: true,
      hasPaintedBitmap: true,
      isBlankScanPage: false,
      translatingOverlay: true,
      overlayCount: 0,
      error: null,
      ocrNotice: null,
    }),
    false
  );

  assert.equal(
    shouldInitializeOverlayOnMountOrActivation({
      hasTranslateLang: true,
      hasPaintedBitmap: true,
      isBlankScanPage: false,
      translatingOverlay: false,
      overlayCount: 4,
      error: null,
      ocrNotice: null,
    }),
    false
  );

  assert.equal(
    shouldInitializeOverlayOnMountOrActivation({
      hasTranslateLang: true,
      hasPaintedBitmap: true,
      isBlankScanPage: false,
      translatingOverlay: false,
      overlayCount: 0,
      error: null,
      ocrNotice: 'OCR fallback message',
    }),
    false
  );
});

test('resolveCanvasFallbackState clearly separates retrying, render-error, loading, overlay-fallback, and ready states', () => {
  assert.equal(
    resolveCanvasFallbackState({
      error: null,
      isAutoRetrying: true,
      hasPaintedBitmap: false,
      overlayNotice: null,
      ocrNotice: null,
      overlayCount: 0,
      showOverlay: true,
      rendering: true,
      translatingOverlay: false,
    }),
    'retrying'
  );

  assert.equal(
    resolveCanvasFallbackState({
      error: 'Unable to render PDF page.',
      isAutoRetrying: false,
      hasPaintedBitmap: false,
      overlayNotice: null,
      ocrNotice: null,
      overlayCount: 0,
      showOverlay: true,
      rendering: false,
      translatingOverlay: false,
    }),
    'render-error'
  );

  assert.equal(
    resolveCanvasFallbackState({
      error: null,
      isAutoRetrying: false,
      hasPaintedBitmap: false,
      overlayNotice: null,
      ocrNotice: null,
      overlayCount: 0,
      showOverlay: true,
      rendering: true,
      translatingOverlay: false,
    }),
    'loading'
  );

  assert.equal(
    resolveCanvasFallbackState({
      error: null,
      isAutoRetrying: false,
      hasPaintedBitmap: true,
      overlayNotice: null,
      ocrNotice: 'OCR could not read text cleanly.',
      overlayCount: 0,
      showOverlay: true,
      rendering: false,
      translatingOverlay: false,
    }),
    'overlay-fallback'
  );

  assert.equal(
    resolveCanvasFallbackState({
      error: null,
      isAutoRetrying: false,
      hasPaintedBitmap: true,
      overlayNotice: null,
      ocrNotice: null,
      overlayCount: 6,
      showOverlay: true,
      rendering: false,
      translatingOverlay: false,
    }),
    'ready'
  );
});

test('evictCachedPdfPage and getCachedPdfPage handle empty or evicted cache entries cleanly', () => {
  const sampleBlob = new Blob(['%PDF-1.4\n'], { type: 'application/pdf' });
  assert.equal(getCachedPdfPage(sampleBlob, 1, 115), null);
  evictCachedPdfPage(sampleBlob, 1, 115);
  assert.equal(getCachedPdfPage(sampleBlob, 1, 115), null);
});

test('PdfPageCanvas and ReaderView preserve container dimensions on error and keep overlay state key-scoped on mount', () => {
  const canvasSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PdfPageCanvas.tsx'),
    'utf8'
  );
  const readerSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ReaderView.tsx'),
    'utf8'
  );

  assert.match(canvasSource, /isOverlayVisible/);
  assert.match(canvasSource, /if \(!el \|\| !isOverlayVisible\) return;/);
  assert.match(canvasSource, /forceRescanRef\.current = true;/);
  assert.doesNotMatch(canvasSource, /setForceRescanFlag/);
  assert.match(canvasSource, /data-fallback-state=\{fallbackState\}/);
  assert.match(
    canvasSource,
    /fallbackState === 'render-error'[\s\S]*className="absolute inset-0/
  );
  assert.match(canvasSource, /primaryRenderSettledKeyRef/);

  assert.match(readerSource, /translatedParasState/);
  assert.match(readerSource, /translatedParasState\.key === cacheKey/);
  assert.match(readerSource, /useLayoutEffect\(\(\) => \{\s*if \(!cacheKey\)/);
  assert.match(readerSource, /setTranslatedParas\(transParas, extractedKey\)/);
});
