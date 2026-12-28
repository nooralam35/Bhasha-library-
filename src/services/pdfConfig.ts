import '../polyfills';
import * as pdfjsLib from 'pdfjs-dist';
import { resolveAppAssetUrl } from './platformConfig';

const WORKER_SCRIPT_LOCAL_PATH = '/pdfjs/pdf.worker.min.mjs';

let cachedBlobWorkerUrl: string | null = null;
let workerWarmupPromise: Promise<string> | null = null;

export function getPdfJsVersion(): string {
  return (pdfjsLib as unknown as { version?: string }).version || '5.4.54';
}

export function getPdfJsCdnWorkerUrls(version = getPdfJsVersion()): string[] {
  const safeVer = encodeURIComponent(version);
  return [
    `https://cdn.jsdelivr.net/npm/pdfjs-dist@${safeVer}/legacy/build/pdf.worker.min.mjs`,
    `https://unpkg.com/pdfjs-dist@${safeVer}/legacy/build/pdf.worker.min.mjs`,
  ];
}

export function isSandboxRestrictedOrigin(): boolean {
  if (typeof globalThis === 'undefined') return false;
  try {
    const loc = globalThis.location;
    if (!loc || !loc.origin || loc.origin === 'null') return true;
    if (typeof window !== 'undefined' && window.self !== window.top) return true;
  } catch {
    return true;
  }
  return false;
}

export function resolvePdfJsAssetUrl(assetPath: string): string {
  return resolveAppAssetUrl(assetPath);
}

export function getInitialPdfWorkerSrc(): string {
  if (cachedBlobWorkerUrl) return cachedBlobWorkerUrl;
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.location?.origin &&
    globalThis.location.origin !== 'null'
  ) {
    return resolvePdfJsAssetUrl(WORKER_SCRIPT_LOCAL_PATH);
  }
  return getPdfJsCdnWorkerUrls()[0];
}

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = getInitialPdfWorkerSrc();
}

async function fetchWorkerScriptText(url: string, timeoutMs = 4500): Promise<string | null> {
  if (typeof fetch !== 'function') return null;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    ctrl && typeof setTimeout === 'function' ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      cache: 'force-cache',
      signal: ctrl?.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.length < 256 || /^\s*</.test(text)) {
      return null;
    }
    return text;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Resolves a self-contained PDF.js worker URL by trying same-origin worker bytes first and then
 * exact version-matched CDNs, converting the module into an inline Blob URL so sandboxed iframes
 * never fail with "Setting up fake worker failed".
 */
export async function resolveSelfContainedPdfWorkerUrl(
  forceRefresh = false
): Promise<string> {
  if (cachedBlobWorkerUrl && !forceRefresh) {
    return cachedBlobWorkerUrl;
  }

  const candidateUrls: string[] = [];
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.location?.origin &&
    globalThis.location.origin !== 'null'
  ) {
    candidateUrls.push(resolvePdfJsAssetUrl(WORKER_SCRIPT_LOCAL_PATH));
  }
  candidateUrls.push(...getPdfJsCdnWorkerUrls());

  if (
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    for (const url of candidateUrls) {
      const scriptText = await fetchWorkerScriptText(url);
      if (scriptText) {
        try {
          const workerBlob = new Blob([scriptText], { type: 'text/javascript' });
          const blobUrl = URL.createObjectURL(workerBlob);
          cachedBlobWorkerUrl = blobUrl;
          return blobUrl;
        } catch {
          // try next candidate or CDN direct URL
        }
      }
    }
  }

  return candidateUrls[0] || getPdfJsCdnWorkerUrls()[0];
}

/**
 * Ensures GlobalWorkerOptions.workerSrc is configured with a self-contained Blob worker or
 * verified CDN-matched worker before PDF.js opens any document inside sandboxed preview iframes.
 */
