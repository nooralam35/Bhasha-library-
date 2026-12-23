import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText, Loader2, RefreshCw, RotateCcw, ScanText } from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { tokenizeSentenceWords } from '../services/audiobookEngine';
import { inspectPhysicalLayout } from '../services/documentMetadata';
import {
  extractPageLayoutBlocks,
  hasReadablePdfParagraphs,
  normalizeOverlayBoundingBoxes,
  sampleBlockBackgroundRgb,
  samplePagePaperBackgroundRgb,
  type PdfLayoutBlock,
} from '../services/pdfLayoutEngine';
import {
  evictCachedPdfPage,
  getCachedPageOverlay,
  getCachedPdfPage,
  getCanvasRetryDelayMs,
  getPdfBlobId,
  getZoomCacheKey,
  invalidateCachedPdfDocument,
  makeOverlayCacheKey,
  mapParagraphsToOverlayBlocks,
  MAX_CANVAS_AUTO_RETRIES,
  registerScannedOverlayRecognizer,
  renderAndCachePdfPage,
  resolveCanvasFallbackState,
  scheduleAdjacentPdfPrefetch,
  setCachedPageOverlay,
  shouldAutoRetryCanvasRender,
  shouldInitializeOverlayOnMountOrActivation,
  type CachedOverlayBlock,
  type CachedPageOverlay,
} from '../services/pdfPageCache';
import {
  buildSegmentedParagraphModel,
  translateParagraphsAligned,
  type SegmentedParagraphLine,
} from '../services/translator';
import {
  buildBlobScanOcrCacheKey,
  computeBlobFingerprint,
} from '../services/multiLayerCache';
import {
  recognizeScannedLayoutWithFallback,
  type ScannedOcrItem,
} from '../services/scannedOcr';
import type { TranslationMode } from '../types';
import { formatCleanApiError, isTransientAiError } from '../utils/errorFormatter';
import { ErrorBoundary } from './ErrorBoundary';

interface PdfPageCanvasProps {
  pdfBlob: Blob;
  pageNumber: number;
  zoomPercent: number;
  fitWidth?: boolean;
  bypassResponsiveReflow?: boolean;
  isActive?: boolean;
  fontScaleMultiplier?: number;
  sourceLang?: string;
  ocrLang?: string;
  translateToLang?: string;
  translationMode?: TranslationMode;
  keepTechTerms?: boolean;
  simpleOutput?: boolean;
  prefetchStepSize?: number;
  enablePrefetch?: boolean;
  showOverlay?: boolean;
  ocrRefreshNonce?: number;
  customTranslatedParagraphs?: string[];
  isCustomTranslationEdited?: boolean;
  activeSegmentIndex?: number;
  activeWordTokenIndex?: number;
  isPlaying?: boolean;
  onSegmentClick?: (flatSentences: string[], startIndex: number) => void;
  onSwitchToTextView?: () => void;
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
  forceRescan?: boolean;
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
    forceRescan = false,
    signal,
  } = params;

  const effectiveSourceLang = sourceLang || 'auto';

  const ovKey = makeOverlayCacheKey(
    pdfBlob,
    pageNumber,
    zoomPercent,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput
  );
  if (!forceRescan) {
    const existing = getCachedPageOverlay(ovKey);
    if (existing) return existing;
  }

  const { entry } = await renderAndCachePdfPage(pdfBlob, pageNumber, zoomPercent);
  if (signal.aborted) return null;

  const blobFp = await computeBlobFingerprint(pdfBlob);
  if (signal.aborted) return null;
  const persistentScanKey = buildBlobScanOcrCacheKey(
    blobFp,
    entry.pageNumber,
    effectiveSourceLang,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput
  );
  const scanCacheKey = `${getPdfBlobId(pdfBlob)}::scan-v4::${entry.pageNumber}::${translateToLang}::${translationMode}::${
    keepTechTerms ? '1' : '0'
  }::${simpleOutput ? '1' : '0'}`;
  let scannedItems = forceRescan ? undefined : scannedOcrLayoutCache.get(scanCacheKey);
  if (!scannedItems || scannedItems.length === 0) {
    const ocrOutcome = await recognizeScannedLayoutWithFallback(
      entry.canvas,
      effectiveSourceLang,
      translateToLang,
      ocrLang,
      translationMode,
      keepTechTerms,
      signal,
      simpleOutput,
      { persistentCacheKey: persistentScanKey, forceRescan }
    );
    if (signal.aborted) return null;
    scannedItems = ocrOutcome.items;
    if (scannedItems.length > 0) {
      scannedOcrLayoutCache.set(scanCacheKey, scannedItems);
    }
  }

  if (scannedItems.length === 0) return null;

  const ctx = entry.canvas.getContext('2d', { willReadFrequently: true });
  const cw = Math.max(1, entry.canvas.width);
  const ch = Math.max(1, entry.canvas.height);
  const rawBlocks = scannedItems.map((item, idx) => {
    const x = Math.max(0, (item.xmin / 1000) * cw);
    const y = Math.max(0, (item.ymin / 1000) * ch);
    const width = Math.max(24, ((item.xmax - item.xmin) / 1000) * cw);
    const height = Math.max(14, ((item.ymax - item.ymin) / 1000) * ch);
    const textLen = Math.max(1, item.text.trim().length);
    const estFromAspect = Math.round(Math.sqrt((textLen * 0.48 * height) / Math.max(24, width)));
    const approxLines =
      textLen <= 42 && height <= cw * 0.052
        ? 1
        : Math.max(1, Math.min(Math.max(1, Math.floor(height / Math.max(10, cw * 0.01))), estFromAspect));
    const estFont = Math.max(
      cw * 0.0095,
      Math.min(cw * 0.038, (height / approxLines) * 0.68)
    );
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
      maxHeight: height + Math.max(3, Math.min(10, height * 0.16)),
      fontSize: estFont,
      fixedFontSize: estFont,
      text: item.text,
      lineCount: approxLines,
      textAlign: (isCentered ? 'center' : 'left') as 'center' | 'left',
      translatedText: item.translatedText || item.text,
    };
  });

  const convertedBlocks = normalizeOverlayBoundingBoxes(rawBlocks, cw, ch);
  const paperBaseline = ctx ? samplePagePaperBackgroundRgb(ctx) : undefined;
  const bgSamples = ctx
    ? convertedBlocks.map((b) =>
        sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height, paperBaseline)
      )
    : convertedBlocks.map(() => ({ bg: '#FBF9F5', isDarkBg: false }));

  const overlays: CachedOverlayBlock[] = convertedBlocks.map((b, idx) => ({
    ...b,
    translatedText: b.translatedText || b.text,
    bgColor: bgSamples[idx].bg,
    isDarkBg: bgSamples[idx].isDarkBg,
  }));
  const result: CachedPageOverlay = {
    overlays,
    sourceParagraphs: convertedBlocks.map((b) => b.text),
    translatedParagraphs: overlays.map((ov) => ov.translatedText),
  };
  setCachedPageOverlay(ovKey, result);
  return result;
}

