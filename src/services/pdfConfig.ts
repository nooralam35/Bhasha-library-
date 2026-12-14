import '../polyfills';
import * as pdfjsLib from 'pdfjs-dist';

export function resolvePdfJsAssetUrl(assetPath: string): string {
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.location?.origin &&
    globalThis.location.origin !== 'null'
  ) {
    return new URL(assetPath, globalThis.location.origin).href;
  }
  return assetPath;
}

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = resolvePdfJsAssetUrl('/pdfjs/pdf.worker.min.mjs');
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

