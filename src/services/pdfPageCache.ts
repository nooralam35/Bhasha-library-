import * as pdfjsLib from 'pdfjs-dist';
import { buildPdfDocumentParams, openPdfDocumentSafely } from './pdfConfig';
import {
  extractPageLayoutBlocks,
  hasReadablePdfParagraphs,
  normalizeOverlayBoundingBoxes,
  sampleBlockBackgroundRgb,
  samplePagePaperBackgroundRgb,
  type PdfLayoutBlock,
} from './pdfLayoutEngine';
import { translateParagraphsAligned } from './translator';
import { yieldToMainThread } from '../utils/asyncYield';
import {
  computeBlobFingerprint,
  getPersistedPageBitmapRecord,
  savePersistedPageBitmapRecord,
} from './multiLayerCache';
import { getOptimizationPolicy } from './resourceOptimizer';
import type { TranslationMode } from '../types';

export interface CachedPdfPage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  logicalWidth: number;
  pageNumber: number;
  zoomKey: string;
  isBlankPage?: boolean;
}

export interface CachedOverlayBlock extends PdfLayoutBlock {
  translatedText: string;
  bgColor: string;
  isDarkBg: boolean;
}

export interface CachedPageOverlay {
  overlays: CachedOverlayBlock[];
  sourceParagraphs: string[];
  translatedParagraphs: string[];
}

const blobIds = new WeakMap<Blob, number>();
let nextBlobId = 1;

export function getPdfBlobId(pdfBlob: Blob): number {
  let id = blobIds.get(pdfBlob);
  if (!id) {
    id = nextBlobId++;
    blobIds.set(pdfBlob, id);
  }
  return id;
}

export function getZoomCacheKey(zoomPercent: number): {
  scale: number;
  dpr: number;
  zoomKey: string;
} {
  const scale = Math.max(0.5, Math.min(2.2, zoomPercent / 100));
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const maxDpr = getOptimizationPolicy().maxPdfDpr;
  const dpr = Math.min(maxDpr, rawDpr);
  return {
    scale,
    dpr,
    zoomKey: `${scale.toFixed(3)}@${dpr.toFixed(2)}`,
  };
}

// Shared PDF.js document LRU cache
const pdfDocPromiseCache = new WeakMap<Blob, Promise<pdfjsLib.PDFDocumentProxy>>();
const pdfDocLruBlobs: Blob[] = [];
const MAX_CACHED_PDF_DOCS = 4;

// High-DPI offscreen rendered page canvas LRU cache
const MAX_CACHED_RENDERED_PAGES = 40;
const renderedPageCache = new Map<string, CachedPdfPage>();
const inFlightPageRenders = new Map<string, Promise<CachedPdfPage>>();

// Hindi Reader overlay cache (only populated & read when translateToLang is active)
const MAX_CACHED_OVERLAYS = 40;
const pageOverlayCache = new Map<string, CachedPageOverlay>();
const inFlightOverlayBuilds = new Map<string, Promise<CachedPageOverlay | null>>();

// Aggressive background prefetch coordinator per PDF blob
const activePrefetchWaveByBlob = new Map<number, { token: number; abort: AbortController }>();

export function invalidateCachedPdfDocument(pdfBlob: Blob): void {
  const blobId = blobIds.get(pdfBlob);
  const existingDocPromise = pdfDocPromiseCache.get(pdfBlob);
  pdfDocPromiseCache.delete(pdfBlob);

  const lruIdx = pdfDocLruBlobs.indexOf(pdfBlob);
  if (lruIdx >= 0) {
    pdfDocLruBlobs.splice(lruIdx, 1);
  }

  existingDocPromise
    ?.then((doc) =>
      (doc as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => {})
    )
    .catch(() => {});

  if (!blobId) return;

  const wave = activePrefetchWaveByBlob.get(blobId);
  if (wave) {
    wave.abort.abort();
    activePrefetchWaveByBlob.delete(blobId);
  }

  const pagePrefix = `${blobId}::p`;
  for (const key of Array.from(renderedPageCache.keys())) {
    if (key.startsWith(pagePrefix)) {
      const entry = renderedPageCache.get(key);
      renderedPageCache.delete(key);
      if (entry) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
    }
  }
  for (const key of Array.from(inFlightPageRenders.keys())) {
    if (key.startsWith(pagePrefix)) {
      inFlightPageRenders.delete(key);
    }
  }

  const overlayPrefix = `${blobId}::ov2::`;
  for (const key of Array.from(pageOverlayCache.keys())) {
    if (key.startsWith(overlayPrefix)) {
      pageOverlayCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightOverlayBuilds.keys())) {
    if (key.startsWith(overlayPrefix)) {
      inFlightOverlayBuilds.delete(key);
    }
  }
}

