import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { tokenizeSentenceWords } from '../services/audiobookEngine';
import { inspectPhysicalLayout } from '../services/documentMetadata';
import {
  extractPageLayoutBlocks,
  sampleBlockBackgroundRgb,
  type PdfLayoutBlock,
} from '../services/pdfLayoutEngine';
import {
  getCachedPageOverlay,
  getCachedPdfPage,
  getPdfBlobId,
  getZoomCacheKey,
  makeOverlayCacheKey,
  renderAndCachePdfPage,
  scheduleAdjacentPdfPrefetch,
  setCachedPageOverlay,
  type CachedOverlayBlock,
  type CachedPageOverlay,
} from '../services/pdfPageCache';
import {
  buildSegmentedParagraphModel,
  translateParagraphsAligned,
  type SegmentedParagraphLine,
} from '../services/translator';
import type { TranslationMode } from '../types';

interface ScannedOcrItem {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  text: string;
  translatedText?: string;
}

interface PdfPageCanvasProps {
  pdfBlob: Blob;
  pageNumber: number;
  zoomPercent: number;
  sourceLang?: string;
  ocrLang?: string;
  translateToLang?: string;
  translationMode?: TranslationMode;
  keepTechTerms?: boolean;
  simpleOutput?: boolean;
  prefetchStepSize?: number;
  enablePrefetch?: boolean;
  showOverlay?: boolean;
  customTranslatedParagraphs?: string[];
  activeSegmentIndex?: number;
  activeWordTokenIndex?: number;
  isPlaying?: boolean;
  onSegmentClick?: (flatSentences: string[], startIndex: number) => void;
  onCanvasReady?: (canvas: HTMLCanvasElement) => void;
  onTotalPages?: (total: number) => void;
  onPageGeometry?: (info: {
    pageNumber: number;
    width: number;
    height: number;
    logicalWidth: number;
    isSpread: boolean;
  }) => void;
  onWordLookup?: (word: string, contextSentence: string, x: number, y: number, lang: string) => void;
  onPageTextExtracted?: (
    pageNumber: number,
    sourceParagraphs: string[],
    translatedParagraphs: string[]
  ) => void;
}

export async function recognizeAndCacheScannedPageOverlay(params: {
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
}): Promise<CachedPageOverlay | null> {
  const {
    pdfBlob,
    pageNumber,
    zoomPercent,
    sourceLang,
    ocrLang,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput = false,
    signal,
  } = params;

  const effectiveSourceLang =
    translationMode === 'transliterate' && (!sourceLang || sourceLang === 'auto' || sourceLang === 'en')
      ? 'ur'
      : sourceLang;

  const ovKey = makeOverlayCacheKey(
    pdfBlob,
    pageNumber,
    zoomPercent,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput
  );
  const existing = getCachedPageOverlay(ovKey);
  if (existing) return existing;

  const { entry } = await renderAndCachePdfPage(pdfBlob, pageNumber, zoomPercent);
  if (signal.aborted) return null;

  const scanCacheKey = `${getPdfBlobId(pdfBlob)}::scan::${entry.pageNumber}::${translateToLang}::${translationMode}::${
    keepTechTerms ? '1' : '0'
  }::${simpleOutput ? '1' : '0'}`;
  let scannedItems = scannedOcrLayoutCache.get(scanCacheKey);
  if (!scannedItems || scannedItems.length === 0) {
    scannedItems = await recognizeScannedLayoutWithFallback(
      entry.canvas,
      effectiveSourceLang,
      translateToLang,
      ocrLang,
      translationMode,
      keepTechTerms,
      signal,
      simpleOutput
    );
    if (signal.aborted) return null;
    if (scannedItems.length > 0) {
      scannedOcrLayoutCache.set(scanCacheKey, scannedItems);
    }
  }

  if (scannedItems.length === 0) return null;

  const ctx = entry.canvas.getContext('2d', { willReadFrequently: true });
  const cw = Math.max(1, entry.canvas.width);
  const ch = Math.max(1, entry.canvas.height);
  const convertedBlocks: PdfLayoutBlock[] = scannedItems.map((item, idx) => {
    const x = Math.max(0, (item.xmin / 1000) * cw);
    const y = Math.max(0, (item.ymin / 1000) * ch);
    const width = Math.max(24, ((item.xmax - item.xmin) / 1000) * cw);
    const height = Math.max(14, ((item.ymax - item.ymin) / 1000) * ch);
    const approxLines = Math.max(1, Math.ceil((item.text.length * 11) / Math.max(40, width)));
    const estFont = Math.max(11, Math.min(26, (height / approxLines) * 0.68));
    const isCentered =
      width < cw * 0.62 &&
      approxLines <= 3 &&
      y < ch * 0.8 &&
      Math.abs(x + width / 2 - cw / 2) <= cw * 0.065;
    return {
      index: idx,
      x,
      y,
      width,
      height,
      maxHeight: height + Math.max(4, Math.min(14, height * 0.2)),
      fontSize: estFont,
      fixedFontSize: estFont,
      text: item.text,
      lineCount: approxLines,
      textAlign: isCentered ? 'center' : 'left',
    };
  });

  const bgSamples = ctx
    ? convertedBlocks.map((b) => sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height))
    : convertedBlocks.map(() => ({ bg: '#FBF9F5', isDarkBg: false }));

  const overlays: CachedOverlayBlock[] = convertedBlocks.map((b, idx) => ({
    ...b,
    translatedText: scannedItems![idx].translatedText || b.text,
    bgColor: bgSamples[idx].bg,
    isDarkBg: bgSamples[idx].isDarkBg,
  }));
  const result: CachedPageOverlay = {
    overlays,
    sourceParagraphs: scannedItems.map((it) => it.text),
    translatedParagraphs: overlays.map((ov) => ov.translatedText),
  };
  setCachedPageOverlay(ovKey, result);
  return result;
}