registerScannedOverlayRecognizer(recognizeAndCacheScannedPageOverlay);

const scannedOcrLayoutCache = new Map<string, ScannedOcrItem[]>();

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
  if (sourceCanvas.width === 0 || sourceCanvas.height === 0) return null;
  if (
    targetCanvas.width !== sourceCanvas.width ||
    targetCanvas.height !== sourceCanvas.height
  ) {
    targetCanvas.width = sourceCanvas.width;
    targetCanvas.height = sourceCanvas.height;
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
  fontScaleMultiplier: number;
  isOverlayVisible: boolean;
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
  fontScaleMultiplier,
  isOverlayVisible,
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
    1.5,
    Math.min(100 - leftPct, (Math.max(block.width, 16) / pageWidth) * 100)
  );
  const minHeightPct = Math.min(100 - topPct, (block.height / pageHeight) * 100);
  const maxHeightPct = Math.min(100 - topPct, (block.maxHeight / pageHeight) * 100);
  const baseFontCqw = Math.max(0.86, (block.fixedFontSize / pageWidth) * 100) * fontScaleMultiplier;
  const isCentered = block.textAlign === 'center';
  const isRightAligned = block.textAlign === 'right';

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !isOverlayVisible) return;

    let currentFont = baseFontCqw;
    let currentLh = isCentered ? 1.18 : 1.24;
    el.style.fontSize = `${currentFont.toFixed(3)}cqw`;
    el.style.lineHeight = String(currentLh);

    if (el.clientHeight <= 2 || el.clientWidth <= 2) return;

    const minFont = Math.max(0.68, baseFontCqw * 0.56);
    let guard = 0;
    while (
      guard < 20 &&
      currentFont > minFont &&
      (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
    ) {
      currentFont = Math.max(minFont, currentFont * 0.92);
      currentLh = Math.max(1.08, currentLh - 0.015);
      el.style.fontSize = `${currentFont.toFixed(3)}cqw`;
      el.style.lineHeight = String(currentLh);
      guard++;
    }
  }, [
    block.translatedText,
    baseFontCqw,
    isCentered,
    isRightAligned,
    pageWidth,
    pageHeight,
    maxHeightPct,
    widthPct,
    isOverlayVisible,
  ]);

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
        textAlign: isCentered ? 'center' : isRightAligned ? 'right' : undefined,
        backgroundColor: block.bgColor,
        boxShadow: `0 0 0 2.5px ${block.bgColor}`,
        opacity: 1,
        isolation: 'isolate',
        zIndex: 2,
        color: block.isDarkBg ? '#FBF9F5' : '#1C1917',
      }}
      className={`absolute box-border font-serif px-1.5 py-[2px] rounded-[2px] min-w-0 max-w-full bb-translation-bound whitespace-pre-wrap ${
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
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

/**
 * Immutable Raw Scan Base Layer: preserves the mounted <canvas> DOM node across page turns,
 * zoom adjustments, and mode switches so GPU compositor surfaces never tear or flash blank.
 */
const RawScanLayer: React.FC<RawScanLayerProps> = React.memo(({ canvasRef }) => (
  <canvas
    ref={canvasRef}
    data-layer="raw-scan"
    className="block w-full h-auto"
  />
));
RawScanLayer.displayName = 'RawScanLayer';

interface DocumentOverlayLayerProps {
  overlayLayerRef: React.RefObject<HTMLDivElement | null>;
  visible: boolean;
  isActive: boolean;
  isRtl: boolean;
  effectiveOverlays: CachedOverlayBlock[];
  segmentedModel: ReturnType<typeof buildSegmentedParagraphModel>;
  pageWidth: number;
  pageHeight: number;
  fontScaleMultiplier: number;
  translateToLang?: string;
  activeSegmentIndex: number;
  activeWordTokenIndex: number;
  isPlaying: boolean;
  onClickSegment: (segmentIndex: number) => void;
  onWordLookup?: (word: string, contextSentence: string, x: number, y: number, lang: string) => void;
}

/**
 * Non-Destructive Optional Overlay Layer: floats aligned OCR, transliteration, and translation
 * blocks strictly above the raw scan canvas and toggles visibility via CSS without unmounting.
 */
const DocumentOverlayLayer: React.FC<DocumentOverlayLayerProps> = React.memo(
  ({
    overlayLayerRef,
    visible,
    isActive,
    isRtl,
    effectiveOverlays,
    segmentedModel,
    pageWidth,
    pageHeight,
    fontScaleMultiplier,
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
      aria-hidden={!visible}
      className={
        visible
          ? 'absolute inset-0 pointer-events-auto select-text bb-translation-bound'
          : 'hidden'
      }
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      {effectiveOverlays.map((b, idx) =>
        b.translatedText && b.translatedText.trim().length > 0 ? (
          <FittedOverlayBlock
            key={`${b.index}-${Math.round(b.x)}-${Math.round(b.y)}-${Math.round(b.width)}`}
            block={b}
            lines={segmentedModel.paragraphSentences[idx]?.lines || []}
            pageWidth={pageWidth}
            pageHeight={pageHeight}
            fontScaleMultiplier={fontScaleMultiplier}
            isOverlayVisible={visible && isActive}
            translateToLang={translateToLang}
            activeSegmentIndex={activeSegmentIndex}
            activeWordTokenIndex={activeWordTokenIndex}
            isPlaying={isPlaying}
            onClickSegment={onClickSegment}
            onWordLookup={onWordLookup}
          />
        ) : null
      )}
    </div>
  )
);
DocumentOverlayLayer.displayName = 'DocumentOverlayLayer';

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfBlob,
  pageNumber,
  zoomPercent,
  fitWidth = false,
  bypassResponsiveReflow = true,
  isActive = true,
  fontScaleMultiplier = 1,
  sourceLang = 'auto',
  ocrLang = 'eng',
  translateToLang,
  translationMode = 'free',
  keepTechTerms = false,
  simpleOutput = false,
  prefetchStepSize = 1,
  enablePrefetch = true,
  showOverlay = true,
  ocrRefreshNonce = 0,
  customTranslatedParagraphs,
  isCustomTranslationEdited = false,
  activeSegmentIndex = -1,
  activeWordTokenIndex = -1,
  isPlaying = false,
  onSegmentClick,
  onSwitchToTextView,
  onCanvasReady,
  onTotalPages,
  onPageGeometry,
  onWordLookup,
  onPageTextExtracted,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const curlCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const curlLeafWrapRef = useRef<HTMLDivElement | null>(null);
  const activeLeafWrapRef = useRef<HTMLDivElement | null>(null);
  const curlCreaseRef = useRef<HTMLDivElement | null>(null);
  const overlayLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState(false);
  const [hasPaintedBitmap, setHasPaintedBitmap] = useState(false);
  const [translatingOverlay, setTranslatingOverlay] = useState(false);
  const [overlayStatusLabel, setOverlayStatusLabel] = useState('Aligning layout…');
  const [error, setError] = useState<string | null>(null);
  const [ocrNotice, setOcrNotice] = useState<string | null>(null);
  const [overlayNotice, setOverlayNotice] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [overlayInitNonce, setOverlayInitNonce] = useState(0);
  const [autoRetryCount, setAutoRetryCount] = useState(0);
  const [isAutoRetrying, setIsAutoRetrying] = useState(false);
  const [isBlankScanPage, setIsBlankScanPage] = useState(false);
  const [overlayBlocks, setOverlayBlocks] = useState<CachedOverlayBlock[]>([]);
  const [activePageCurl, setActivePageCurl] = useState<{
    id: number;
    dir: 'next' | 'prev';
  } | null>(null);
  const [pageDims, setPageDims] = useState<{
    width: number;
    height: number;
    logicalWidth: number;
  } | null>(null);

  const autoRetryTimerRef = useRef<number | null>(null);
  const ocrAutoRetryTimerRef = useRef<number | null>(null);
  const curlTimerRef = useRef<number | null>(null);
  const curlSequenceRef = useRef<number>(0);
  const prevPageNumberRef = useRef<number>(pageNumber);
  const prevBlobIdRef = useRef<number>(getPdfBlobId(pdfBlob));
  const ocrAutoRetryCountRef = useRef<number>(0);
  const forceRescanRef = useRef(false);
  const prevIsActiveRef = useRef<boolean>(isActive);
  const primaryRenderSettledKeyRef = useRef<string>('');

  const onSegmentClickRef = useRef(onSegmentClick);
  onSegmentClickRef.current = onSegmentClick;
  const onSwitchToTextViewRef = useRef(onSwitchToTextView);
  onSwitchToTextViewRef.current = onSwitchToTextView;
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
  const pdfBlobId = getPdfBlobId(pdfBlob);
  const lastPaintedBlobIdRef = useRef<number | null>(null);

  const clearPageCurl = useCallback(() => {
    if (curlTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(curlTimerRef.current);
      curlTimerRef.current = null;
    }
    setActivePageCurl(null);
    clearCanvasBuffer(curlCanvasRef.current);
  }, []);

  const clearAutoRetryTimer = useCallback(() => {
    if (autoRetryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    if (ocrAutoRetryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(ocrAutoRetryTimerRef.current);
      ocrAutoRetryTimerRef.current = null;
    }
  }, []);

  const handleRetryPage = useCallback(() => {
    clearAutoRetryTimer();
    ocrAutoRetryCountRef.current = 0;
    evictCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
    setAutoRetryCount(0);
    setIsAutoRetrying(false);
    setError(null);
    setOverlayNotice(null);
    setOcrNotice(null);
    setRetryNonce((n) => n + 1);
  }, [clearAutoRetryTimer, pdfBlob, pageNumber, zoomPercent]);

  const handleReloadDocument = useCallback(() => {
    clearAutoRetryTimer();
    ocrAutoRetryCountRef.current = 0;
    invalidateCachedPdfDocument(pdfBlob);
    setAutoRetryCount(0);
    setIsAutoRetrying(false);
    setError(null);
    setOverlayNotice(null);
    setOcrNotice(null);
    setHasPaintedBitmap(false);
    setPageDims(null);
    setOverlayBlocks([]);
    setRetryNonce((n) => n + 1);
  }, [clearAutoRetryTimer, pdfBlob]);

  const handleOverlayAutoRecover = useCallback(() => {
    setOverlayNotice('Translation overlay layer recovered safely above the scan page.');
  }, []);

  const effectiveOverlays = useMemo(() => {
    if (
      customTranslatedParagraphs &&
      customTranslatedParagraphs.length > 0 &&
      (isCustomTranslationEdited || customTranslatedParagraphs.length === overlayBlocks.length)
    ) {
      return mapParagraphsToOverlayBlocks(overlayBlocks, customTranslatedParagraphs);
    }
    return overlayBlocks;
  }, [overlayBlocks, customTranslatedParagraphs, isCustomTranslationEdited]);

  const segmentedModel = useMemo(
    () =>
      buildSegmentedParagraphModel(
        effectiveOverlays.map((b) => b.translatedText),
        translateToLang || 'hi'
      ),
    [effectiveOverlays, translateToLang]
  );

  // Clean up GPU canvas memory and retry timers strictly on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    const curlCanvas = curlCanvasRef.current;
    return () => {
      clearAutoRetryTimer();
      clearPageCurl();
      clearCanvasBuffer(canvas);
      clearCanvasBuffer(curlCanvas);
    };
  }, [clearAutoRetryTimer, clearPageCurl]);

  useEffect(() => {
    if (!isActive || !showOverlay || !isPlaying || activeSegmentIndex < 0) return;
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
  }, [activeSegmentIndex, isPlaying, effectiveOverlays, showOverlay, isActive]);

  // Reset retry state, capture outgoing bitmap leaf for 3D page-curl transition, and repaint synchronously from cache
  useLayoutEffect(() => {
    clearAutoRetryTimer();
    ocrAutoRetryCountRef.current = 0;
    setAutoRetryCount(0);
    setIsAutoRetrying(false);
    setError(null);

    const prevPage = prevPageNumberRef.current;
    const prevBlob = prevBlobIdRef.current;
    prevPageNumberRef.current = pageNumber;
    prevBlobIdRef.current = pdfBlobId;

    const canvas = canvasRef.current;
    const curlCanvas = curlCanvasRef.current;
    const isSameDocPageTurn = prevBlob === pdfBlobId && prevPage !== pageNumber && prevPage > 0;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prevBlob !== pdfBlobId) {
      clearPageCurl();
    } else if (
      isSameDocPageTurn &&
      !prefersReducedMotion &&
      canvas &&
      canvas.width > 0 &&
      canvas.height > 0 &&
      curlCanvas
    ) {
      const dir: 'next' | 'prev' = pageNumber > prevPage ? 'next' : 'prev';
      const captured = Boolean(paintSourceBitmapToCanvas(curlCanvas, canvas));
      if (captured) {
        if (curlTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(curlTimerRef.current);
          curlTimerRef.current = null;
        }
        curlSequenceRef.current += 1;
        setActivePageCurl({ id: curlSequenceRef.current, dir });
        if (typeof window !== 'undefined') {
          curlTimerRef.current = window.setTimeout(() => {
            curlTimerRef.current = null;
            setActivePageCurl(null);
            clearCanvasBuffer(curlCanvasRef.current);
          }, 485);
        }
      }
    }

    const cached = getCachedPdfPage(pdfBlob, pageNumber, zoomPercent);

    if (!cached || !canvas) {
      if (lastPaintedBlobIdRef.current !== pdfBlobId) {
        setHasPaintedBitmap(false);
        setPageDims(null);
      }
      setIsBlankScanPage(false);
      return;
    }

    const painted = paintSourceBitmapToCanvas(canvas, cached.canvas);
    if (!painted) {
      evictCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
      return;
    }

    lastPaintedBlobIdRef.current = pdfBlobId;
    setHasPaintedBitmap(true);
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
  }, [clearAutoRetryTimer, clearPageCurl, pdfBlob, pdfBlobId, pageNumber, zoomPercent]);

  // Synchronously restart 3D leaf-curl CSS animations on every directional turn (including rapid clicks)
  useLayoutEffect(() => {
    const leafEl = curlLeafWrapRef.current;
    const activeEl = activeLeafWrapRef.current;
    const creaseEl = curlCreaseRef.current;

    const stripCurlClasses = (el: HTMLElement | null) => {
      if (!el) return;
      el.classList.remove(
        'bb-pdf-curl-leaf-next',
        'bb-pdf-curl-leaf-prev',
        'bb-pdf-underlay-next',
        'bb-pdf-underlay-prev',
        'bb-pdf-curl-crease-next',
        'bb-pdf-curl-crease-prev'
      );
    };

    stripCurlClasses(leafEl);
    stripCurlClasses(activeEl);
    stripCurlClasses(creaseEl);

    if (!activePageCurl) return;

    void leafEl?.offsetWidth;
    void activeEl?.offsetWidth;

    if (activePageCurl.dir === 'next') {
      leafEl?.classList.add('bb-pdf-curl-leaf-next');
      activeEl?.classList.add('bb-pdf-underlay-next');
      creaseEl?.classList.add('bb-pdf-curl-crease-next');
    } else {
      leafEl?.classList.add('bb-pdf-underlay-prev');
      activeEl?.classList.add('bb-pdf-curl-leaf-prev');
      creaseEl?.classList.add('bb-pdf-curl-crease-prev');
    }
  }, [activePageCurl]);

  // Hydrate cached overlay synchronously on mount and parameter changes
  useLayoutEffect(() => {
    setOcrNotice(null);
    setOverlayNotice(null);
    if (translateToLang) {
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
    ocrRefreshNonce,
  ]);

  const activeOverlayRenderKey = `${pdfBlobId}::${pageNumber}::${zoomPercent}::${translateToLang || ''}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}::${ocrRefreshNonce}`;

  // Restore canvas bitmap & ensure translated overlays initialize reliably when Reader becomes active
  useEffect(() => {
    const becameActive = !prevIsActiveRef.current && isActive;
    prevIsActiveRef.current = isActive;
    if (!isActive) return;

    const canvas = canvasRef.current;
    const cached = getCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
    let canvasReadyNow = hasPaintedBitmap && Boolean(canvas && canvas.width > 0 && canvas.height > 0);
    const hasSettledCurrentKey = primaryRenderSettledKeyRef.current === activeOverlayRenderKey;

    if (canvas && (!canvasReadyNow || canvas.width === 0)) {
      if (cached) {
        const painted = paintSourceBitmapToCanvas(canvas, cached.canvas);
        if (painted) {
          lastPaintedBlobIdRef.current = pdfBlobId;
          canvasReadyNow = true;
          setHasPaintedBitmap(true);
          setPageDims({
            width: cached.width,
            height: cached.height,
            logicalWidth: cached.logicalWidth,
          });
          onCanvasReadyRef.current?.(canvas);
        } else {
          evictCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
          setRetryNonce((n) => n + 1);
          return;
        }
      } else if ((becameActive || hasSettledCurrentKey) && !rendering && !isAutoRetrying && !error) {
        setRetryNonce((n) => n + 1);
        return;
      }
    }

    if (translateToLang) {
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
      if (cachedOv && overlayBlocks.length === 0) {
        setOverlayBlocks(cachedOv.overlays);
        setTranslatingOverlay(false);
        onPageTextExtractedRef.current?.(
          pageNumber,
          cachedOv.sourceParagraphs,
          cachedOv.translatedParagraphs
        );
        return;
      }

      if (
        (becameActive || hasSettledCurrentKey) &&
        shouldInitializeOverlayOnMountOrActivation({
          hasTranslateLang: true,
          hasPaintedBitmap: canvasReadyNow,
          isBlankScanPage,
          translatingOverlay,
          overlayCount: overlayBlocks.length,
          error,
          ocrNotice,
        })
      ) {
        setOverlayInitNonce((n) => n + 1);
      }
    }
  }, [
    isActive,
    activeOverlayRenderKey,
    pdfBlob,
    pdfBlobId,
    pageNumber,
    zoomPercent,
    translateToLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    hasPaintedBitmap,
    rendering,
    isAutoRetrying,
    error,
    isBlankScanPage,
    translatingOverlay,
    overlayBlocks.length,
    ocrNotice,
  ]);

  // Primary rendering + automatic canvas retry + mount/overlay extraction pipeline
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const shouldTranslate = Boolean(translateToLang);
    const shouldForceRescan = forceRescanRef.current;
    if (shouldForceRescan) {
      forceRescanRef.current = false;
    }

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
              ocrLang,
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
      setOcrNotice(null);
      const immediateCached = getCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
      if (!immediateCached) {
        setRendering(true);
      }

      let paintedCanvas: HTMLCanvasElement | null = null;
      let paintedCtx: CanvasRenderingContext2D | null = null;
      let renderedEntry!: Awaited<ReturnType<typeof renderAndCachePdfPage>>['entry'];
      let renderedDoc!: Awaited<ReturnType<typeof renderAndCachePdfPage>>['pdfDoc'];

      try {
        const rendered = await renderAndCachePdfPage(pdfBlob, pageNumber, zoomPercent);
        if (cancelled) return;

        onTotalPagesRef.current?.(rendered.totalPages);
        const canvas = canvasRef.current;
        if (!canvas) {
          throw new Error('Canvas mount element was unavailable.');
        }

        const ctx = paintSourceBitmapToCanvas(canvas, rendered.entry.canvas);
        if (!ctx || canvas.width === 0 || canvas.height === 0) {
          throw new Error('Canvas bitmap failed to initialize.');
        }

        clearAutoRetryTimer();
        setIsAutoRetrying(false);
        paintedCanvas = canvas;
        paintedCtx = ctx;
        renderedEntry = rendered.entry;
        renderedDoc = rendered.pdfDoc;

        lastPaintedBlobIdRef.current = pdfBlobId;
        setHasPaintedBitmap(true);
        setPageDims({
          width: renderedEntry.width,
          height: renderedEntry.height,
          logicalWidth: renderedEntry.logicalWidth,
        });
        setIsBlankScanPage(Boolean(renderedEntry.isBlankPage));
        const inspectedLayout = inspectPhysicalLayout(renderedEntry.width, renderedEntry.height);
        onPageGeometryRef.current?.({
          pageNumber: renderedEntry.pageNumber,
          width: renderedEntry.width,
          height: renderedEntry.height,
          logicalWidth: renderedEntry.logicalWidth,
          isSpread: inspectedLayout.isSpread,
        });
        setRendering(false);
        onCanvasReadyRef.current?.(canvas);
      } catch (renderErr) {
        const isIntentionalCancel =
          cancelled ||
          (renderErr instanceof DOMException && renderErr.name === 'AbortError');
        if (isIntentionalCancel) return;

        if (
          shouldAutoRetryCanvasRender({
            attempt: autoRetryCount,
            cancelled,
            error: renderErr,
            canvasReady: false,
          })
        ) {
          const delayMs = getCanvasRetryDelayMs(autoRetryCount);
          evictCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
          if (autoRetryCount >= 1) {
            invalidateCachedPdfDocument(pdfBlob);
          }
          setIsAutoRetrying(true);
          setRendering(true);
          setError(null);
          clearAutoRetryTimer();
          autoRetryTimerRef.current = window.setTimeout(() => {
            autoRetryTimerRef.current = null;
            setAutoRetryCount((c) => c + 1);
            setRetryNonce((n) => n + 1);
          }, delayMs);
          return;
        }

        setIsAutoRetrying(false);
        setRendering(false);
        setTranslatingOverlay(false);
        setError(formatCleanApiError(renderErr, 'general'));
        return;
      }

      if (!paintedCanvas || !paintedCtx) return;

      try {
        if (!shouldTranslate) {
          setOverlayBlocks([]);
          setTranslatingOverlay(false);
          triggerPrefetch(renderedEntry.pageNumber);
          return;
        }

        const ovKey = makeOverlayCacheKey(
          pdfBlob,
          renderedEntry.pageNumber,
          zoomPercent,
          translateToLang!,
          translationMode,
          keepTechTerms,
          simpleOutput
        );
        const cachedOv = shouldForceRescan ? null : getCachedPageOverlay(ovKey);
        if (cachedOv) {
          setOverlayBlocks(cachedOv.overlays);
          setTranslatingOverlay(false);
          onPageTextExtractedRef.current?.(
            renderedEntry.pageNumber,
            cachedOv.sourceParagraphs,
            cachedOv.translatedParagraphs
          );
          triggerPrefetch(renderedEntry.pageNumber);
          return;
        }

        setTranslatingOverlay(true);
        setOverlayStatusLabel('Aligning layout…');
        const { scale, dpr } = getZoomCacheKey(zoomPercent);
        const page = await renderedDoc.getPage(renderedEntry.pageNumber);
        if (cancelled) return;

        const hiViewport = page.getViewport({ scale: scale * dpr });
        const layoutBlocks = await extractPageLayoutBlocks(page, hiViewport);
        if (cancelled) {
          setTranslatingOverlay(false);
          return;
        }

        const embeddedParagraphs = layoutBlocks.map((b) => b.text);
        if (layoutBlocks.length > 0 && hasReadablePdfParagraphs(embeddedParagraphs)) {
          // Recover silently if PDF.js flushed all-white on a known text page
          if (renderedEntry.isBlankPage && autoRetryCount < MAX_CANVAS_AUTO_RETRIES) {
            evictCachedPdfPage(pdfBlob, pageNumber, zoomPercent);
            setIsAutoRetrying(true);
            clearAutoRetryTimer();
            autoRetryTimerRef.current = window.setTimeout(() => {
              autoRetryTimerRef.current = null;
              setAutoRetryCount((c) => c + 1);
              setRetryNonce((n) => n + 1);
            }, getCanvasRetryDelayMs(autoRetryCount));
            return;
          }

          const normalizedEmbedded = normalizeOverlayBoundingBoxes(
            layoutBlocks,
            paintedCanvas.width,
            paintedCanvas.height
          );
          const normalizedSourceParagraphs = normalizedEmbedded.map((b) => b.text);
          const paperBaseline = samplePagePaperBackgroundRgb(paintedCtx);
          const bgSamples = normalizedEmbedded.map((b) =>
            sampleBlockBackgroundRgb(paintedCtx!, b.x, b.y, b.width, b.height, paperBaseline)
          );
          const translatedTexts = await translateParagraphsAligned(
            normalizedSourceParagraphs,
            sourceLang,
            translateToLang!,
            () => {},
            controller.signal,
            { mode: translationMode, keepTechTerms, simple: simpleOutput }
          );
          if (cancelled) return;

          const overlays: CachedOverlayBlock[] = normalizedEmbedded.map((b, idx) => ({
            ...b,
            translatedText: translatedTexts[idx] || b.text,
            bgColor: bgSamples[idx].bg,
            isDarkBg: bgSamples[idx].isDarkBg,
          }));
          const translatedParagraphs = overlays.map((ov) => ov.translatedText);

          setCachedPageOverlay(ovKey, {
            overlays,
            sourceParagraphs: normalizedSourceParagraphs,
            translatedParagraphs,
          });
          setOverlayBlocks(overlays);
          setTranslatingOverlay(false);
          onPageTextExtractedRef.current?.(
            renderedEntry.pageNumber,
            normalizedSourceParagraphs,
            translatedParagraphs
          );
          triggerPrefetch(renderedEntry.pageNumber);
          return;
        }

        if (renderedEntry.isBlankPage && !shouldForceRescan) {
          setTranslatingOverlay(false);
          triggerPrefetch(renderedEntry.pageNumber);
          return;
        }

        setOverlayStatusLabel('Converting page…');
        const blobFp = await computeBlobFingerprint(pdfBlob);
        if (cancelled) return;
        const persistentScanKey = buildBlobScanOcrCacheKey(
          blobFp,
          renderedEntry.pageNumber,
          sourceLang || 'auto',
          translateToLang!,
          translationMode,
          keepTechTerms,
          simpleOutput
        );
        const scanCacheKey = `${pdfBlobId}::scan-v4::${renderedEntry.pageNumber}::${translateToLang}::${translationMode}::${
          keepTechTerms ? '1' : '0'
        }::${simpleOutput ? '1' : '0'}`;
        let scannedItems = shouldForceRescan ? undefined : scannedOcrLayoutCache.get(scanCacheKey);
        let scanErrorMsg: string | undefined;
        let scanRetryable = false;
        if (!scannedItems || scannedItems.length === 0) {
          const ocrOutcome = await recognizeScannedLayoutWithFallback(
            paintedCanvas,
            sourceLang,
            translateToLang!,
            ocrLang,
            translationMode,
            keepTechTerms,
            controller.signal,
            simpleOutput,
            { persistentCacheKey: persistentScanKey, forceRescan: shouldForceRescan }
          );
          if (cancelled) return;
          scannedItems = ocrOutcome.items;
          scanErrorMsg = ocrOutcome.error ? formatCleanApiError(ocrOutcome.error, 'ocr') : undefined;
          scanRetryable = Boolean(ocrOutcome.retryable || (scanErrorMsg && isTransientAiError(scanErrorMsg)));
          if (scannedItems.length > 0) {
            ocrAutoRetryCountRef.current = 0;
            scannedOcrLayoutCache.set(scanCacheKey, scannedItems);
          }
        }

        if (scannedItems.length === 0) {
          setTranslatingOverlay(false);
          if (!renderedEntry.isBlankPage) {
            const cleanNotice = formatCleanApiError(
              scanErrorMsg ||
                'OCR could not read text on this page automatically. Original scan remains visible — tap Retry OCR or open Text View.',
              'ocr'
            );
            setOcrNotice(cleanNotice);
            if (
              scanRetryable &&
              ocrAutoRetryCountRef.current < 1 &&
              typeof window !== 'undefined'
            ) {
              ocrAutoRetryCountRef.current += 1;
              if (ocrAutoRetryTimerRef.current !== null) {
                window.clearTimeout(ocrAutoRetryTimerRef.current);
              }
              ocrAutoRetryTimerRef.current = window.setTimeout(() => {
                ocrAutoRetryTimerRef.current = null;
                forceRescanRef.current = true;
                setRetryNonce((n) => n + 1);
              }, 2800);
            }
          }
          triggerPrefetch(renderedEntry.pageNumber);
          return;
        }

        const cw = paintedCanvas.width;
        const ch = paintedCanvas.height;
        const rawBlocks = scannedItems.map((item, idx) => {
          const x = Math.max(0, (item.xmin / 1000) * cw);
          const y = Math.max(0, (item.ymin / 1000) * ch);
          const width = Math.max(16, ((item.xmax - item.xmin) / 1000) * cw);
          const height = Math.max(14, ((item.ymax - item.ymin) / 1000) * ch);
          const textLen = Math.max(1, item.text.trim().length);
          const estFromAspect = Math.round(Math.sqrt((textLen * 0.48 * height) / Math.max(24, width)));
          const approxLines =
            textLen <= 42 && height <= cw * 0.052
              ? 1
              : Math.max(1, Math.min(Math.max(1, Math.floor(height / Math.max(10, cw * 0.01))), estFromAspect));
          const estFont = Math.max(
            cw * 0.0095,
            Math.min(cw * 0.038, (height / approxLines) * 0.68)
          );
          const isCentered =
            width < cw * 0.62 &&
            approxLines <= 3 &&
            y < ch * 0.8 &&
            Math.abs(x + width / 2 - cw / 2) <= cw * 0.065;
          const rtlMatches = (item.text || '').match(/[\u0590-\u08FF\uFB50-\uFEFF]/g);
          const ltrMatches = (item.text || '').match(
            /[A-Za-z\u00C0-\u024F\u0900-\u097F\u0980-\u0DFF]/g
          );
          const itemIsRtl = Boolean(
            rtlMatches &&
              rtlMatches.length > 0 &&
              rtlMatches.length >= (ltrMatches ? ltrMatches.length : 0)
          );
          return {
            index: idx,
            x,
            y,
            width,
            height,
            maxHeight: height + Math.max(3, Math.min(10, height * 0.16)),
            fontSize: estFont,
            fixedFontSize: estFont,
            text: item.text,
            lineCount: approxLines,
            isRtl: itemIsRtl,
            textAlign: (isCentered ? 'center' : itemIsRtl ? 'right' : 'left') as
              | 'center'
              | 'left'
              | 'right',
            translatedText: item.translatedText || item.text,
          };
        });

        const convertedBlocks = normalizeOverlayBoundingBoxes(rawBlocks, cw, ch);
        const paperBaseline = samplePagePaperBackgroundRgb(paintedCtx);
        const bgSamples = convertedBlocks.map((b) =>
          sampleBlockBackgroundRgb(paintedCtx!, b.x, b.y, b.width, b.height, paperBaseline)
        );
        const overlays: CachedOverlayBlock[] = convertedBlocks.map((b, idx) => ({
          ...b,
          translatedText: b.translatedText || b.text,
          bgColor: bgSamples[idx].bg,
          isDarkBg: bgSamples[idx].isDarkBg,
        }));
        const sourceParagraphs = convertedBlocks.map((b) => b.text);
        const translatedParagraphs = overlays.map((ov) => ov.translatedText);

        setCachedPageOverlay(ovKey, {
          overlays,
          sourceParagraphs,
          translatedParagraphs,
        });
        setOverlayBlocks(overlays);
        setTranslatingOverlay(false);
        onPageTextExtractedRef.current?.(
          renderedEntry.pageNumber,
          sourceParagraphs,
          translatedParagraphs
        );
        triggerPrefetch(renderedEntry.pageNumber);
      } catch (overlayErr) {
        const isCancel =
          cancelled ||
          (overlayErr instanceof DOMException && overlayErr.name === 'AbortError') ||
          (overlayErr instanceof Error && overlayErr.name === 'RenderingCancelledException');
        if (!isCancel) {
          setTranslatingOverlay(false);
          const cleanOverlayErr = formatCleanApiError(overlayErr, 'ocr');
          setOverlayNotice(
            `${cleanOverlayErr} Crisp original scan preserved.`
          );
        }
      } finally {
        if (!cancelled) {
          primaryRenderSettledKeyRef.current = activeOverlayRenderKey;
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
    pdfBlobId,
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
    overlayInitNonce,
    ocrRefreshNonce,
    autoRetryCount,
    clearAutoRetryTimer,
  ]);

  const lockedPageWidthPx = pageDims
    ? Math.max(540, Math.round(pageDims.logicalWidth))
    : 760;

  const containerStyle: React.CSSProperties = pageDims
    ? bypassResponsiveReflow || !fitWidth
      ? {
          width: `${lockedPageWidthPx}px`,
          minWidth: `${lockedPageWidthPx}px`,
          maxWidth: 'none',
          aspectRatio: `${pageDims.width} / ${pageDims.height}`,
          containerType: 'inline-size',
        }
      : {
          width: '100%',
          maxWidth: zoomPercent > 135 ? `${Math.max(pageDims.logicalWidth, 960)}px` : '100%',
          aspectRatio: `${pageDims.width} / ${pageDims.height}`,
          containerType: 'inline-size',
        }
    : {
        width: '100%',
        maxWidth: '760px',
        aspectRatio: '3 / 4',
        minHeight: '420px',
        containerType: 'inline-size',
      };

  const fallbackState = resolveCanvasFallbackState({
    error,
    isAutoRetrying,
    hasPaintedBitmap,
    overlayNotice,
    ocrNotice,
    overlayCount: effectiveOverlays.length,
    showOverlay,
    rendering,
    translatingOverlay,
  });

  const noticeMaxWidthStyle: React.CSSProperties =
    containerStyle.maxWidth && containerStyle.maxWidth !== 'none'
      ? { maxWidth: containerStyle.maxWidth }
      : { maxWidth: `${lockedPageWidthPx}px` };

  return (
    <div className="relative w-full overflow-x-auto">
      <div
        data-fallback-state={fallbackState}
        data-strict-layout={bypassResponsiveReflow ? 'true' : 'false'}
        className="relative mx-auto min-h-[220px] sm:min-h-[340px] border border-[#D6CEBE] dark:border-[#3A342E] shadow-sm bg-[#FFFFFF] rounded overflow-hidden bb-pdf-curl-stage"
        style={containerStyle}
      >
        {/* Snapshot bitmap leaf used for physical 3D spine-anchored page-curl turns */}
        <div
          ref={curlLeafWrapRef}
          aria-hidden="true"
          className={
            activePageCurl
              ? activePageCurl.dir === 'next'
                ? 'pointer-events-none absolute inset-0 z-20 bg-[#FFFFFF] dark:bg-[#191613] shadow-[-12px_10px_28px_rgba(28,25,23,0.22)]'
                : 'pointer-events-none absolute inset-0 z-[1] bg-[#FFFFFF] dark:bg-[#191613]'
              : 'hidden'
          }
        >
          <canvas
            ref={curlCanvasRef}
            aria-hidden="true"
            data-layer="page-curl-leaf"
            className="block w-full h-auto"
          />
        </div>

        {/* Dynamic spine & fold highlight travelling across the turning sheet */}
        <div
          ref={curlCreaseRef}
          aria-hidden="true"
          data-layer="page-curl-crease"
          className={
            activePageCurl
              ? 'pointer-events-none absolute inset-y-0 left-0 w-[56%] z-[21]'
              : 'hidden'
          }
        />

        <div
          ref={activeLeafWrapRef}
          className={
            activePageCurl
              ? 'relative w-full h-full z-[2] bg-[#FFFFFF] dark:bg-[#191613]'
              : 'relative w-full h-full'
          }
        >
          <ErrorBoundary
            scope="PDF Page Canvas"
            compact
            resetKeys={[pdfBlobId, pageNumber, zoomPercent, retryNonce]}
            onReset={handleRetryPage}
            secondaryActionLabel={onSwitchToTextViewRef.current ? 'Switch to Text View' : undefined}
            onSecondaryAction={() => onSwitchToTextViewRef.current?.()}
          >
            <RawScanLayer canvasRef={canvasRef} />
          </ErrorBoundary>

          {(fallbackState === 'loading' || fallbackState === 'retrying') && (
            <div className="absolute inset-0 z-[5] flex flex-col items-center justify-center gap-2 bg-[#FBF9F5] text-[#57534E] px-4 text-center">
              <Loader2 className="w-5 h-5 animate-spin text-[#9A3412]" />
              <span className="text-xs font-medium text-[#1C1917]">
                {fallbackState === 'retrying'
                  ? `Retrying PDF Page ${pageNumber} (${Math.min(autoRetryCount + 1, MAX_CANVAS_AUTO_RETRIES)}/${MAX_CANVAS_AUTO_RETRIES})…`
                  : `Loading PDF Page ${pageNumber}…`}
              </span>
              <span className="text-[11px] text-[#78716C]">
                {fallbackState === 'retrying'
                  ? 'Automatically recovering canvas bitmap to prevent blank screen'
                  : 'Preparing crisp archival scan surface'}
              </span>
            </div>
          )}

          {fallbackState === 'render-error' && (
            <div
              role="alert"
              className="absolute inset-0 z-[15] flex flex-col items-center justify-center p-6 text-center space-y-3 bg-[#FBF9F5] dark:bg-[#191613]"
            >
              <p className="text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                Page {pageNumber} Preview Unavailable
              </p>
              <p className="text-xs text-[#9A3412] dark:text-[#FDBA74] max-w-md mx-auto break-words">
                {error}
              </p>
              <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] max-w-md mx-auto">
                Automatic retry completed — page container dimensions remain preserved. Retry rendering or switch cleanly to Text View.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleRetryPage}
                  className="h-[34px] px-3.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry Page
                </button>
                <button
                  type="button"
                  onClick={handleReloadDocument}
                  className="h-[34px] px-3.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reload PDF
                </button>
                {onSwitchToTextViewRef.current && (
                  <button
                    type="button"
                    onClick={() => onSwitchToTextViewRef.current?.()}
                    className="h-[34px] px-3.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#9A3412]" />
                    Switch to Text View
                  </button>
                )}
              </div>
            </div>
          )}

          {(rendering || translatingOverlay) && hasPaintedBitmap && fallbackState !== 'render-error' && (
            <div
              aria-live="polite"
              className="pointer-events-none absolute bottom-2 right-2 z-10 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#FBF9F5]/90 dark:bg-[#201D1A]/90 backdrop-blur-xs border border-[#D6CEBE]/80 dark:border-[#3A342E]/80 shadow-xs text-[10px] sm:text-[11px] text-[#57534E] dark:text-[#B8B0A4]"
            >
              <Loader2 className="w-2.5 h-2.5 sm:w-3 sm:h-3 animate-spin text-[#9A3412] shrink-0" />
              <span className="truncate max-w-[140px] sm:max-w-none">
                {translatingOverlay ? overlayStatusLabel : `Rendering ${pageNumber}…`}
              </span>
            </div>
          )}

          {/* Isolated, non-destructive overlay layer strictly matching canvas inset-0 bounds */}
          {Boolean(translateToLang) &&
            pageDims &&
            effectiveOverlays.length > 0 &&
            fallbackState !== 'render-error' && (
              <ErrorBoundary
                scope="Translation Overlay Layer"
                compact
                resetKeys={[
                  pdfBlobId,
                  pageNumber,
                  zoomPercent,
                  translateToLang,
                  translationMode,
                  retryNonce,
                ]}
                onAutoRecover={handleOverlayAutoRecover}
                onReset={handleRetryPage}
                secondaryActionLabel={onSwitchToTextViewRef.current ? 'Switch to Text View' : undefined}
                onSecondaryAction={() => onSwitchToTextViewRef.current?.()}
              >
                <DocumentOverlayLayer
                  overlayLayerRef={overlayLayerRef}
                  visible={showOverlay}
                  isActive={isActive}
                  isRtl={isRtl}
                  effectiveOverlays={effectiveOverlays}
                  segmentedModel={segmentedModel}
                  pageWidth={pageDims.width}
                  pageHeight={pageDims.height}
                  fontScaleMultiplier={fontScaleMultiplier}
                  translateToLang={translateToLang}
                  activeSegmentIndex={activeSegmentIndex}
                  activeWordTokenIndex={activeWordTokenIndex}
                  isPlaying={isPlaying}
                  onClickSegment={(segIdx) => {
                    onSegmentClickRef.current?.(segmentedModel.flatSentences, segIdx);
                  }}
                  onWordLookup={onWordLookupRef.current}
                />
              </ErrorBoundary>
            )}
        </div>
      </div>

      {/* Dimension-safe status & fallback banners placed cleanly outside the aspect-ratio canvas stage */}
      {fallbackState !== 'render-error' && overlayNotice && (
        <div
          style={noticeMaxWidthStyle}
          className="mx-auto mt-2 px-3 py-2 rounded border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF5EA] dark:bg-[#26211B] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#D6CFC4]"
        >
          <span>{overlayNotice}</span>
          <button
            type="button"
            onClick={handleRetryPage}
            className="h-[26px] px-2.5 rounded bg-[#9A3412] text-[#FBF9F5] font-medium cursor-pointer whitespace-nowrap"
          >
            Retry Overlay
          </button>
        </div>
      )}

      {fallbackState === 'overlay-fallback' && ocrNotice && (
        <div
          style={noticeMaxWidthStyle}
          className="mx-auto mt-2 px-3 py-2 rounded border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF5EA] dark:bg-[#26211B] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#D6CFC4]"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <ScanText className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
            <span>{ocrNotice}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                forceRescanRef.current = true;
                setRetryNonce((n) => n + 1);
              }}
              className="h-[26px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              Retry OCR
            </button>
            {onSwitchToTextViewRef.current && (
              <button
                type="button"
                onClick={() => onSwitchToTextViewRef.current?.()}
                className="h-[26px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] font-medium cursor-pointer whitespace-nowrap"
              >
                Text View
              </button>
            )}
          </div>
        </div>
      )}

      {!rendering && isBlankScanPage && (!showOverlay || effectiveOverlays.length === 0) && (
        <div
          style={noticeMaxWidthStyle}
          className="mx-auto mt-2 px-3 py-1.5 rounded border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5]/95 dark:bg-[#1E1B18] text-[11px] text-[#57534E] dark:text-[#B8B0A4] text-center"
        >
          Archival blank flyleaf / endpaper scan (Page {pageNumber}) — advance page slider or click Next to view printed pages.
        </div>
      )}
    </div>
  );
};