export async function getSharedPdfDocument(pdfBlob: Blob): Promise<pdfjsLib.PDFDocumentProxy> {
  const existing = pdfDocPromiseCache.get(pdfBlob);
  if (existing) {
    const idx = pdfDocLruBlobs.indexOf(pdfBlob);
    if (idx >= 0) {
      pdfDocLruBlobs.splice(idx, 1);
      pdfDocLruBlobs.push(pdfBlob);
    }
    return existing;
  }

  const loadPromise = (async () => {
    if (!pdfBlob || pdfBlob.size === 0) {
      throw new Error('PDF file is empty (0 bytes). Please reload to download the complete file.');
    }
    const buffer = await pdfBlob.arrayBuffer();
    if (buffer.byteLength < 64) {
      throw new Error(`Downloaded PDF is incomplete (${buffer.byteLength} bytes).`);
    }
    const header = new TextDecoder('ascii').decode(buffer.slice(0, 1024));
    if (!header.includes('%PDF-')) {
      throw new Error('Invalid PDF content: missing %PDF- header.');
    }

    const doc = await openPdfDocumentSafely(async () => {
      const activeBuffer = buffer.byteLength > 0 ? buffer : await pdfBlob.arrayBuffer();
      return buildPdfDocumentParams(new Uint8Array(activeBuffer));
    });

    if (!doc.numPages || doc.numPages < 1) {
      throw new Error('PDF document contains zero renderable pages.');
    }
    return doc;
  })().catch((err) => {
    pdfDocPromiseCache.delete(pdfBlob);
    throw err;
  });

  pdfDocPromiseCache.set(pdfBlob, loadPromise);
  pdfDocLruBlobs.push(pdfBlob);
  while (pdfDocLruBlobs.length > MAX_CACHED_PDF_DOCS) {
    const evictedBlob = pdfDocLruBlobs.shift();
    if (evictedBlob) {
      const evictedPromise = pdfDocPromiseCache.get(evictedBlob);
      pdfDocPromiseCache.delete(evictedBlob);
      evictedPromise
        ?.then((doc) =>
          (doc as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => {})
        )
        .catch(() => {});
    }
  }

  return loadPromise;
}

function makePageCacheKey(pdfBlob: Blob, pageNumber: number, zoomKey: string): string {
  return `${getPdfBlobId(pdfBlob)}::p${pageNumber}::${zoomKey}`;
}

function touchRenderedPage(key: string, entry: CachedPdfPage): void {
  renderedPageCache.delete(key);
  renderedPageCache.set(key, entry);
  while (renderedPageCache.size > MAX_CACHED_RENDERED_PAGES) {
    const oldestKey = renderedPageCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = renderedPageCache.get(oldestKey);
    renderedPageCache.delete(oldestKey);
    if (evicted) {
      evicted.canvas.width = 0;
      evicted.canvas.height = 0;
    }
  }
}

export function getCachedPdfPage(
  pdfBlob: Blob,
  pageNumber: number,
  zoomPercent: number
): CachedPdfPage | null {
  const { zoomKey } = getZoomCacheKey(zoomPercent);
  const key = makePageCacheKey(pdfBlob, pageNumber, zoomKey);
  const hit = renderedPageCache.get(key);
  if (!hit || hit.canvas.width === 0 || hit.canvas.height === 0) {
    if (hit) renderedPageCache.delete(key);
    return null;
  }
  touchRenderedPage(key, hit);
  return hit;
}

export function evictCachedPdfPage(
  pdfBlob: Blob,
  pageNumber: number,
  zoomPercent: number
): void {
  const { zoomKey } = getZoomCacheKey(zoomPercent);
  const key = makePageCacheKey(pdfBlob, pageNumber, zoomKey);
  const hit = renderedPageCache.get(key);
  renderedPageCache.delete(key);
  inFlightPageRenders.delete(key);
  if (hit) {
    hit.canvas.width = 0;
    hit.canvas.height = 0;
  }
}

export const MAX_CANVAS_AUTO_RETRIES = 2;