const scannedOcrLayoutCache = new Map<string, ScannedOcrItem[]>();

async function recognizeScannedLayoutWithFallback(
  canvas: HTMLCanvasElement,
  sourceLang: string,
  targetLang: string,
  ocrLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  signal: AbortSignal,
  simpleOutput = false
): Promise<ScannedOcrItem[]> {
  const effectiveSourceLang =
    translationMode === 'transliterate' && (!sourceLang || sourceLang === 'auto' || sourceLang === 'en')
      ? 'ur'
      : sourceLang;

  try {
    const imageBase64 = canvas.toDataURL('image/jpeg', 0.85);
    const resp = await fetch('/api/ocr-layout', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64,
        mimeType: 'image/jpeg',
        sourceLang: effectiveSourceLang,
        targetLang,
        mode: translationMode,
        simple: simpleOutput,
      }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { blocks?: ScannedOcrItem[] };
      if (Array.isArray(data.blocks) && data.blocks.length > 0) {
        return data.blocks;
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  // Fallback: offline client-side Tesseract OCR with paragraph/line bounding boxes
  try {
    const tesseractUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';
    const tesseractMod = (await import(/* @vite-ignore */ tesseractUrl)) as {
      recognize: (
        image: HTMLCanvasElement,
        langs: string
      ) => Promise<{
        data: {
          paragraphs?: Array<{
            text: string;
            bbox: { x0: number; y0: number; x1: number; y1: number };
          }>;
          lines?: Array<{
            text: string;
            bbox: { x0: number; y0: number; x1: number; y1: number };
          }>;
          text?: string;
        };
      }>;
    };
    const isUnidentifiedScanForHindi =
      ocrLang === 'hin' &&
      (effectiveSourceLang === 'en' || effectiveSourceLang === 'auto' || !effectiveSourceLang);
    const fallbackTessLang =
      translationMode === 'transliterate' || effectiveSourceLang === 'ur'
        ? ocrLang && ocrLang !== 'auto' && ocrLang !== 'hin' && ocrLang !== 'eng'
          ? ocrLang
          : 'urd'
        : isUnidentifiedScanForHindi
        ? 'urd+eng'
        : ocrLang && ocrLang !== 'auto'
        ? ocrLang
        : effectiveSourceLang === 'ar'
        ? 'ara'
        : 'eng';
    const result = await tesseractMod.recognize(canvas, fallbackTessLang);
    if (signal.aborted) return [];

    const cw = Math.max(1, canvas.width);
    const ch = Math.max(1, canvas.height);
    const rawRegions =
      result?.data?.paragraphs && result.data.paragraphs.length > 0
        ? result.data.paragraphs
        : result?.data?.lines || [];

    let cleaned = rawRegions
      .map((r) => ({
        text: (r.text || '').replace(/\s+/g, ' ').trim(),
        bbox: r.bbox,
      }))
      .filter((r) => r.text.length > 0 && r.bbox);

    if (cleaned.length === 0 && result?.data?.text?.trim()) {
      const rawLines = result.data.text
        .split(/\n{2,}|\n/)
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const count = Math.max(1, rawLines.length);
      cleaned = rawLines.map((lineText, idx) => {
        const y0 = Math.round(((idx / count) * 0.84 + 0.06) * ch);
        const y1 = Math.round((((idx + 1) / count) * 0.84 + 0.06) * ch);
        return {
          text: lineText,
          bbox: { x0: Math.round(cw * 0.06), y0, x1: Math.round(cw * 0.94), y1 },
        };
      });
    }

    if (cleaned.length === 0) return [];

    const translated = await translateParagraphsAligned(
      cleaned.map((c) => c.text),
      effectiveSourceLang,
      targetLang,
      () => {},
      signal,
      { mode: translationMode, keepTechTerms, simple: simpleOutput }
    );

    return cleaned.map((c, idx) => ({
      xmin: Math.max(0, Math.round((c.bbox.x0 / cw) * 1000)),
      ymin: Math.max(0, Math.round((c.bbox.y0 / ch) * 1000)),
      xmax: Math.min(1000, Math.round((c.bbox.x1 / cw) * 1000)),
      ymax: Math.min(1000, Math.round((c.bbox.y1 / ch) * 1000)),
      text: c.text,
      translatedText: translated[idx] || c.text,
    }));
  } catch {
    return [];
  }
}

function clearCanvasBuffer(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
  } catch {
    // ignore context cleanup errors
  }
  canvas.width = 0;
  canvas.height = 0;
}

function paintSourceBitmapToCanvas(
  targetCanvas: HTMLCanvasElement,
  sourceCanvas: HTMLCanvasElement
): CanvasRenderingContext2D | null {
  // Reallocate/reset buffer dimensions cleanly so browser compositor drops any previous page surface
  if (
    targetCanvas.width !== sourceCanvas.width ||
    targetCanvas.height !== sourceCanvas.height
  ) {
    targetCanvas.width = sourceCanvas.width;
    targetCanvas.height = sourceCanvas.height;
  } else if (targetCanvas.width > 0 && targetCanvas.height > 0) {
    targetCanvas.width = sourceCanvas.width;
  }
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  ctx.drawImage(sourceCanvas, 0, 0);
  ctx.restore();
  return ctx;
}

interface FittedOverlayBlockProps {
  block: CachedOverlayBlock;
  lines: SegmentedParagraphLine[];
  pageWidth: number;
  pageHeight: number;
  translateToLang?: string;
  activeSegmentIndex: number;
  activeWordTokenIndex: number;
  isPlaying: boolean;
  onClickSegment?: (segmentIndex: number) => void;
  onWordLookup?: (word: string, contextSentence: string, x: number, y: number, lang: string) => void;
}

const FittedOverlayBlock: React.FC<FittedOverlayBlockProps> = ({
  block,
  lines,
  pageWidth,
  pageHeight,
  translateToLang,
  activeSegmentIndex,
  activeWordTokenIndex,
  isPlaying,
  onClickSegment,
  onWordLookup,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const leftPct = Math.max(0, (block.x / pageWidth) * 100);
  const topPct = Math.max(0, (block.y / pageHeight) * 100);
  const widthPct = Math.max(
    4,
    Math.min(100 - leftPct, (Math.max(block.width, 32) / pageWidth) * 100)
  );
  const minHeightPct = Math.min(100 - topPct, (block.height / pageHeight) * 100);
  const maxHeightPct = Math.min(100 - topPct, (block.maxHeight / pageHeight) * 100);
  const baseFontCqw = Math.max(0.92, (block.fixedFontSize / pageWidth) * 100);
  const isCentered = block.textAlign === 'center';

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    let currentFont = baseFontCqw;
    let currentLh = isCentered ? 1.18 : 1.24;
    el.style.fontSize = `${currentFont.toFixed(3)}cqw`;
    el.style.lineHeight = String(currentLh);

    if (el.clientHeight <= 2 || el.clientWidth <= 2) return;

    const minFont = Math.max(0.68, baseFontCqw * 0.45);
    let guard = 0;
    while (
      guard < 18 &&
      currentFont > minFont &&
      (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)
    ) {
      currentFont = Math.max(minFont, currentFont * 0.92);
      currentLh = Math.max(1.06, currentLh - 0.014);
      el.style.fontSize = `${currentFont.toFixed(3)}cqw`;
      el.style.lineHeight = String(currentLh);
      guard++;
    }
  }, [block.translatedText, baseFontCqw, isCentered, pageWidth, pageHeight, maxHeightPct, widthPct]);

  const hasSegments = lines.some((l) => l.items.length > 0);

  return (
    <div
      ref={ref}
      onMouseUp={(e) => {
        if (!onWordLookup || !translateToLang) return;
        const sel = window.getSelection()?.toString().trim() || '';
        if (sel.length >= 2 && sel.length <= 80) {
          onWordLookup(sel, block.translatedText, e.clientX, e.clientY, translateToLang);
        }
      }}
      style={{
        left: `${leftPct.toFixed(3)}%`,
        top: `${topPct.toFixed(3)}%`,
        width: `${widthPct.toFixed(3)}%`,
        minHeight: `${minHeightPct.toFixed(3)}%`,
        maxHeight: `${maxHeightPct.toFixed(3)}%`,
        fontSize: `${baseFontCqw.toFixed(3)}cqw`,
        lineHeight: isCentered ? 1.18 : 1.24,
        textAlign: isCentered ? 'center' : undefined,
        backgroundColor: block.bgColor,
        color: block.isDarkBg ? '#FBF9F5' : '#1C1917',
      }}
      className={`absolute font-serif px-0.5 rounded-[2px] overflow-hidden ${
        isCentered ? 'flex flex-col items-center justify-center' : ''
      }`}
    >
      {hasSegments ? (
        lines.map((line, lIdx) => (
          <React.Fragment key={lIdx}>
            {lIdx > 0 && <br />}
            {line.indent}
            {line.items.map((sent) => {
              const isActiveSeg = sent.index === activeSegmentIndex;
              const tokens = isActiveSeg ? tokenizeSentenceWords(sent.text) : null;
              return (
                <span
                  key={sent.index}
                  role="button"
                  tabIndex={0}
                  data-active-segment={isActiveSeg ? 'true' : undefined}
                  title="Click to read aloud from this segment"
                  onClick={(e) => {
                    if ((window.getSelection()?.toString().trim() || '').length >= 2) return;
                    e.stopPropagation();
                    onClickSegment?.(sent.index);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onClickSegment?.(sent.index);
                    }
                  }}
                  className={`bb-sentence ${
                    isActiveSeg
                      ? block.isDarkBg
                        ? 'bg-[#EA580C]/35 ring-1 ring-[#EA580C]/70 rounded-[3px]'
                        : 'bb-sentence-active'
                      : ''
                  }`}
                >
                  {tokens
                    ? tokens.map((tok, tIdx) =>
                        tok.isWord ? (
                          <span
                            key={tIdx}
                            className={`bb-word ${
                              isPlaying && tIdx === activeWordTokenIndex ? 'bb-word-active' : ''
                            }`}
                          >
                            {tok.text}
                          </span>
                        ) : (
                          <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
                        )
                      )
                    : sent.text}{' '}
                </span>
              );
            })}
          </React.Fragment>
        ))
      ) : (
        block.translatedText
      )}
    </div>
  );
};