export async function ensurePdfWorkerConfigured(forceBlobFallback = false): Promise<string> {
  if (typeof window === 'undefined') {
    return getInitialPdfWorkerSrc();
  }

  if (cachedBlobWorkerUrl && !forceBlobFallback) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = cachedBlobWorkerUrl;
    return cachedBlobWorkerUrl;
  }

  if (!forceBlobFallback && !isSandboxRestrictedOrigin()) {
    const localUrl = resolvePdfJsAssetUrl(WORKER_SCRIPT_LOCAL_PATH);
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = localUrl;
    }
    // Pre-warm inline Blob worker silently in background without delaying top-level render
    if (!workerWarmupPromise) {
      workerWarmupPromise = resolveSelfContainedPdfWorkerUrl()
        .then((resolved) => {
          pdfjsLib.GlobalWorkerOptions.workerSrc = resolved;
          return resolved;
        })
        .catch(() => localUrl);
    }
    return pdfjsLib.GlobalWorkerOptions.workerSrc || localUrl;
  }

  if (!workerWarmupPromise || forceBlobFallback) {
    workerWarmupPromise = resolveSelfContainedPdfWorkerUrl(forceBlobFallback)
      .then((resolved) => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = resolved;
        return resolved;
      })
      .catch(() => {
        const fallback = getPdfJsCdnWorkerUrls()[0];
        pdfjsLib.GlobalWorkerOptions.workerSrc = fallback;
        return fallback;
      });
  }

  return workerWarmupPromise;
}

export function isPdfWorkerError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  return /worker|fake worker|script|fetch|offscreen|importScripts/i.test(`${name} ${msg}`);
}

/**
 * Self-healing PDF.js document loader:
 * 1) Prepares a self-contained Blob/CDN worker when inside a sandboxed iframe.
 * 2) If primary getDocument fails with any worker/script error, automatically switches to the
 *    self-contained Blob worker + disables offscreen worker rendering and retries cleanly.
 */
export async function openPdfDocumentSafely(
  createParams: () => Record<string, unknown> | Promise<Record<string, unknown>>
): Promise<pdfjsLib.PDFDocumentProxy> {
  await ensurePdfWorkerConfigured(false);

  try {
    const primaryTask = pdfjsLib.getDocument(
      (await createParams()) as unknown as Parameters<typeof pdfjsLib.getDocument>[0]
    );
    return await primaryTask.promise;
  } catch (primaryErr) {
    if (!isPdfWorkerError(primaryErr)) {
      throw primaryErr;
    }

    await ensurePdfWorkerConfigured(true);
    try {
      const retryParams = await createParams();
      const blobRetryTask = pdfjsLib.getDocument({
        ...retryParams,
        useWorkerFetch: false,
        isOffscreenCanvasSupported: false,
      } as unknown as Parameters<typeof pdfjsLib.getDocument>[0]);
      return await blobRetryTask.promise;
    } catch (blobErr) {
      if (!isPdfWorkerError(blobErr)) {
        throw blobErr;
      }
      const noWorkerParams = await createParams();
      const noWorkerRenderTask = pdfjsLib.getDocument({
        ...noWorkerParams,
        useWorkerFetch: false,
        disableWorkerRendering: true,
        isOffscreenCanvasSupported: false,
      } as unknown as Parameters<typeof pdfjsLib.getDocument>[0]);
      return await noWorkerRenderTask.promise;
    }
  }
}

/**
 * Shared PDF.js document options configured with local standard fonts (Times, Helvetica, Courier
 * replacements), WASM decoders (OpenJPEG/JBIG2/QCMS), and CMap tables resolved cleanly
 * against the active origin without Vite module transform wrappers.
 */
export function buildPdfDocumentParams(data: Uint8Array) {
  return {
    data,
    standardFontDataUrl: resolvePdfJsAssetUrl('/pdfjs/standard_fonts/'),
    cMapUrl: resolvePdfJsAssetUrl('/pdfjs/cmaps/'),
    cMapPacked: true,
    wasmUrl: resolvePdfJsAssetUrl('/pdfjs/wasm/'),
    iccUrl: resolvePdfJsAssetUrl('/pdfjs/iccs/'),
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  };
}

/**
 * Lazy HTTP Range-request PDF.js options for instant Quick View metadata, outline/TOC,
 * and opening 3-5 pages without downloading the complete heavy file.
 */
export function buildPdfRangeUrlParams(url: string) {
  return {
    url,
    rangeChunkSize: 65536,
    disableAutoFetch: true,
    disableStream: true,
    standardFontDataUrl: resolvePdfJsAssetUrl('/pdfjs/standard_fonts/'),
    cMapUrl: resolvePdfJsAssetUrl('/pdfjs/cmaps/'),
    cMapPacked: true,
    wasmUrl: resolvePdfJsAssetUrl('/pdfjs/wasm/'),
    iccUrl: resolvePdfJsAssetUrl('/pdfjs/iccs/'),
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  };
}