export function getCanvasRetryDelayMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < 0 || attempt >= MAX_CANVAS_AUTO_RETRIES) {
    return -1;
  }
  return 240 * (attempt + 1);
}

export function shouldAutoRetryCanvasRender(params: {
  attempt: number;
  cancelled: boolean;
  error?: unknown;
  canvasReady: boolean;
}): boolean {
  if (params.cancelled) return false;
  if (params.attempt < 0 || params.attempt >= MAX_CANVAS_AUTO_RETRIES) return false;
  if (params.error) {
    const errName = params.error instanceof Error ? params.error.name : '';
    if (errName === 'AbortError') return false;
    return true;
  }
  return !params.canvasReady;
}

export function shouldInitializeOverlayOnMountOrActivation(params: {
  hasTranslateLang: boolean;
  hasPaintedBitmap: boolean;
  isBlankScanPage: boolean;
  translatingOverlay: boolean;
  overlayCount: number;
  error: string | null;
  ocrNotice: string | null;
}): boolean {
  if (!params.hasTranslateLang) return false;
  if (!params.hasPaintedBitmap) return false;
  if (params.isBlankScanPage) return false;
  if (params.translatingOverlay) return false;
  if (params.overlayCount > 0) return false;
  if (params.error || params.ocrNotice) return false;
  return true;
}

export type CanvasFallbackUiState =
  | 'retrying'
  | 'render-error'
  | 'overlay-fallback'
  | 'loading'
  | 'ready';

export function resolveCanvasFallbackState(params: {
  error: string | null;
  isAutoRetrying: boolean;
  hasPaintedBitmap: boolean;
  overlayNotice: string | null;
  ocrNotice: string | null;
  overlayCount: number;
  showOverlay: boolean;
  rendering: boolean;
  translatingOverlay: boolean;
}): CanvasFallbackUiState {
  if (params.isAutoRetrying && !params.hasPaintedBitmap) return 'retrying';
  if (params.error) return 'render-error';
  if (!params.hasPaintedBitmap) return 'loading';
  if (
    !params.rendering &&
    !params.translatingOverlay &&
    params.showOverlay &&
    params.overlayCount === 0 &&
    Boolean(params.overlayNotice || params.ocrNotice)
  ) {
    return 'overlay-fallback';
  }
  return 'ready';
}

export function detectBlankRenderedBitmap(
  ctx: Pick<CanvasRenderingContext2D, 'getImageData'>,
  width: number,
  height: number
): boolean {
  if (width < 4 || height < 4) return true;
  try {
    const stepX = Math.max(1, Math.floor(width / 64));
    const stepY = Math.max(1, Math.floor(height / 80));
    const data = ctx.getImageData(0, 0, width, height).data;
    let nonWhiteSamples = 0;
    for (let y = Math.floor(stepY / 2); y < height; y += stepY) {
      const rowOff = y * width * 4;
      for (let x = Math.floor(stepX / 2); x < width; x += stepX) {
        const i = rowOff + x * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a > 10 && (r < 246 || g < 246 || b < 246)) {
          nonWhiteSamples++;
          if (nonWhiteSamples >= 2) return false;
        }
      }
    }
    return nonWhiteSamples < 2;
  } catch {
    return false;
  }
}

/**
 * Renders a PDF page into an offscreen cached canvas with single-flight deduplication.
 * Safe to invoke simultaneously from UI and background prefetcher without duplicate PDF.js work.
 */