interface RawScanLayerProps {
  canvasKey: string;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

/**
 * Immutable Raw Scan Base Layer: renders the authentic physical PDF/scan page bitmap 1:1
 * without splitting spreads, merging pages, or baking translations into canvas pixels.
 */
const RawScanLayer: React.FC<RawScanLayerProps> = React.memo(({ canvasKey, canvasRef }) => (
  <canvas
    key={canvasKey}
    ref={canvasRef}
    data-layer="raw-scan"
    className="block w-full h-auto"
  />
));
RawScanLayer.displayName = 'RawScanLayer';

interface DocumentOverlayLayerProps {
  overlayLayerRef: React.RefObject<HTMLDivElement | null>;
  isRtl: boolean;
  effectiveOverlays: CachedOverlayBlock[];
  segmentedModel: ReturnType<typeof buildSegmentedParagraphModel>;
  pageWidth: number;
  pageHeight: number;
  translateToLang?: string;
  activeSegmentIndex: number;
  activeWordTokenIndex: number;
  isPlaying: boolean;
  onClickSegment: (segmentIndex: number) => void;
  onWordLookup?: (word: string, contextSentence: string, x: number, y: number, lang: string) => void;
}

/**
 * Non-Destructive Optional Overlay Layer: floats aligned OCR, transliteration, and translation
 * blocks strictly above the raw scan canvas so users can toggle back to unaltered scans anytime.
 */
const DocumentOverlayLayer: React.FC<DocumentOverlayLayerProps> = React.memo(
  ({
    overlayLayerRef,
    isRtl,
    effectiveOverlays,
    segmentedModel,
    pageWidth,
    pageHeight,
    translateToLang,
    activeSegmentIndex,
    activeWordTokenIndex,
    isPlaying,
    onClickSegment,
    onWordLookup,
  }) => (
    <div
      ref={overlayLayerRef}
      data-layer="document-overlay"
      className="absolute inset-0 pointer-events-auto select-text overflow-hidden"
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      {effectiveOverlays.map((b, idx) => (
        <FittedOverlayBlock
          key={b.index}
          block={b}
          lines={segmentedModel.paragraphSentences[idx]?.lines || []}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          translateToLang={translateToLang}
          activeSegmentIndex={activeSegmentIndex}
          activeWordTokenIndex={activeWordTokenIndex}
          isPlaying={isPlaying}
          onClickSegment={onClickSegment}
          onWordLookup={onWordLookup}
        />
      ))}
    </div>
  )
);
DocumentOverlayLayer.displayName = 'DocumentOverlayLayer';

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfBlob,
  pageNumber,
  zoomPercent,
  sourceLang = 'auto',
  ocrLang = 'eng',
  translateToLang,
  translationMode = 'free',
  keepTechTerms = false,
  simpleOutput = false,
  prefetchStepSize = 1,
  enablePrefetch = true,
  showOverlay = true,
  customTranslatedParagraphs,
  activeSegmentIndex = -1,
  activeWordTokenIndex = -1,
  isPlaying = false,
  onSegmentClick,
  onCanvasReady,
  onTotalPages,
  onPageGeometry,
  onWordLookup,
  onPageTextExtracted,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState(false);
  const [translatingOverlay, setTranslatingOverlay] = useState(false);
  const [overlayStatusLabel, setOverlayStatusLabel] = useState('Aligning layout…');
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [isBlankScanPage, setIsBlankScanPage] = useState(false);
  const [overlayBlocks, setOverlayBlocks] = useState<CachedOverlayBlock[]>([]);
  const [pageDims, setPageDims] = useState<{
    width: number;
    height: number;
    logicalWidth: number;
  } | null>(null);

