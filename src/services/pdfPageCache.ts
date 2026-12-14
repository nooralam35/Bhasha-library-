import * as pdfjsLib from 'pdfjs-dist';
import { buildPdfDocumentParams } from './pdfConfig';
import {
  extractPageLayoutBlocks,
  hasReadablePdfParagraphs,
  sampleBlockBackgroundRgb,
  type PdfLayoutBlock,
} from './pdfLayoutEngine';
import { translateParagraphsAligned } from './translator';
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
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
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
    const task = pdfjsLib.getDocument(
      buildPdfDocumentParams(new Uint8Array(buffer.slice(0)))
    );
    const doc = await task.promise;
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

// High-DPI offscreen rendered page canvas LRU cache
const MAX_CACHED_RENDERED_PAGES = 40;
const renderedPageCache = new Map<string, CachedPdfPage>();
const inFlightPageRenders = new Map<string, Promise<CachedPdfPage>>();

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
  if (!hit || hit.canvas.width === 0 || hit.canvas.height === 0) return null;
  touchRenderedPage(key, hit);
  return hit;
}

function detectBlankRenderedBitmap(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  if (width < 4 || height < 4) return true;
  try {
    const stepX = Math.max(1, Math.floor(width / 20));
    const stepY = Math.max(1, Math.floor(height / 24));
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
        if (a > 10 && (r < 242 || g < 242 || b < 242)) {
          nonWhiteSamples++;
          if (nonWhiteSamples >= 3) return false;
        }
      }
    }
    return nonWhiteSamples < 3;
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
      return entry;
    })().finally(() => {
      inFlightPageRenders.delete(key);
    });

    inFlightPageRenders.set(key, promise);
  }

  const entry = await promise;
  return { entry, totalPages, pdfDoc };
}

// Hindi Reader overlay cache (only populated & read when translateToLang is active)
const MAX_CACHED_OVERLAYS = 40;
const pageOverlayCache = new Map<string, CachedPageOverlay>();
const inFlightOverlayBuilds = new Map<string, Promise<CachedPageOverlay | null>>();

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
  return `${getPdfBlobId(pdfBlob)}::ov::p${pageNumber}::${zoomKey}::${translateToLang}::${translationMode}::${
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
  simpleOutput = false
): Promise<CachedPageOverlay | null> {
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
    if (signal?.aborted || layoutBlocks.length === 0) return null;

    const ctx = entry.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const bgSamples = layoutBlocks.map((b) =>
      sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height)
    );
    const sourceParagraphs = layoutBlocks.map((b) => b.text);
    if (!hasReadablePdfParagraphs(sourceParagraphs)) return null;
    const translatedTexts = await translateParagraphsAligned(
      sourceParagraphs,
      sourceLang,
      translateToLang,
      () => {},
      signal,
      { mode: translationMode, keepTechTerms, simple: simpleOutput }
    );
    if (signal?.aborted) return null;

    const overlays: CachedOverlayBlock[] = layoutBlocks.map((b, idx) => ({
      ...b,
      translatedText: translatedTexts[idx] || b.text,
      bgColor: bgSamples[idx].bg,
      isDarkBg: bgSamples[idx].isDarkBg,
    }));

    const result: CachedPageOverlay = {
      overlays,
      sourceParagraphs,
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

// Aggressive background prefetch coordinator per PDF blob
const activePrefetchWaveByBlob = new Map<number, { token: number; abort: AbortController }>();

function yieldFrame(ms = 14): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => setTimeout(resolve, ms));
    } else {
      setTimeout(resolve, ms);
    }
  });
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

  const forwardRadius = Math.max(8, step * 2 + 2);
  for (let delta = 1; delta <= forwardRadius; delta++) {
    add(anchorPage + delta);
    if (delta <= 3) add(anchorPage - delta);
  }

  return ordered;
}

export interface PrefetchOptions {
  pdfBlob: Blob;
  anchorPage: number;
  zoomPercent: number;
  stepSize?: number;
  includeAnchor?: boolean;
  // Strictly optional translation prefetch ONLY when user explicitly activated Hindi Reader
  translateOverlayOptions?: {
    sourceLang: string;
    translateToLang: string;
    translationMode: TranslationMode;
    keepTechTerms: boolean;
    simpleOutput?: boolean;
  };
}

/**
 * Aggressively preloads adjacent PDF page canvases (and optional text-layer overlays
 * strictly when Hindi Reader is already active) in distance-priority order so page navigation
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

      // Phase 1: Visual bitmap pre-rendering across the full adjacent sliding window (+8 / -3)
      for (const targetPage of queue) {
        if (controller.signal.aborted) return;
        const alreadyCached = getCachedPdfPage(pdfBlob, targetPage, zoomPercent);
        if (!alreadyCached) {
          await renderAndCachePdfPage(pdfBlob, targetPage, zoomPercent);
          if (controller.signal.aborted) return;
          await yieldFrame(12);
        }
      }

      // Phase 2: Only when Hindi Reader is explicitly active, pre-warm next 2 text-layer overlays
      if (translateOverlayOptions && translateOverlayOptions.translateToLang) {
        const overlayTargets = [anchorPage + 1, anchorPage + 2, anchorPage - 1].filter(
          (p) => p >= 1 && p <= pdfDoc.numPages
        );
        for (const targetPage of overlayTargets) {
          if (controller.signal.aborted) return;
          await prefetchTextLayerOverlay(
            pdfBlob,
            targetPage,
            zoomPercent,
            translateOverlayOptions.sourceLang,
            translateOverlayOptions.translateToLang,
            translateOverlayOptions.translationMode,
            translateOverlayOptions.keepTechTerms,
            controller.signal,
            Boolean(translateOverlayOptions.simpleOutput)
          );
          if (controller.signal.aborted) return;
          await yieldFrame(18);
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