export async function renderAndCachePdfPage(
  pdfBlob: Blob,
  pageNumber: number,
  zoomPercent: number
): Promise<{ entry: CachedPdfPage; totalPages: number; pdfDoc: pdfjsLib.PDFDocumentProxy }> {
  const pdfDoc = await getSharedPdfDocument(pdfBlob);
  const totalPages = pdfDoc.numPages;
  const clampedPage = Math.max(1, Math.min(pageNumber, totalPages));
  const { scale, dpr, zoomKey } = getZoomCacheKey(zoomPercent);
  const key = makePageCacheKey(pdfBlob, clampedPage, zoomKey);

  const cached = renderedPageCache.get(key);
  if (cached && cached.canvas.width > 0 && cached.canvas.height > 0) {
    touchRenderedPage(key, cached);
    return { entry: cached, totalPages, pdfDoc };
  }

  let promise = inFlightPageRenders.get(key);
  if (!promise) {
    promise = (async () => {
      // Layer 2 check: try hydrating pre-rendered page bitmap from IndexedDB before invoking PDF.js
      try {
        const fp = await computeBlobFingerprint(pdfBlob);
        const l2Key = `${fp}::p${clampedPage}::${zoomKey}`;
        const persisted = await getPersistedPageBitmapRecord(l2Key);
        if (persisted && persisted.blob.size >= 32) {
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, persisted.width);
          canvas.height = Math.max(1, persisted.height);
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            let painted = false;
            if (typeof createImageBitmap === 'function') {
              try {
                const bmp = await createImageBitmap(persisted.blob);
                ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
                bmp.close?.();
                painted = true;
              } catch {
                painted = false;
              }
            }
            if (painted) {
              const entry: CachedPdfPage = {
                canvas,
                width: canvas.width,
                height: canvas.height,
                logicalWidth: persisted.logicalWidth || Math.max(1, Math.round(canvas.width / dpr)),
                pageNumber: clampedPage,
                zoomKey,
                isBlankPage: persisted.isBlankPage,
              };
              touchRenderedPage(key, entry);
              return entry;
            }
          }
        }
      } catch {
        // Proceed cleanly to live PDF.js rendering
      }

      const page = await pdfDoc.getPage(clampedPage);
      const logicalViewport = page.getViewport({ scale });
      const hiViewport = page.getViewport({ scale: scale * dpr });

      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(1, Math.floor(hiViewport.width));
      offscreen.height = Math.max(1, Math.floor(hiViewport.height));
      const ctx = offscreen.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Unable to acquire 2D canvas context for PDF page.');
      }

      // Paint opaque paper backdrop so transparent-ground scans never render dark-mode bleed-through
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, offscreen.width, offscreen.height);
      ctx.restore();

      const renderTask = page.render({
        canvasContext: ctx,
        viewport: hiViewport,
        canvas: offscreen,
      }) as unknown as { promise: Promise<void> };
      await renderTask.promise;

      await yieldToMainThread({ timeoutMs: 24 });
      const isBlankPage = detectBlankRenderedBitmap(ctx, offscreen.width, offscreen.height);

      const entry: CachedPdfPage = {
        canvas: offscreen,
        width: offscreen.width,
        height: offscreen.height,
        logicalWidth: Math.max(1, Math.round(logicalViewport.width)),
        pageNumber: clampedPage,
        zoomKey,
        isBlankPage,
      };
      touchRenderedPage(key, entry);

      // Persist compressed page bitmap asynchronously to L2 IndexedDB during idle time (skip in power saver to save CPU/battery)
      if (!isBlankPage && !getOptimizationPolicy().deferBitmapPersistence && typeof offscreen.toBlob === 'function') {
        void (async () => {
          try {
            await yieldToMainThread({ timeoutMs: 80 });
            const fp = await computeBlobFingerprint(pdfBlob);
            const l2Key = `${fp}::p${clampedPage}::${zoomKey}`;
            const encodedBlob = await new Promise<Blob | null>((resolve) => {
              try {
                offscreen.toBlob((b) => resolve(b), 'image/webp', 0.86);
              } catch {
                resolve(null);
              }
            });
            if (encodedBlob && encodedBlob.size >= 32) {
              await savePersistedPageBitmapRecord({
                key: l2Key,
                blob: encodedBlob,
                width: entry.width,
                height: entry.height,
                logicalWidth: entry.logicalWidth,
                pageNumber: clampedPage,
                zoomKey,
                isBlankPage,
                updatedAt: Date.now(),
              });
            }
          } catch {
            // L2 bitmap caching is strictly best-effort
          }
        })();
      }

      return entry;
    })().finally(() => {
      inFlightPageRenders.delete(key);
    });

    inFlightPageRenders.set(key, promise);
  }

  const entry = await promise;
  if (!entry || entry.canvas.width === 0 || entry.canvas.height === 0) {
    renderedPageCache.delete(key);
    throw new Error('Rendered PDF page buffer was empty.');
  }
  return { entry, totalPages, pdfDoc };
}

export interface ScannedOverlayRecognizerParams {
  pdfBlob: Blob;
  pageNumber: number;
  zoomPercent: number;
  sourceLang: string;
  ocrLang: string;
  translateToLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput?: boolean;
  signal: AbortSignal;
}