  const onSegmentClickRef = useRef(onSegmentClick);
  onSegmentClickRef.current = onSegmentClick;
  const onCanvasReadyRef = useRef(onCanvasReady);
  onCanvasReadyRef.current = onCanvasReady;
  const onTotalPagesRef = useRef(onTotalPages);
  onTotalPagesRef.current = onTotalPages;
  const onPageGeometryRef = useRef(onPageGeometry);
  onPageGeometryRef.current = onPageGeometry;
  const onWordLookupRef = useRef(onWordLookup);
  onWordLookupRef.current = onWordLookup;
  const onPageTextExtractedRef = useRef(onPageTextExtracted);
  onPageTextExtractedRef.current = onPageTextExtracted;

  const isRtl = translateToLang ? Boolean(findWorldLanguage(translateToLang)?.rtl) : false;
  const canvasBufferKey = `${getPdfBlobId(pdfBlob)}-${pageNumber}-${zoomPercent}`;

  const effectiveOverlays = useMemo(() => {
    if (!customTranslatedParagraphs || customTranslatedParagraphs.length === 0) {
      return overlayBlocks;
    }
    return overlayBlocks.map((b, idx) => {
      const override = customTranslatedParagraphs[idx];
      if (typeof override === 'string' && override.trim().length > 0 && override !== b.translatedText) {
        return { ...b, translatedText: override };
      }
      return b;
    });
  }, [overlayBlocks, customTranslatedParagraphs]);