export type ScannedOverlayRecognizer = (
  params: ScannedOverlayRecognizerParams
) => Promise<CachedPageOverlay | null>;

let registeredScannedOverlayRecognizer: ScannedOverlayRecognizer | null = null;

export function registerScannedOverlayRecognizer(fn: ScannedOverlayRecognizer): void {
  registeredScannedOverlayRecognizer = fn;
}

/**
 * Dynamically maps user-edited or re-translated paragraphs onto existing PDF scan bounding boxes.
 * Preserves all bounding boxes 1:1 when paragraph counts match, clears trailing overflow boxes
 * when fewer paragraphs exist, and carries excess paragraphs on the final block so no edited text is dropped.
 */
export function mapParagraphsToOverlayBlocks(
  blocks: CachedOverlayBlock[],
  customParagraphs?: string[]
): CachedOverlayBlock[] {
  if (!blocks || blocks.length === 0) return blocks;
  if (!customParagraphs || customParagraphs.length === 0) return blocks;

  const cleaned = customParagraphs.map((p) => (typeof p === 'string' ? p.trim() : ''));
  const hasAnyContent = cleaned.some((p) => p.length > 0);
  if (!hasAnyContent) return blocks;

  if (cleaned.length <= blocks.length) {
    return blocks.map((block, idx) => {
      if (idx < cleaned.length) {
        return {
          ...block,
          translatedText: cleaned[idx] || block.translatedText,
        };
      }
      return {
        ...block,
        translatedText: '',
      };
    });
  }

  return blocks.map((block, idx) => {
    if (idx < blocks.length - 1) {
      return {
        ...block,
        translatedText: cleaned[idx] || block.translatedText,
      };
    }
    return {
      ...block,
      translatedText: cleaned.slice(idx).filter(Boolean).join('\n'),
    };
  });
}

export function updateCachedPageOverlayParagraphs(
  key: string,
  translatedParagraphs: string[]
): CachedPageOverlay | null {
  const existing = pageOverlayCache.get(key);
  if (!existing) return null;
  const nextOverlays = mapParagraphsToOverlayBlocks(existing.overlays, translatedParagraphs);
  const updated: CachedPageOverlay = {
    ...existing,
    overlays: nextOverlays,
    translatedParagraphs: [...translatedParagraphs],
  };
  setCachedPageOverlay(key, updated);
  return updated;
}

export function makeOverlayCacheKey(
  pdfBlob: Blob,
  pageNumber: number,
  zoomPercent: number,
  translateToLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  simpleOutput = false
): string {
  const { zoomKey } = getZoomCacheKey(zoomPercent);
  return `${getPdfBlobId(pdfBlob)}::ov2::p${pageNumber}::${zoomKey}::${translateToLang}::${translationMode}::${
    keepTechTerms ? '1' : '0'
  }::${simpleOutput ? '1' : '0'}`;
}

export function getCachedPageOverlay(key: string): CachedPageOverlay | null {
  const hit = pageOverlayCache.get(key);
  if (!hit) return null;
  pageOverlayCache.delete(key);
  pageOverlayCache.set(key, hit);
  return hit;
}

export function setCachedPageOverlay(key: string, overlay: CachedPageOverlay): void {
  pageOverlayCache.delete(key);
  pageOverlayCache.set(key, overlay);
  while (pageOverlayCache.size > MAX_CACHED_OVERLAYS) {
    const oldest = pageOverlayCache.keys().next().value;
    if (!oldest) break;
    pageOverlayCache.delete(oldest);
  }
}

export async function prefetchTextLayerOverlay(
  pdfBlob: Blob,
  pageNumber: number,
  zoomPercent: number,
  sourceLang: string,
  translateToLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  signal?: AbortSignal,
  simpleOutput = false,
  ocrLang?: string
): Promise<CachedPageOverlay | null> {
  if (signal?.aborted) return null;

  const overlayKey = makeOverlayCacheKey(
    pdfBlob,
    pageNumber,
    zoomPercent,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput
  );
  const existing = getCachedPageOverlay(overlayKey);
  if (existing) return existing;

  const active = inFlightOverlayBuilds.get(overlayKey);
  if (active) return active;

  const buildPromise = (async (): Promise<CachedPageOverlay | null> => {
    const { entry, pdfDoc } = await renderAndCachePdfPage(pdfBlob, pageNumber, zoomPercent);
    if (signal?.aborted) return null;

    const { scale, dpr } = getZoomCacheKey(zoomPercent);
    const page = await pdfDoc.getPage(entry.pageNumber);
    const hiViewport = page.getViewport({ scale: scale * dpr });
    const layoutBlocks = await extractPageLayoutBlocks(page, hiViewport);
    if (signal?.aborted) return null;

    const sourceParagraphs = layoutBlocks.map((b) => b.text);
    const hasEmbedded =
      layoutBlocks.length > 0 && hasReadablePdfParagraphs(sourceParagraphs);

    if (!hasEmbedded) {
      if (!entry.isBlankPage && registeredScannedOverlayRecognizer && signal) {
        return await registeredScannedOverlayRecognizer({
          pdfBlob,
          pageNumber: entry.pageNumber,
          zoomPercent,
          sourceLang,
          ocrLang: ocrLang || 'eng',
          translateToLang,
          translationMode,
          keepTechTerms,
          simpleOutput,
          signal,
        });
      }
      return null;
    }

    const ctx = entry.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const normalizedBlocks = normalizeOverlayBoundingBoxes(
      layoutBlocks,
      entry.canvas.width,
      entry.canvas.height
    );
    const normalizedSourceParagraphs = normalizedBlocks.map((b) => b.text);
    const paperBaseline = samplePagePaperBackgroundRgb(ctx);
    const bgSamples = normalizedBlocks.map((b) =>
      sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height, paperBaseline)
    );
    const translatedTexts = await translateParagraphsAligned(
      normalizedSourceParagraphs,
      sourceLang,
      translateToLang,
      () => {},
      signal,
      { mode: translationMode, keepTechTerms, simple: simpleOutput }
    );
    if (signal?.aborted) return null;

    const overlays: CachedOverlayBlock[] = normalizedBlocks.map((b, idx) => ({
      ...b,
      translatedText: translatedTexts[idx] || b.text,
      bgColor: bgSamples[idx].bg,
      isDarkBg: bgSamples[idx].isDarkBg,
    }));

    const result: CachedPageOverlay = {
      overlays,
      sourceParagraphs: normalizedSourceParagraphs,
      translatedParagraphs: overlays.map((ov) => ov.translatedText),
    };
    setCachedPageOverlay(overlayKey, result);
    return result;
  })()
    .catch(() => null)
    .finally(() => {
      inFlightOverlayBuilds.delete(overlayKey);
    });

  inFlightOverlayBuilds.set(overlayKey, buildPromise);
  return buildPromise;
}

function yieldFrame(ms = 14): Promise<void> {
  return yieldToMainThread({ timeoutMs: Math.max(16, ms) });
}

function buildPriorityPageList(
  anchorPage: number,
  totalPages: number,
  stepSize: number,
  includeAnchor = false
): number[] {
  const ordered: number[] = [];
  const seen = new Set<number>();
  const add = (p: number) => {
    if (p < 1 || p > totalPages || seen.has(p)) return;
    seen.add(p);
    ordered.push(p);
  };

  if (includeAnchor) add(anchorPage);

  // Immediately prioritize next turn & previous turn pages, then scan forward up to +8 and backward -3
  const step = Math.max(1, stepSize);
  for (let offset = 0; offset < step; offset++) {
    add(anchorPage + step + offset);
  }
  for (let offset = 1; offset <= step; offset++) {
    add(anchorPage - offset);
  }

  const policy = getOptimizationPolicy();
  const forwardRadius =
    policy.pdfPrefetchForward <= 1
      ? policy.pdfPrefetchForward
      : Math.max(policy.pdfPrefetchForward, step * 2 + 2);
  const backwardRadius = policy.pdfPrefetchBackward;
  for (let delta = 1; delta <= forwardRadius; delta++) {
    add(anchorPage + delta);
    if (delta <= backwardRadius) add(anchorPage - delta);
  }

  return ordered;
}

export interface PrefetchOptions {
  pdfBlob: Blob;
  anchorPage: number;
  zoomPercent: number;
  stepSize?: number;
  includeAnchor?: boolean;
  // Optional overlay & scanned OCR pre-warming for current/next 2 pages
  translateOverlayOptions?: {
    sourceLang: string;
    ocrLang?: string;
    translateToLang: string;
    translationMode: TranslationMode;
    keepTechTerms: boolean;
    simpleOutput?: boolean;
  };
}