  const segmentedModel = useMemo(
    () =>
      buildSegmentedParagraphModel(
        effectiveOverlays.map((b) => b.translatedText),
        translateToLang || 'hi'
      ),
    [effectiveOverlays, translateToLang]
  );

  useEffect(() => {
    if (!showOverlay || !isPlaying || activeSegmentIndex < 0) return;
    const scrollActive = () => {
      const activeEl = overlayLayerRef.current?.querySelector<HTMLElement>(
        '[data-active-segment="true"]'
      );
      activeEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    const rafId = window.requestAnimationFrame(scrollActive);
    const onVis = () => {
      if (document.visibilityState === 'visible') scrollActive();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [activeSegmentIndex, isPlaying, effectiveOverlays, showOverlay]);

  // Clear stale page buffers immediately and paint synchronously when cached (never clear on overlay toggles)
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const cached = getCachedPdfPage(pdfBlob, pageNumber, zoomPercent);

    setError(null);

    if (!cached || !canvas) {
      clearCanvasBuffer(canvas);
      setPageDims(null);
      setIsBlankScanPage(false);
      return () => {
        clearCanvasBuffer(canvas);
      };
    }

    paintSourceBitmapToCanvas(canvas, cached.canvas);
    setPageDims({
      width: cached.width,
      height: cached.height,
      logicalWidth: cached.logicalWidth,
    });
    setIsBlankScanPage(Boolean(cached.isBlankPage));
    const inspectedLayout = inspectPhysicalLayout(cached.width, cached.height);
    onPageGeometryRef.current?.({
      pageNumber: cached.pageNumber,
      width: cached.width,
      height: cached.height,
      logicalWidth: cached.logicalWidth,
      isSpread: inspectedLayout.isSpread,
    });
    setRendering(false);
    onCanvasReadyRef.current?.(canvas);

    return () => {
      clearCanvasBuffer(canvas);
    };
  }, [pdfBlob, pageNumber, zoomPercent]);

  useLayoutEffect(() => {
    if (
      translateToLang &&
      (translateToLang !== sourceLang || translationMode === 'transliterate')
    ) {
      const ovKey = makeOverlayCacheKey(
        pdfBlob,
        pageNumber,
        zoomPercent,
        translateToLang,
        translationMode,
        keepTechTerms,
        simpleOutput
      );
      const cachedOv = getCachedPageOverlay(ovKey);
      if (cachedOv) {
        setOverlayBlocks(cachedOv.overlays);
        setTranslatingOverlay(false);
      } else {
        setOverlayBlocks([]);
      }
    } else {
      setOverlayBlocks([]);
      setTranslatingOverlay(false);
    }
  }, [
    pdfBlob,
    pageNumber,
    zoomPercent,
    sourceLang,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
  ]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const shouldTranslate = Boolean(
      translateToLang && (translateToLang !== sourceLang || translationMode === 'transliterate')
    );

    const triggerPrefetch = (anchorPage: number) => {
      if (!enablePrefetch) return;
      scheduleAdjacentPdfPrefetch({
        pdfBlob,
        anchorPage,
        zoomPercent,
        stepSize: prefetchStepSize,
        translateOverlayOptions: shouldTranslate
          ? {
              sourceLang,
              translateToLang: translateToLang!,
              translationMode,
              keepTechTerms,
              simpleOutput,
            }
          : undefined,
      });
    };

    (async () => {
      setError(null);
      const immediateCached = getCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
      if (!immediateCached) {
        setRendering(true);
      }

      try {
        const { entry, totalPages, pdfDoc } = await renderAndCachePdfPage(
          pdfBlob,
          pageNumber,
          zoomPercent
        );
        if (cancelled) return;

        onTotalPagesRef.current?.(totalPages);
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = paintSourceBitmapToCanvas(canvas, entry.canvas);
        if (!ctx) return;

        setPageDims({
          width: entry.width,
          height: entry.height,
          logicalWidth: entry.logicalWidth,
        });
        setIsBlankScanPage(Boolean(entry.isBlankPage));
        const inspectedLayout = inspectPhysicalLayout(entry.width, entry.height);
        onPageGeometryRef.current?.({
          pageNumber: entry.pageNumber,
          width: entry.width,
          height: entry.height,
          logicalWidth: entry.logicalWidth,
          isSpread: inspectedLayout.isSpread,
        });
        setRendering(false);
        onCanvasReadyRef.current?.(canvas);

        if (!shouldTranslate) {
          setOverlayBlocks([]);
          setTranslatingOverlay(false);
          triggerPrefetch(entry.pageNumber);
          return;
        }

        // Check pre-built overlay cache first (populated by background Hindi Reader prefetch or earlier visit)
        const ovKey = makeOverlayCacheKey(
          pdfBlob,
          entry.pageNumber,
          zoomPercent,
          translateToLang!,
          translationMode,
          keepTechTerms,
          simpleOutput
        );
        const cachedOv = getCachedPageOverlay(ovKey);
        if (cachedOv) {
          setOverlayBlocks(cachedOv.overlays);
          setTranslatingOverlay(false);
          onPageTextExtractedRef.current?.(
            entry.pageNumber,
            cachedOv.sourceParagraphs,
            cachedOv.translatedParagraphs
          );
          triggerPrefetch(entry.pageNumber);
          return;
        }

        setTranslatingOverlay(true);
        setOverlayStatusLabel('Aligning layout…');
        const { scale, dpr } = getZoomCacheKey(zoomPercent);
        const page = await pdfDoc.getPage(entry.pageNumber);
        if (cancelled) return;

        const hiViewport = page.getViewport({ scale: scale * dpr });
        const layoutBlocks = await extractPageLayoutBlocks(page, hiViewport);
        if (cancelled) {
          setTranslatingOverlay(false);
          return;
        }

        if (layoutBlocks.length > 0) {
          const bgSamples = layoutBlocks.map((b) =>
            sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height)
          );
          const sourceParagraphs = layoutBlocks.map((b) => b.text);
          const translatedTexts = await translateParagraphsAligned(
            sourceParagraphs,
            sourceLang,
            translateToLang!,
            () => {},
            controller.signal,
            { mode: translationMode, keepTechTerms, simple: simpleOutput }
          );
          if (cancelled) return;

          const overlays: CachedOverlayBlock[] = layoutBlocks.map((b, idx) => ({
            ...b,
            translatedText: translatedTexts[idx] || b.text,
            bgColor: bgSamples[idx].bg,
            isDarkBg: bgSamples[idx].isDarkBg,
          }));
          const translatedParagraphs = overlays.map((ov) => ov.translatedText);

          setCachedPageOverlay(ovKey, {
            overlays,
            sourceParagraphs,
            translatedParagraphs,
          });
          setOverlayBlocks(overlays);
          setTranslatingOverlay(false);
          onPageTextExtractedRef.current?.(
            entry.pageNumber,
            sourceParagraphs,
            translatedParagraphs
          );
          triggerPrefetch(entry.pageNumber);
          return;
        }

        // Scanned image PDF page (no embedded text layer): run OCR layout translation on-demand
        setOverlayStatusLabel('Scanning & translating page…');
        const scanCacheKey = `${getPdfBlobId(pdfBlob)}::scan::${entry.pageNumber}::${translateToLang}::${translationMode}::${
          keepTechTerms ? '1' : '0'
        }::${simpleOutput ? '1' : '0'}`;
        let scannedItems = scannedOcrLayoutCache.get(scanCacheKey);
        if (!scannedItems || scannedItems.length === 0) {
          scannedItems = await recognizeScannedLayoutWithFallback(
            canvas,
            sourceLang,
            translateToLang!,
            ocrLang,
            translationMode,
            keepTechTerms,
            controller.signal,
            simpleOutput
          );
          if (cancelled) return;
          if (scannedItems.length > 0) {
            scannedOcrLayoutCache.set(scanCacheKey, scannedItems);
          }
        }

        if (scannedItems.length === 0) {
          setTranslatingOverlay(false);
          triggerPrefetch(entry.pageNumber);
          return;
        }

        const cw = canvas.width;
        const ch = canvas.height;
        const convertedBlocks: PdfLayoutBlock[] = scannedItems.map((item, idx) => {
          const x = Math.max(0, (item.xmin / 1000) * cw);
          const y = Math.max(0, (item.ymin / 1000) * ch);
          const width = Math.max(24, ((item.xmax - item.xmin) / 1000) * cw);
          const height = Math.max(14, ((item.ymax - item.ymin) / 1000) * ch);
          const approxLines = Math.max(1, Math.ceil((item.text.length * 11) / Math.max(40, width)));
          const estFont = Math.max(11, Math.min(26, (height / approxLines) * 0.68));
          const isCentered =
            width < cw * 0.62 &&
            approxLines <= 3 &&
            y < ch * 0.8 &&
            Math.abs(x + width / 2 - cw / 2) <= cw * 0.065;
          return {
            index: idx,
            x,
            y,
            width,
            height,
            maxHeight: height + Math.max(4, Math.min(14, height * 0.2)),
            fontSize: estFont,
            fixedFontSize: estFont,
            text: item.text,
            lineCount: approxLines,
            textAlign: isCentered ? 'center' : 'left',
          };
        });

        const bgSamples = convertedBlocks.map((b) =>
          sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height)
        );
        const overlays: CachedOverlayBlock[] = convertedBlocks.map((b, idx) => ({
          ...b,
          translatedText: scannedItems![idx].translatedText || b.text,
          bgColor: bgSamples[idx].bg,
          isDarkBg: bgSamples[idx].isDarkBg,
        }));
        const sourceParagraphs = scannedItems.map((it) => it.text);
        const translatedParagraphs = overlays.map((ov) => ov.translatedText);

        setCachedPageOverlay(ovKey, {
          overlays,
          sourceParagraphs,
          translatedParagraphs,
        });
        setOverlayBlocks(overlays);
        setTranslatingOverlay(false);
        onPageTextExtractedRef.current?.(
          entry.pageNumber,
          sourceParagraphs,
          translatedParagraphs
        );
        triggerPrefetch(entry.pageNumber);
      } catch (err) {
        const isCancel =
          cancelled ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'RenderingCancelledException');
        if (!isCancel) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF page.');
        }
      } finally {
        if (!cancelled) {
          setRendering(false);
          setTranslatingOverlay(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    pdfBlob,
    pageNumber,
    zoomPercent,
    sourceLang,
    ocrLang,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    prefetchStepSize,
    enablePrefetch,
    retryNonce,
  ]);

  return (
    <div className="relative w-full overflow-x-auto">
      {error ? (
        <div className="py-10 px-4 text-center space-y-2.5 border border-dashed border-[#D6CEBE] dark:border-[#3A342E] rounded bg-[#FBF9F5] dark:bg-[#191613]">
          <p className="text-xs text-[#9A3412] dark:text-[#FDBA74]">{error}</p>
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="h-[32px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
          >
            Retry Render
          </button>
        </div>
      ) : (
        <div
          className="relative mx-auto border border-[#D6CEBE] dark:border-[#3A342E] shadow-sm bg-[#FFFFFF] rounded overflow-hidden"
          style={
            pageDims
              ? {
                  width: zoomPercent > 115 ? `${pageDims.logicalWidth}px` : '100%',
                  maxWidth: zoomPercent > 115 ? 'none' : `${pageDims.logicalWidth}px`,
                  aspectRatio: `${pageDims.width} / ${pageDims.height}`,
                  containerType: 'inline-size',
                }
              : undefined
          }
        >
          <RawScanLayer canvasKey={canvasBufferKey} canvasRef={canvasRef} />

          {(rendering || translatingOverlay) && (
            <div className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#FBF9F5]/95 dark:bg-[#201D1A]/95 border border-[#D6CEBE] dark:border-[#3A342E] shadow-xs text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
              <Loader2 className="w-3 h-3 animate-spin text-[#9A3412]" />
              <span>
                {translatingOverlay ? overlayStatusLabel : 'Rendering PDF…'}
              </span>
            </div>
          )}

          {!rendering && isBlankScanPage && !showOverlay && (
            <div className="px-3 py-1.5 border-t border-[#E5DEC9] bg-[#FBF9F5]/95 text-[11px] text-[#57534E] text-center">
              Archival blank flyleaf / endpaper scan (Page {pageNumber}) — advance page slider or click Next to view printed pages.
            </div>
          )}

          {!rendering && isBlankScanPage && showOverlay && effectiveOverlays.length === 0 && (
            <div className="px-3 py-1.5 border-t border-[#E5DEC9] bg-[#FBF9F5]/95 text-[11px] text-[#57534E] text-center">
              Archival blank flyleaf / endpaper scan (Page {pageNumber}) — advance page slider or click Next to view printed pages.
            </div>
          )}

          {/* Distinct, optional translated/transliterated overlay layer preserving raw scan canvas underneath */}
          {showOverlay && pageDims && effectiveOverlays.length > 0 && (
            <DocumentOverlayLayer
              overlayLayerRef={overlayLayerRef}
              isRtl={isRtl}
              effectiveOverlays={effectiveOverlays}
              segmentedModel={segmentedModel}
              pageWidth={pageDims.width}
              pageHeight={pageDims.height}
              translateToLang={translateToLang}
              activeSegmentIndex={activeSegmentIndex}
              activeWordTokenIndex={activeWordTokenIndex}
              isPlaying={isPlaying}
              onClickSegment={(segIdx) => {
                onSegmentClickRef.current?.(segmentedModel.flatSentences, segIdx);
              }}
              onWordLookup={onWordLookupRef.current}
            />
          )}
        </div>
      )}
    </div>
  );
};