/**
 * Aggressively preloads adjacent PDF page canvases (and text-layer/OCR overlays
 * for the next 2 pages) in distance-priority order so page navigation
 * renders instantaneously with zero lag.
 */
export function scheduleAdjacentPdfPrefetch(opts: PrefetchOptions): void {
  const {
    pdfBlob,
    anchorPage,
    zoomPercent,
    stepSize = 1,
    includeAnchor = false,
    translateOverlayOptions,
  } = opts;

  if (!pdfBlob || pdfBlob.size < 64) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

  const policy = getOptimizationPolicy();
  if (policy.pdfPrefetchForward === 0 && policy.pdfPrefetchBackward === 0 && !includeAnchor) {
    return;
  }

  const blobId = getPdfBlobId(pdfBlob);
  const prevWave = activePrefetchWaveByBlob.get(blobId);
  const nextToken = (prevWave?.token || 0) + 1;
  prevWave?.abort.abort();

  const controller = new AbortController();
  activePrefetchWaveByBlob.set(blobId, { token: nextToken, abort: controller });

  (async () => {
    try {
      const pdfDoc = await getSharedPdfDocument(pdfBlob);
      if (controller.signal.aborted) return;

      const queue = buildPriorityPageList(anchorPage, pdfDoc.numPages, stepSize, includeAnchor);
      const immediateOverlayTargets =
        policy.allowOverlayPrefetch && translateOverlayOptions && translateOverlayOptions.translateToLang
          ? [anchorPage + 1, anchorPage + 2, anchorPage - 1].filter(
              (p, idx, arr) => p >= 1 && p <= pdfDoc.numPages && arr.indexOf(p) === idx
            )
          : [];
      const warmedBitmapPages = new Set<number>();

      // Phase 1: Immediately render & pre-warm overlays/OCR for next 2 pages (+ previous 1) first
      for (const targetPage of immediateOverlayTargets) {
        if (controller.signal.aborted) return;
        const alreadyCached = getCachedPdfPage(pdfBlob, targetPage, zoomPercent);
        if (!alreadyCached) {
          await renderAndCachePdfPage(pdfBlob, targetPage, zoomPercent).catch(() => null);
          if (controller.signal.aborted) return;
          await yieldFrame(10);
        }
        warmedBitmapPages.add(targetPage);

        if (translateOverlayOptions && translateOverlayOptions.translateToLang) {
          await prefetchTextLayerOverlay(
            pdfBlob,
            targetPage,
            zoomPercent,
            translateOverlayOptions.sourceLang,
            translateOverlayOptions.translateToLang,
            translateOverlayOptions.translationMode,
            translateOverlayOptions.keepTechTerms,
            controller.signal,
            Boolean(translateOverlayOptions.simpleOutput),
            translateOverlayOptions.ocrLang
          ).catch(() => null);
          if (controller.signal.aborted) return;
          await yieldFrame(14);
        }
      }

      // Phase 2: Visual bitmap pre-rendering across the remaining adjacent sliding window (+8 / -3)
      for (const targetPage of queue) {
        if (controller.signal.aborted) return;
        if (warmedBitmapPages.has(targetPage)) continue;
        const alreadyCached = getCachedPdfPage(pdfBlob, targetPage, zoomPercent);
        if (!alreadyCached) {
          await renderAndCachePdfPage(pdfBlob, targetPage, zoomPercent).catch(() => null);
          if (controller.signal.aborted) return;
          await yieldFrame(12);
        }
      }
    } catch {
      // Background prefetch errors are non-fatal
    }
  })();
}

/**
 * Extracts readable paragraphs from a single PDF page on demand (~15ms),
 * filtering out blank strings and synthetic "Page N of M" running footers.
 */
export async function extractPdfSinglePageParagraphs(
  pdfBlob: Blob,
  pageNumber: number
): Promise<string[]> {
  try {
    const pdfDoc = await getSharedPdfDocument(pdfBlob);
    const clampedPage = Math.max(1, Math.min(pdfDoc.numPages, Math.round(pageNumber || 1)));
    const page = await pdfDoc.getPage(clampedPage);
    const viewport = page.getViewport({ scale: 1 });
    const blocks = await extractPageLayoutBlocks(page, viewport);
    const paras = blocks
      .map((b) => b.text.trim())
      .filter((t) => t.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(t));
    return hasReadablePdfParagraphs(paras) ? paras : [];
  } catch {
    return [];
  }
}
