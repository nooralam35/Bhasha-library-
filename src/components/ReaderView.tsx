import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crosshair,
  Eye,
  Feather,
  FileText,
  Headphones,
  Languages,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  ScanText,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  Wand2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  findWorldLanguage,
  isRtlLanguageOrText,
  resolveEffectiveOcrLang as resolveWorldOcrLang,
} from '../data/languages';
import { detectTextLanguage } from '../services/parsers';
import { tokenizeSentenceWords, unlockAudioPlayback } from '../services/audiobookEngine';
import { useAppCustomization } from '../services/customizationStore';
import { formatCleanApiError } from '../utils/errorFormatter';
import {
  computeReaderFontSizePx,
  DEFAULT_READER_FONT_SCALE_PERCENT,
  getViewModeScrollPosition,
  loadBookViewerState,
  loadSessionPrefs,
  MAX_READER_FONT_SCALE_PERCENT,
  MIN_READER_FONT_SCALE_PERCENT,
  READER_FONT_SCALE_STEP,
  resolveReaderViewModeKey,
  saveBookViewerState,
  saveSessionPrefs,
  saveViewModeScrollPosition,
  textScaleFromFontScalePercent,
  type ReaderViewModeKey,
} from '../services/sessionStateStore';
import { extractPageLayoutBlocks, hasReadablePdfParagraphs } from '../services/pdfLayoutEngine';
import {
  getCachedPageOverlay,
  getSharedPdfDocument,
  makeOverlayCacheKey,
  prefetchTextLayerOverlay,
  renderAndCachePdfPage,
  scheduleAdjacentPdfPrefetch,
  updateCachedPageOverlayParagraphs,
} from '../services/pdfPageCache';
import {
  buildSegmentedParagraphModel,
  segmentSentences,
  translateParagraphsAligned,
} from '../services/translator';
import {
  getSinglePageViewportPages,
  normalizeLocalizedDigits,
  reconcilePageCountMonotonic,
  resolvePageJumpTarget,
} from '../services/documentMetadata';
import { ErrorBoundary } from './ErrorBoundary';
import {
  PdfPageCanvas,
  recognizeAndCacheScannedPageOverlay,
} from './PdfPageCanvas';
import {
  createContrastEnhancedOcrCanvas,
  hasReadableOcrParagraphs,
  isReadableOcrText,
} from '../services/scannedOcr';
const TextConverterView = React.lazy(() =>
  import('./TextConverterView').then((m) => ({ default: m.TextConverterView }))
);
import { useAsyncActionLock } from '../utils/actionLock';
import type {
  BookRecord,
  BookmarkRecord,
  ReaderSubTab,
  StudioTone,
  StudioVoiceCategory,
  TranslationMode,
  VoicePersona,
} from '../types';

export function buildChapterSentenceModel(paragraphs: string[], lang: string) {
  return buildSegmentedParagraphModel(paragraphs, lang);
}

function hasSpeakableSegments(list: string[]): boolean {
  return list.some((s) => /[\p{L}\p{N}]/u.test(s || ''));
}

export function resolveEffectiveOcrLang(
  scriptFilter: string,
  bookLanguage: string | undefined,
  _mode: TranslationMode,
  targetOcrLang: string | undefined
): string {
  return resolveWorldOcrLang(scriptFilter, bookLanguage, targetOcrLang);
}

function restartDirectionalCssAnimation(
  el: HTMLElement | null,
  nextClass: string,
  prevClass: string,
  direction: 'next' | 'prev'
) {
  if (!el) return;
  el.classList.remove(nextClass, prevClass);
  void el.offsetWidth;
  el.classList.add(direction === 'next' ? nextClass : prevClass);
}

function restartSingleCssAnimation(el: HTMLElement | null, animClass: string) {
  if (!el) return;
  el.classList.remove(animClass);
  void el.offsetWidth;
  el.classList.add(animClass);
}

export interface ReaderViewProps {
  book: BookRecord | null;
  isActive?: boolean;
  isLoadingLibrary?: boolean;
  chapterIndex: number;
  targetLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput?: boolean;
  darkMode: boolean;
  isDualPane: boolean;
  subTab: ReaderSubTab;
  activeSentenceIndex: number;
  activeWordTokenIndex: number;
  isPlaying: boolean;
  isTranslatedAudio: boolean;
  translatedCache: Record<string, string[]>;
  fullBookProgress: { current: number; total: number } | null;
  pdfPage?: number;
  onChangePdfPage?: (page: number) => void;
  lastReadingSubTab?: 'original' | 'translated';
  pendingAutoListenTranslated?: boolean;
  onConsumePendingAutoListenTranslated?: () => void;
  voicePersona?: VoicePersona;
  studioCategory?: StudioVoiceCategory;
  studioTone?: StudioTone;
  autoTone?: boolean;
  voiceRate?: number;
  voicePitch?: number;
  voiceVolume?: number;
  onChangeTargetLang: (code: string) => void;
  onChangeMode: (mode: TranslationMode) => void;
  onToggleKeepTechTerms: () => void;
  onToggleSimpleOutput?: () => void;
  onToggleDualPane: () => void;
  onToggleDarkMode: () => void;
  onChangeSubTab: (tab: ReaderSubTab) => void;
  onOpenDrawer: () => void;
  bookmarks?: BookmarkRecord[];
  onSaveBookToDb: () => void;
  onBookmarkPageOrSentence: (pageNumber: number, sentenceIdx: number, excerpt: string) => void;
  onTranslateFullBook: () => void;
  onCacheChapterTranslation: (cacheKey: string, paragraphs: string[]) => void;
  onSelectChapter: (chapterIndex: number, preserveAudio?: boolean, keepCurrentPage?: boolean) => void;
  onClickOriginalSentence: (sentenceIndex: number, customSentences?: string[]) => void;
  onListenChapter: (chapterIndex: number) => void;
  onListenTranslated: (sentences: string[], startIndex?: number) => void;
  onSyncTranslatedView?: (sentences: string[], isTranslatedTab: boolean, force?: boolean) => void;
  onSyncOriginalView?: (
    sentences: string[],
    bookId: string,
    pageNumber: number,
    force?: boolean
  ) => void;
  onRegisterContinueHandler?: (fn: (() => Promise<boolean> | boolean | void) | null) => void;
  onRegisterCancelContinuation?: (fn: (() => void) | null) => void;
  onWordLookup: (
    word: string,
    contextSentence: string,
    x: number,
    y: number,
    srcLangOverride?: string
  ) => void;
  onApplyOcrText: (pageNumber: number, text: string, options?: { silent?: boolean }) => void;
  onSyncBookTotalPages?: (bookId: string, totalPages: number) => void;
  onSaveConvertedAsBook: (
    title: string,
    sourceText: string,
    translatedText: string,
    sourceLang: string,
    targetLang: string
  ) => void;
  onGoToLibrary: () => void;
  onOpenStoreWithBook?: (query: string) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  isActive = true,
  isLoadingLibrary = false,
  chapterIndex,
  targetLang,
  translationMode,
  keepTechTerms,
  simpleOutput = false,
  darkMode,
  isDualPane,
  subTab,
  activeSentenceIndex,
  activeWordTokenIndex,
  isPlaying,
  isTranslatedAudio,
  translatedCache,
  fullBookProgress,
  pdfPage: controlledPdfPage,
  onChangePdfPage,
  lastReadingSubTab = 'original',
  pendingAutoListenTranslated = false,
  onConsumePendingAutoListenTranslated,
  voicePersona,
  studioCategory,
  studioTone,
  autoTone = true,
  voiceRate = 0.9,
  voicePitch,
  voiceVolume,
  onChangeTargetLang,
  onChangeMode,
  onToggleKeepTechTerms,
  onToggleSimpleOutput,
  onToggleDualPane,
  onToggleDarkMode,
  onChangeSubTab,
  onOpenDrawer,
  bookmarks = [],
  onSaveBookToDb,
  onBookmarkPageOrSentence,
  onTranslateFullBook,
  onCacheChapterTranslation,
  onSelectChapter,
  onClickOriginalSentence,
  onListenChapter,
  onListenTranslated,
  onSyncTranslatedView,
  onSyncOriginalView,
  onRegisterContinueHandler,
  onRegisterCancelContinuation,
  onWordLookup,
  onApplyOcrText,
  onSyncBookTotalPages,
  onSaveConvertedAsBook,
  onGoToLibrary,
  onOpenStoreWithBook,
  onNotify,
}) => {
  const chapter = book?.chapters[chapterIndex] || null;
  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);
  const { activeLanguages } = useAppCustomization();

  const initialReaderPrefs = useMemo(() => loadSessionPrefs(), []);
  const [zoomPercent, setZoomPercent] = useState<number>(initialReaderPrefs.zoomPercent);
  const [pdfFitWidth, setPdfFitWidth] = useState<boolean>(initialReaderPrefs.pdfFitWidth);
  const [fontScalePercent, setFontScalePercent] = useState<number>(
    initialReaderPrefs.fontScalePercent ?? DEFAULT_READER_FONT_SCALE_PERCENT
  );
  const textScale = useMemo(() => textScaleFromFontScalePercent(fontScalePercent), [fontScalePercent]);
  const [scriptFilter] = useState<string>('auto');
  const [localPdfPage, setLocalPdfPage] = useState<number>(
    typeof controlledPdfPage === 'number' ? controlledPdfPage : initialReaderPrefs.pdfPage
  );
  const pdfPage = typeof controlledPdfPage === 'number' ? controlledPdfPage : localPdfPage;
  const setPdfPage = useCallback(
    (nextPage: number) => {
      setLocalPdfPage(nextPage);
      onChangePdfPage?.(nextPage);
    },
    [onChangePdfPage]
  );
  const [pdfTotalPages, setPdfTotalPages] = useState<number>(book?.totalPages || 1);
  const effectivePdfTotalPages = Math.max(1, pdfTotalPages, book?.totalPages || 1);
  const [pageInput, setPageInput] = useState<string>(
    String(book?.rawPdfBlob ? pdfPage : chapterIndex + 1)
  );
  const pageInputRef = useRef<HTMLInputElement | null>(null);
  const isEditingPageRef = useRef<boolean>(false);
  const justFocusedPageInputRef = useRef<boolean>(false);
  const pageJumpTimerRef = useRef<number | null>(null);
  const [savedFlag, setSavedFlag] = useState<boolean>(false);
  const [preservePdfLayout, setPreservePdfLayout] = useState<boolean>(initialReaderPrefs.preservePdfLayout);
  const [showTranslationOverlay, setShowTranslationOverlay] = useState<boolean>(initialReaderPrefs.showTranslationOverlay);
  const [dynamicPageParas, setDynamicPageParas] = useState<string[]>([]);
  const [editingOriginal, setEditingOriginal] = useState<boolean>(false);
  const [originalDraft, setOriginalDraft] = useState<string>('');
  const [editingTranslated, setEditingTranslated] = useState<boolean>(false);
  const [translatedDraft, setTranslatedDraft] = useState<string>('');
  const originalPreEditRef = useRef<string | null>(null);
  const translatedPreEditRef = useRef<string[] | null>(null);
  const originalLiveTimerRef = useRef<number | null>(null);
  const translatedLiveTimerRef = useRef<number | null>(null);
  const [transRetryTick, setTransRetryTick] = useState<number>(0);
  const [canvasRetryNonce, setCanvasRetryNonce] = useState<number>(0);

  const fontScaleMultiplier = fontScalePercent / 100;
  const readerFontPx = useCallback(
    (basePx: number) => computeReaderFontSizePx(basePx, zoomPercent, fontScalePercent),
    [zoomPercent, fontScalePercent]
  );

  // Reading telemetry (WPM & time left)
  const [wpm, setWpm] = useState<number>(240);
  const [sessionWords, setSessionWords] = useState<number>(0);
  const sessionStartRef = useRef<number>(Date.now());

  // OCR state
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const appliedOcrPagesRef = useRef<Set<string>>(new Set());
  const [ocrRunning, setOcrRunning] = useState<boolean>(false);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [ocrRefreshNonce, setOcrRefreshNonce] = useState<number>(0);
  const [probedNoEmbeddedText, setProbedNoEmbeddedText] = useState<boolean>(false);

  const [preparingTargetAudio, setPreparingTargetAudio] = useState<boolean>(false);
  const [autoAdvancingPage, setAutoAdvancingPage] = useState<number | null>(null);
  const [toolsExpanded, setToolsExpanded] = useState<boolean>(false);
  const [fontControlOpen, setFontControlOpen] = useState<boolean>(false);
  const { runLocked, isPending } = useAsyncActionLock();

  const hasPdfBlob = Boolean(book?.rawPdfBlob && book.rawPdfBlob.size >= 64);
  const isPdfGeometryLocked = hasPdfBlob;
  const effectivePreservePdfLayout = isPdfGeometryLocked ? true : preservePdfLayout;
  const effectivePdfFitWidth = isPdfGeometryLocked ? false : pdfFitWidth;
  const activeViewModeKey: ReaderViewModeKey = resolveReaderViewModeKey(
    subTab,
    isDualPane,
    hasPdfBlob,
    effectivePreservePdfLayout
  );
  const prevViewModeRef = useRef<{ bookId?: string; modeKey: ReaderViewModeKey }>({
    bookId: book?.id,
    modeKey: activeViewModeKey,
  });

  useEffect(() => {
    saveSessionPrefs({
      zoomPercent,
      pdfFitWidth: effectivePdfFitWidth,
      textScale,
      fontScalePercent,
      scriptFilter,
      preservePdfLayout: effectivePreservePdfLayout,
      showTranslationOverlay,
      showLeftOriginalText: false,
      showTranslatedText: false,
    });
    if (book?.id) {
      saveBookViewerState(book.id, {
        pdfPage,
        chapterIndex,
        sentenceIndex: activeSentenceIndex,
        subTab,
        isDualPane,
        preservePdfLayout: effectivePreservePdfLayout,
        showTranslationOverlay,
        zoomPercent,
        pdfFitWidth: effectivePdfFitWidth,
        fontScalePercent,
      });
    }
  }, [
    book?.id,
    pdfPage,
    chapterIndex,
    activeSentenceIndex,
    subTab,
    isDualPane,
    zoomPercent,
    pdfFitWidth,
    textScale,
    fontScalePercent,
    scriptFilter,
    effectivePreservePdfLayout,
    showTranslationOverlay,
  ]);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const fontControlRef = useRef<HTMLDivElement | null>(null);
  const autoAdvanceAbortRef = useRef<AbortController | null>(null);
  const autoAdvanceActiveRef = useRef<boolean>(false);

  // Page-turn curl & chapter transition refs (compositor-only CSS animations)
  const tabStageRef = useRef<HTMLDivElement | null>(null);
  const origPdfStageRef = useRef<HTMLDivElement | null>(null);
  const transPdfStageRef = useRef<HTMLDivElement | null>(null);
  const origPaperRef = useRef<HTMLDivElement | null>(null);
  const transPaperRef = useRef<HTMLDivElement | null>(null);
  const origCurlOverlayRef = useRef<HTMLDivElement | null>(null);
  const transCurlOverlayRef = useRef<HTMLDivElement | null>(null);
  const touchSwipeStartRef = useRef<{ x: number; y: number; blocked: boolean } | null>(null);
  const prevNavStateRef = useRef<{
    bookId: string | undefined;
    chapterIndex: number;
    pdfPage: number;
    subTab: ReaderSubTab;
  }>({
    bookId: book?.id,
    chapterIndex,
    pdfPage,
    subTab,
  });

  const cancelContinuation = useCallback(() => {
    autoAdvanceAbortRef.current?.abort();
    autoAdvanceAbortRef.current = null;
    autoAdvanceActiveRef.current = false;
    setAutoAdvancingPage(null);
  }, []);

  useEffect(() => {
    if (!toolsExpanded && !fontControlOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (fontControlOpen && fontControlRef.current && !fontControlRef.current.contains(target)) {
        setFontControlOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToolsExpanded(false);
        setFontControlOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [toolsExpanded, fontControlOpen]);

  // Restore book-specific zoom / fit-width / layout preferences when opening another book
  useEffect(() => {
    if (!book?.id) return;
    const savedBookView = loadBookViewerState(book.id);
    if (savedBookView) {
      setZoomPercent(savedBookView.zoomPercent);
      setPdfFitWidth(hasPdfBlob ? false : savedBookView.pdfFitWidth);
      setFontScalePercent(savedBookView.fontScalePercent);
      setPreservePdfLayout(hasPdfBlob ? true : savedBookView.preservePdfLayout);
      setShowTranslationOverlay(savedBookView.showTranslationOverlay);
    }
  }, [book?.id, hasPdfBlob]);

  // Continuously save scroll position per view mode & restore seamlessly on mode switches
  useEffect(() => {
    if (!book?.id) return;
    const mainEl = document.querySelector('main');
    if (!mainEl) return;

    const prev = prevViewModeRef.current;
    if (prev.bookId === book.id && prev.modeKey !== activeViewModeKey) {
      const targetTop = getViewModeScrollPosition(book.id, activeViewModeKey);
      window.requestAnimationFrame(() => {
        mainEl.scrollTo({ top: targetTop, behavior: 'auto' });
      });
    }
    prevViewModeRef.current = { bookId: book.id, modeKey: activeViewModeKey };

    let throttleTimer: number | null = null;
    const onScroll = () => {
      if (throttleTimer !== null) return;
      throttleTimer = window.setTimeout(() => {
        throttleTimer = null;
        saveViewModeScrollPosition(book.id, activeViewModeKey, mainEl.scrollTop);
      }, 150);
    };
    mainEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      mainEl.removeEventListener('scroll', onScroll);
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
      }
      saveViewModeScrollPosition(book.id, activeViewModeKey, mainEl.scrollTop);
    };
  }, [book?.id, activeViewModeKey]);

  // Preserve user display & translation settings across book switches and sessions; only clear transient buffers
  useEffect(() => {
    cancelContinuation();
    setDynamicPageParas([]);
    setTranslatedParas([]);
    setTransError(null);
    setEditingOriginal(false);
    setEditingTranslated(false);
  }, [book?.id, cancelContinuation]);

  useEffect(() => {
    if (originalLiveTimerRef.current !== null) {
      window.clearTimeout(originalLiveTimerRef.current);
      originalLiveTimerRef.current = null;
    }
    if (translatedLiveTimerRef.current !== null) {
      window.clearTimeout(translatedLiveTimerRef.current);
      translatedLiveTimerRef.current = null;
    }
    setEditingOriginal(false);
    setEditingTranslated(false);
  }, [chapterIndex, pdfPage]);

  useEffect(() => {
    return () => {
      if (originalLiveTimerRef.current !== null) {
        window.clearTimeout(originalLiveTimerRef.current);
      }
      if (translatedLiveTimerRef.current !== null) {
        window.clearTimeout(translatedLiveTimerRef.current);
      }
    };
  }, []);

  const isPageSyncedDual = Boolean(
    book?.rawPdfBlob && (subTab === 'translated' || isDualPane)
  );

  // Check whether current PDF page has embedded text (and populate on-demand if needed)
  useEffect(() => {
    let cancelled = false;
    setDynamicPageParas([]);
    setProbedNoEmbeddedText(false);
    if (!book?.rawPdfBlob || book.rawPdfBlob.size < 64) return;

    const precomputed = (book.pageParagraphs?.[pdfPage - 1] || []).filter(
      (p) => p.trim().length > 0
    );
    if (precomputed.length > 0 && hasReadablePdfParagraphs(precomputed)) return;

    (async () => {
      try {
        const pdfDoc = await getSharedPdfDocument(book.rawPdfBlob!);
        if (cancelled) return;
        const clamped = Math.max(1, Math.min(pdfPage, pdfDoc.numPages));
        const page = await pdfDoc.getPage(clamped);
        const layoutBlocks = await extractPageLayoutBlocks(page, page.getViewport({ scale: 1 }));
        if (cancelled) return;
        const paras = layoutBlocks
          .map((b) => b.text.trim())
          .filter((p) => p.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(p));
        if (!cancelled) {
          if (paras.length > 0 && hasReadablePdfParagraphs(paras)) {
            setDynamicPageParas(paras);
            setProbedNoEmbeddedText(false);
          } else {
            setProbedNoEmbeddedText(true);
          }
        }
      } catch {
        if (!cancelled) setProbedNoEmbeddedText(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book?.id, book?.rawPdfBlob, book?.pageParagraphs, pdfPage]);

  const activeSourceParagraphs = useMemo(() => {
    if (!book || !chapter) return [];
    if (book.rawPdfBlob) {
      const precomputed = (book.pageParagraphs?.[pdfPage - 1] || []).filter(
        (p) => p.trim().length > 0
      );
      if (precomputed.length > 0 && hasReadablePdfParagraphs(precomputed)) return precomputed;
      if (dynamicPageParas.length > 0 && hasReadablePdfParagraphs(dynamicPageParas)) {
        return dynamicPageParas;
      }
      return [];
    }
    return chapter.paragraphs;
  }, [book, chapter, pdfPage, dynamicPageParas]);

  const pageHasNoEmbeddedText = Boolean(
    book?.rawPdfBlob && activeSourceParagraphs.length === 0 && probedNoEmbeddedText
  );

  // Translation state strictly scoped to the active cacheKey (never leaks prior page overlays)
  const cacheKey = book
    ? `${book.id}::${isPageSyncedDual ? `page-${pdfPage}` : chapterIndex}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`
    : '';
  const cacheKeyRef = useRef(cacheKey);
  cacheKeyRef.current = cacheKey;
  const [translatedParasState, setTranslatedParasState] = useState<{
    key: string;
    paras: string[];
  }>(() => ({
    key: cacheKey,
    paras: cacheKey ? translatedCache[cacheKey] || [] : [],
  }));
  const translatedParas = useMemo(
    () =>
      translatedParasState.key === cacheKey
        ? translatedParasState.paras
        : cacheKey && translatedCache[cacheKey]?.length
          ? translatedCache[cacheKey]
          : [],
    [translatedParasState, cacheKey, translatedCache]
  );
  const setTranslatedParas = useCallback(
    (nextParas: string[], explicitKey?: string) => {
      const targetKey = explicitKey ?? cacheKeyRef.current;
      setTranslatedParasState({ key: targetKey, paras: nextParas });
    },
    []
  );
  const [translating, setTranslating] = useState<boolean>(false);
  const [transPct, setTransPct] = useState<number>(0);
  const [transError, setTransError] = useState<string | null>(null);
  const transAbortRef = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    if (!cacheKey) {
      setTranslatedParasState((prev) =>
        prev.key === '' && prev.paras.length === 0 ? prev : { key: '', paras: [] }
      );
      return;
    }
    const cached = translatedCache[cacheKey];
    if (cached && cached.length > 0 && translatedParasState.key !== cacheKey) {
      setTranslatedParasState({ key: cacheKey, paras: cached });
      setTransError(null);
    } else if (!cached?.length && translatedParasState.key !== cacheKey) {
      setTranslatedParasState({ key: cacheKey, paras: [] });
      setTransError(null);
    }
  }, [cacheKey, translatedCache, translatedParasState.key]);

  const activeSentRef = useRef<HTMLSpanElement | null>(null);
  const activeTransSentRef = useRef<HTMLSpanElement | null>(null);

  const cancelPageJumpTimer = useCallback(() => {
    if (pageJumpTimerRef.current !== null) {
      window.clearTimeout(pageJumpTimerRef.current);
      pageJumpTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setPdfTotalPages(book?.totalPages || 1);
    cancelPageJumpTimer();
    isEditingPageRef.current = false;
  }, [book?.id, book?.totalPages, cancelPageJumpTimer]);

  useEffect(() => () => cancelPageJumpTimer(), [cancelPageJumpTimer]);

  const activePageInputDisplay = book?.rawPdfBlob ? pdfPage : chapterIndex + 1;
  useEffect(() => {
    if (!isEditingPageRef.current) {
      setPageInput(String(activePageInputDisplay));
    }
  }, [activePageInputDisplay]);

  const navigateToPdfPage = useCallback(
    (nextPage: number, preserveAudio = false) => {
      const targetNum = Math.round(nextPage);
      const clamped = Math.max(1, Math.min(effectivePdfTotalPages, targetNum));
      if (!preserveAudio) {
        cancelContinuation();
      }
      setPdfPage(clamped);
      if (!isEditingPageRef.current) {
        setPageInput(String(clamped));
      }
      if (book) {
        if (!preserveAudio && book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
          scheduleAdjacentPdfPrefetch({
            pdfBlob: book.rawPdfBlob,
            anchorPage: clamped,
            zoomPercent,
            stepSize: 1,
            includeAnchor: true,
          });
        }
        const matchedIdx = book.chapters.findIndex(
          (c) =>
            typeof c.startPage === 'number' &&
            clamped >= c.startPage &&
            (typeof c.endPage !== 'number' || clamped <= c.endPage)
        );
        if (matchedIdx !== -1 && matchedIdx !== chapterIndex) {
          onSelectChapter(matchedIdx, preserveAudio, true);
        }
      }
    },
    [
      effectivePdfTotalPages,
      cancelContinuation,
      setPdfPage,
      book,
      zoomPercent,
      chapterIndex,
      onSelectChapter,
    ]
  );

  const commitPageJump = useCallback(
    (
      rawValue: string,
      options: { blur?: boolean; restoreIfEmpty?: boolean; allowZeroClamp?: boolean } = {}
    ) => {
      cancelPageJumpTimer();
      if (!book) return;
      const chaptersLen = book.chapters.length;
      const maxPages = book.rawPdfBlob
        ? effectivePdfTotalPages
        : Math.max(1, chaptersLen, book.totalPages || chaptersLen || 1);
      const resolved = resolvePageJumpTarget(rawValue, maxPages, book.chapters, {
        allowZeroClamp: options.allowZeroClamp !== false,
      });

      if (!resolved) {
        if (options.restoreIfEmpty) {
          const fallback = book.rawPdfBlob ? pdfPage : chapterIndex + 1;
          setPageInput(String(fallback));
        }
        if (options.blur) {
          isEditingPageRef.current = false;
          pageInputRef.current?.blur();
        }
        return;
      }

      if (book.rawPdfBlob) {
        if (resolved.targetPage !== pdfPage) {
          navigateToPdfPage(resolved.targetPage);
          document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
        }
        if (options.blur || options.restoreIfEmpty) {
          setPageInput(String(resolved.targetPage));
        }
      } else {
        const safeLastChapter = Math.max(0, chaptersLen - 1);
        const nextChap = Math.max(0, Math.min(safeLastChapter, resolved.chapterIndex));
        if (nextChap !== chapterIndex) {
          onSelectChapter(nextChap);
          document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
        }
        if (options.blur || options.restoreIfEmpty) {
          setPageInput(String(nextChap + 1));
        }
      }

      if (options.blur) {
        isEditingPageRef.current = false;
        pageInputRef.current?.blur();
      }
    },
    [
      book,
      cancelPageJumpTimer,
      effectivePdfTotalPages,
      pdfPage,
      chapterIndex,
      navigateToPdfPage,
      onSelectChapter,
    ]
  );

  // Update WPM estimate cleanly as sentences/chapters advance
  useEffect(() => {
    if (!chapter) return;
    const elapsedMins = Math.max(0.25, (Date.now() - sessionStartRef.current) / 60000);
    const wordsRead = Math.max(40, sessionWords + Math.round((activeSentenceIndex + 1) * 14));
    const computed = Math.min(680, Math.max(120, Math.round(wordsRead / elapsedMins)));
    setWpm(computed);
  }, [activeSentenceIndex, chapter, sessionWords]);

  // Run translation when '{Target Language} Reader' or 'Dual Pane' is active
  useEffect(() => {
    transAbortRef.current?.abort();
    if (!book || !chapter) return;
    if (subTab !== 'translated' && !isDualPane) return;

    const requestKey = cacheKey;
    const cached = translatedCache[requestKey];
    if (cached && cached.length > 0) {
      setTranslatedParas(cached, requestKey);
      setTranslating(false);
      setTransPct(100);
      setTransError(null);
      return;
    }

    // When visual PDF layout mode is active, PdfPageCanvas drives extraction/OCR + translation and reports back via onPageTextExtracted
    if (book.rawPdfBlob && effectivePreservePdfLayout) {
      return;
    }

    if (activeSourceParagraphs.length === 0) {
      if (book.rawPdfBlob && book.rawPdfBlob.size >= 64 && probedNoEmbeddedText) {
        const controller = new AbortController();
        transAbortRef.current = controller;
        setTranslating(true);
        setTransPct(15);
        setTransError(null);
        const effOcrLang = resolveEffectiveOcrLang(
          scriptFilter,
          book.language,
          translationMode,
          targetMeta.ocrLang
        );
        recognizeAndCacheScannedPageOverlay({
          pdfBlob: book.rawPdfBlob,
          pageNumber: pdfPage,
          zoomPercent,
          sourceLang: book.language || 'auto',
          ocrLang: effOcrLang,
          translateToLang: targetLang,
          translationMode,
          keepTechTerms,
          simpleOutput: Boolean(simpleOutput),
          signal: controller.signal,
        })
          .then((ov) => {
            if (controller.signal.aborted) return;
            if (ov && ov.translatedParagraphs.length > 0) {
              if (ov.sourceParagraphs.length > 0) {
                setDynamicPageParas(ov.sourceParagraphs);
                setProbedNoEmbeddedText(false);
                onApplyOcrText(pdfPage, ov.sourceParagraphs.join('\n\n'));
              }
              onCacheChapterTranslation(requestKey, ov.translatedParagraphs);
              setTranslatedParas(ov.translatedParagraphs, requestKey);
              setTransPct(100);
            } else {
              setTranslatedParas([], requestKey);
              setTransPct(100);
            }
            setTranslating(false);
          })
          .catch((err) => {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            setTranslating(false);
            setTransError(err instanceof Error ? err.message : 'Scanned page conversion failed.');
          });
        return () => controller.abort();
      }
      setTranslatedParas([], requestKey);
      setTranslating(false);
      setTransPct(100);
      return;
    }

    const controller = new AbortController();
    transAbortRef.current = controller;
    setTranslatedParas(new Array(activeSourceParagraphs.length).fill(''), requestKey);
    setTranslating(true);
    setTransPct(0);
    setTransError(null);

    translateParagraphsAligned(
      activeSourceParagraphs,
      book.language || 'auto',
      targetLang,
      (partial, pct) => {
        if (controller.signal.aborted) return;
        setTranslatedParas(partial, requestKey);
        setTransPct(pct);
      },
      controller.signal,
      { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
    )
      .then((finalParas) => {
        if (controller.signal.aborted) return;
        onCacheChapterTranslation(requestKey, finalParas);
        setTranslatedParas(finalParas, requestKey);
        setTranslating(false);
        setTransPct(100);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setTranslating(false);
        setTransError(err instanceof Error ? err.message : 'Translation failed.');
      });

    return () => controller.abort();
  }, [
    book,
    chapter,
    activeSourceParagraphs,
    probedNoEmbeddedText,
    pdfPage,
    zoomPercent,
    scriptFilter,
    targetMeta.ocrLang,
    cacheKey,
    subTab,
    isDualPane,
    effectivePreservePdfLayout,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    onCacheChapterTranslation,
    onApplyOcrText,
    transRetryTick,
  ]);

  const originalModel = useMemo(() => {
    if (!chapter || !book) return { flatSentences: [], paragraphSentences: [] };
    const effectiveSourceLang =
      !book.language || book.language === 'auto'
        ? detectTextLanguage(activeSourceParagraphs.slice(0, 3).join(' '))
        : book.language;
    return buildChapterSentenceModel(activeSourceParagraphs, effectiveSourceLang);
  }, [chapter, book, activeSourceParagraphs]);

  const translatedModel = useMemo(() => {
    const built = buildSegmentedParagraphModel(translatedParas, targetLang);
    return { flatSentences: built.flatSentences, byParagraph: built.paragraphSentences };
  }, [translatedParas, targetLang]);

  useEffect(() => {
    if (!onSyncTranslatedView || autoAdvanceActiveRef.current) return;
    if (subTab === 'translated' || (isDualPane && isTranslatedAudio)) {
      const hasTranslated = translatedModel.flatSentences.some((s) => s.trim().length > 0);
      if (hasTranslated) {
        onSyncTranslatedView(translatedModel.flatSentences, true);
      }
    } else if (subTab === 'original' && !isDualPane) {
      onSyncTranslatedView([], false);
    }
  }, [subTab, isDualPane, isTranslatedAudio, translatedModel.flatSentences, onSyncTranslatedView]);

  // Keep Original PDF page text tightly synced with the dock audio queue when not playing translated audio
  useEffect(() => {
    if (!onSyncOriginalView || autoAdvanceActiveRef.current || !book?.rawPdfBlob) return;
    if ((subTab === 'translated' && !isDualPane) || isTranslatedAudio) return;
    if (!hasSpeakableSegments(originalModel.flatSentences)) return;
    onSyncOriginalView(originalModel.flatSentences, book.id, pdfPage);
  }, [
    book?.id,
    book?.rawPdfBlob,
    pdfPage,
    subTab,
    isDualPane,
    isTranslatedAudio,
    originalModel.flatSentences,
    onSyncOriginalView,
  ]);

  useEffect(() => {
    if (!pendingAutoListenTranslated || subTab !== 'translated' || translating) return;
    const hasTranslated = translatedModel.flatSentences.some((s) => s.trim().length > 0);
    if (!hasTranslated) return;
    onConsumePendingAutoListenTranslated?.();
    onListenTranslated(translatedModel.flatSentences, activeSentenceIndex);
  }, [
    pendingAutoListenTranslated,
    subTab,
    translating,
    translatedModel.flatSentences,
    activeSentenceIndex,
    onConsumePendingAutoListenTranslated,
    onListenTranslated,
  ]);

  // Background pre-warm next page/chapter text & translation during continuous playback (works even with screen off)
  useEffect(() => {
    if (!isPlaying || !book || !chapter) return;
    const controller = new AbortController();

    (async () => {
      try {
        if (!isTranslatedAudio) {
          if (book.rawPdfBlob && pdfPage + 1 <= pdfTotalPages) {
            const nextPage = pdfPage + 1;
            scheduleAdjacentPdfPrefetch({
              pdfBlob: book.rawPdfBlob,
              anchorPage: pdfPage,
              zoomPercent,
              stepSize: 1,
            });
            const precomputed = (book.pageParagraphs?.[nextPage - 1] || []).filter(
              (p) => p.trim().length > 0
            );
            if (precomputed.length === 0) {
              const pdfDoc = await getSharedPdfDocument(book.rawPdfBlob);
              if (controller.signal.aborted) return;
              const page = await pdfDoc.getPage(nextPage);
              await extractPageLayoutBlocks(page, page.getViewport({ scale: 1 }));
            }
          }
          return;
        }

        if (book.rawPdfBlob) {
          const nextPage = pdfPage + 1;
          if (nextPage > pdfTotalPages) return;
          const nextKey = `${book.id}::page-${nextPage}::${targetLang}::${translationMode}::${
            keepTechTerms ? '1' : '0'
          }::${simpleOutput ? '1' : '0'}`;
          if (translatedCache[nextKey]?.length) return;

          const effOcrLang = resolveEffectiveOcrLang(
            scriptFilter,
            book.language,
            translationMode,
            targetMeta.ocrLang
          );
          const ov = await prefetchTextLayerOverlay(
            book.rawPdfBlob,
            nextPage,
            zoomPercent,
            book.language || 'auto',
            targetLang,
            translationMode,
            keepTechTerms,
            controller.signal,
            Boolean(simpleOutput),
            effOcrLang
          );
          if (controller.signal.aborted) return;
          if (ov && ov.translatedParagraphs.length > 0) {
            onCacheChapterTranslation(nextKey, ov.translatedParagraphs);
            return;
          }

          const precomputed = book.pageParagraphs?.[nextPage - 1];
          if (precomputed && precomputed.length > 0) {
            const translated = await translateParagraphsAligned(
              precomputed,
              book.language || 'auto',
              targetLang,
              () => {},
              controller.signal,
              { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
            );
            if (!controller.signal.aborted && translated.length > 0) {
              onCacheChapterTranslation(nextKey, translated);
            }
          }
        } else {
          const nextChapIdx = chapterIndex + 1;
          if (nextChapIdx >= book.chapters.length) return;
          const nextKey = `${book.id}::${nextChapIdx}::${targetLang}::${translationMode}::${
            keepTechTerms ? '1' : '0'
          }::${simpleOutput ? '1' : '0'}`;
          if (translatedCache[nextKey]?.length) return;
          const nextParas = book.chapters[nextChapIdx]?.paragraphs || [];
          if (nextParas.length === 0) return;

          const translated = await translateParagraphsAligned(
            nextParas,
            book.language || 'auto',
            targetLang,
            () => {},
            controller.signal,
            { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
          );
          if (!controller.signal.aborted && translated.length > 0) {
            onCacheChapterTranslation(nextKey, translated);
          }
        }
      } catch {
        // Non-fatal background pre-warm
      }
    })();

    return () => controller.abort();
  }, [
    isPlaying,
    isTranslatedAudio,
    book,
    chapter,
    chapterIndex,
    pdfPage,
    pdfTotalPages,
    zoomPercent,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    onCacheChapterTranslation,
  ]);

  // Passive background pre-loader for scanned classical/Sanskrit PDFs & next 2 pages (bitmaps + auto-OCR + translation)
  useEffect(() => {
    if (!book || !chapter) return;
    if (subTab !== 'original' && subTab !== 'translated' && !isDualPane) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const effOcrLang = resolveEffectiveOcrLang(
            scriptFilter,
            book.language,
            translationMode,
            targetMeta.ocrLang
          );
          const isClassicalOrSanskrit =
            book.language === 'sa' ||
            book.language === 'hi' ||
            book.language === 'mr' ||
            book.language === 'ne' ||
            book.language === 'ar' ||
            book.language === 'fa' ||
            book.language === 'ur' ||
            scriptFilter === 'devanagari' ||
            scriptFilter === 'sanskrit';

          if (book.rawPdfBlob) {
            scheduleAdjacentPdfPrefetch({
              pdfBlob: book.rawPdfBlob,
              anchorPage: pdfPage,
              zoomPercent,
              stepSize: 1,
              translateOverlayOptions:
                subTab === 'translated' || isDualPane || isTranslatedAudio || probedNoEmbeddedText || isClassicalOrSanskrit
                  ? {
                      sourceLang: book.language || 'auto',
                      ocrLang: effOcrLang,
                      translateToLang: targetLang,
                      translationMode,
                      keepTechTerms,
                      simpleOutput: Boolean(simpleOutput),
                    }
                  : undefined,
            });
          }

          const shouldRunAutoOcr =
            subTab === 'translated' ||
            isDualPane ||
            isTranslatedAudio ||
            (Boolean(book.rawPdfBlob) && (probedNoEmbeddedText || isClassicalOrSanskrit || activeSourceParagraphs.length === 0));

          if (!shouldRunAutoOcr) {
            return;
          }

          // When viewing scanned classical/Sanskrit PDFs directly in Original PDF, OCR current page + next 2 pages automatically in background
          const pageOffsets = book.rawPdfBlob
            ? probedNoEmbeddedText || (isClassicalOrSanskrit && activeSourceParagraphs.length === 0)
              ? [0, 1, 2]
              : [1, 2]
            : [1, 2];

          for (const offset of pageOffsets) {
            if (controller.signal.aborted) return;
            if (book.rawPdfBlob) {
              const nextPage = pdfPage + offset;
              if (nextPage > effectivePdfTotalPages) break;
              const nextKey = `${book.id}::page-${nextPage}::${targetLang}::${translationMode}::${
                keepTechTerms ? '1' : '0'
              }::${simpleOutput ? '1' : '0'}`;
              const hasCachedTrans = Boolean(translatedCache[nextKey]?.length);
              const precomputed = book.pageParagraphs?.[nextPage - 1];
              const hasPrecomputedSource = Boolean(
                precomputed && precomputed.some((p) => p.trim().length > 0) && hasReadablePdfParagraphs(precomputed)
              );

              if (hasCachedTrans && hasPrecomputedSource) continue;

              const ov = await prefetchTextLayerOverlay(
                book.rawPdfBlob,
                nextPage,
                zoomPercent,
                book.language || 'auto',
                targetLang,
                translationMode,
                keepTechTerms,
                controller.signal,
                Boolean(simpleOutput),
                effOcrLang
              );
              if (controller.signal.aborted) return;
              if (ov && ov.translatedParagraphs.length > 0) {
                if (ov.sourceParagraphs.length > 0 && !hasPrecomputedSource) {
                  if (nextPage === pdfPage) {
                    setDynamicPageParas(ov.sourceParagraphs);
                    setProbedNoEmbeddedText(false);
                  }
                  const pageKey = `${book.id}::${nextPage}`;
                  if (!appliedOcrPagesRef.current.has(pageKey)) {
                    appliedOcrPagesRef.current.add(pageKey);
                    onApplyOcrText(nextPage, ov.sourceParagraphs.join('\n\n'), { silent: true });
                  }
                }
                if (!hasCachedTrans) {
                  onCacheChapterTranslation(nextKey, ov.translatedParagraphs);
                }
                continue;
              }

              if (hasPrecomputedSource && precomputed && !hasCachedTrans) {
                const translated = await translateParagraphsAligned(
                  precomputed,
                  book.language || 'auto',
                  targetLang,
                  () => {},
                  controller.signal,
                  { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
                );
                if (!controller.signal.aborted && translated.length > 0) {
                  onCacheChapterTranslation(nextKey, translated);
                }
              } else if (!hasPrecomputedSource) {
                const scannedOv = await recognizeAndCacheScannedPageOverlay({
                  pdfBlob: book.rawPdfBlob,
                  pageNumber: nextPage,
                  zoomPercent,
                  sourceLang: book.language || 'auto',
                  ocrLang: effOcrLang,
                  translateToLang: targetLang,
                  translationMode,
                  keepTechTerms,
                  simpleOutput: Boolean(simpleOutput),
                  signal: controller.signal,
                });
                if (controller.signal.aborted) return;
                if (scannedOv && scannedOv.sourceParagraphs.length > 0) {
                  if (nextPage === pdfPage) {
                    setDynamicPageParas(scannedOv.sourceParagraphs);
                    setProbedNoEmbeddedText(false);
                  }
                  const pageKey = `${book.id}::${nextPage}`;
                  if (!appliedOcrPagesRef.current.has(pageKey)) {
                    appliedOcrPagesRef.current.add(pageKey);
                    onApplyOcrText(nextPage, scannedOv.sourceParagraphs.join('\n\n'), { silent: true });
                  }
                }
                if (
                  scannedOv &&
                  scannedOv.translatedParagraphs.length > 0 &&
                  !hasCachedTrans
                ) {
                  onCacheChapterTranslation(nextKey, scannedOv.translatedParagraphs);
                }
              }
            } else {
              const nextChapIdx = chapterIndex + offset;
              if (nextChapIdx >= book.chapters.length) break;
              const nextKey = `${book.id}::${nextChapIdx}::${targetLang}::${translationMode}::${
                keepTechTerms ? '1' : '0'
              }::${simpleOutput ? '1' : '0'}`;
              if (translatedCache[nextKey]?.length) continue;
              const nextParas = book.chapters[nextChapIdx]?.paragraphs || [];
              if (nextParas.length === 0) continue;

              const translated = await translateParagraphsAligned(
                nextParas,
                book.language || 'auto',
                targetLang,
                () => {},
                controller.signal,
                { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
              );
              if (!controller.signal.aborted && translated.length > 0) {
                onCacheChapterTranslation(nextKey, translated);
              }
            }
          }
        } catch {
          // Non-fatal passive background preload
        }
      })();
    }, 360);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    book,
    chapter,
    subTab,
    isDualPane,
    isTranslatedAudio,
    probedNoEmbeddedText,
    activeSourceParagraphs.length,
    chapterIndex,
    pdfPage,
    effectivePdfTotalPages,
    zoomPercent,
    scriptFilter,
    targetMeta.ocrLang,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    onApplyOcrText,
    onCacheChapterTranslation,
  ]);

  const latestPlaybackCtxRef = useRef({
    book,
    chapter,
    chapterIndex,
    pdfPage,
    pdfTotalPages,
    zoomPercent,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    scriptFilter,
    isTranslatedAudio,
    subTab,
    translatedCache,
    onSelectChapter,
    onCacheChapterTranslation,
    onListenTranslated,
    onClickOriginalSentence,
    onApplyOcrText,
    navigateToPdfPage,
  });
  latestPlaybackCtxRef.current = {
    book,
    chapter,
    chapterIndex,
    pdfPage,
    pdfTotalPages,
    zoomPercent,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    scriptFilter,
    isTranslatedAudio,
    subTab,
    translatedCache,
    onSelectChapter,
    onCacheChapterTranslation,
    onListenTranslated,
    onClickOriginalSentence,
    onApplyOcrText,
    navigateToPdfPage,
  };

  useEffect(() => {
    if (!onRegisterCancelContinuation) return;
    onRegisterCancelContinuation(cancelContinuation);
    return () => onRegisterCancelContinuation(null);
  }, [onRegisterCancelContinuation, cancelContinuation]);

  useEffect(() => {
    if (!onRegisterContinueHandler) return;
    const handler = async (): Promise<boolean> => {
      const ctx = latestPlaybackCtxRef.current;
      if (!ctx.book) return false;

      autoAdvanceAbortRef.current?.abort();
      const controller = new AbortController();
      autoAdvanceAbortRef.current = controller;
      autoAdvanceActiveRef.current = true;

      try {
        const useTranslated = ctx.isTranslatedAudio || ctx.subTab === 'translated';

        if (useTranslated) {
          if (ctx.book.rawPdfBlob) {
            const maxCand = ctx.pdfTotalPages;
            const ocrLang = resolveEffectiveOcrLang(
              ctx.scriptFilter,
              ctx.book.language,
              ctx.translationMode,
              findWorldLanguage(ctx.targetLang)?.ocrLang
            );
            let fallbackOriginal: { page: number; sourceParas: string[]; origFlat: string[] } | null =
              null;

            for (let candPage = ctx.pdfPage + 1; candPage <= maxCand; candPage++) {
              if (controller.signal.aborted) return false;
              setAutoAdvancingPage(candPage);
              if (candPage > ctx.pdfPage + 1) {
                await new Promise((r) => window.setTimeout(r, 0));
              }

              const candKey = `${ctx.book.id}::page-${candPage}::${ctx.targetLang}::${ctx.translationMode}::${
                ctx.keepTechTerms ? '1' : '0'
              }::${ctx.simpleOutput ? '1' : '0'}`;
              const fallbackCandKey = `${ctx.book.id}::page-${candPage}::${ctx.targetLang}`;
              let sourceParas = (ctx.book.pageParagraphs?.[candPage - 1] || []).filter(
                (p) => p.trim().length > 0
              );
              let transParas = ctx.translatedCache[candKey] || ctx.translatedCache[fallbackCandKey] || [];

              if (transParas.length === 0) {
                const ovKey = makeOverlayCacheKey(
                  ctx.book.rawPdfBlob,
                  candPage,
                  ctx.zoomPercent,
                  ctx.targetLang,
                  ctx.translationMode,
                  ctx.keepTechTerms,
                  Boolean(ctx.simpleOutput)
                );
                let ov = getCachedPageOverlay(ovKey);
                if (!ov) {
                  try {
                    ov = await prefetchTextLayerOverlay(
                      ctx.book.rawPdfBlob,
                      candPage,
                      ctx.zoomPercent,
                      ctx.book.language || 'auto',
                      ctx.targetLang,
                      ctx.translationMode,
                      ctx.keepTechTerms,
                      controller.signal,
                      Boolean(ctx.simpleOutput)
                    );
                  } catch (err) {
                    if (controller.signal.aborted) return false;
                    void err;
                  }
                }
                if (controller.signal.aborted) return false;
                if (ov && ov.translatedParagraphs.length > 0) {
                  sourceParas = ov.sourceParagraphs;
                  transParas = ov.translatedParagraphs;
                }
              }

              if (sourceParas.length === 0) {
                try {
                  const pdfDoc = await getSharedPdfDocument(ctx.book.rawPdfBlob);
                  if (controller.signal.aborted) return false;
                  const page = await pdfDoc.getPage(candPage);
                  const blocks = await extractPageLayoutBlocks(page, page.getViewport({ scale: 1 }));
                  const extracted = blocks
                    .map((b) => b.text.trim())
                    .filter((p) => p.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(p));
                  sourceParas = hasReadablePdfParagraphs(extracted) ? extracted : [];
                } catch {
                  sourceParas = [];
                }
              }

              if (transParas.length === 0 && sourceParas.length > 0) {
                try {
                  transParas = await translateParagraphsAligned(
                    sourceParas,
                    ctx.book.language || 'auto',
                    ctx.targetLang,
                    () => {},
                    controller.signal,
                    {
                      mode: ctx.translationMode,
                      keepTechTerms: ctx.keepTechTerms,
                      simple: Boolean(ctx.simpleOutput),
                    }
                  );
                } catch (err) {
                  if (controller.signal.aborted) return false;
                  void err;
                  transParas = [];
                }
                if (controller.signal.aborted) return false;
              }

              if (transParas.length === 0) {
                try {
                  const scannedOv = await recognizeAndCacheScannedPageOverlay({
                    pdfBlob: ctx.book.rawPdfBlob,
                    pageNumber: candPage,
                    zoomPercent: ctx.zoomPercent,
                    sourceLang: ctx.book.language || 'auto',
                    ocrLang,
                    translateToLang: ctx.targetLang,
                    translationMode: ctx.translationMode,
                    keepTechTerms: ctx.keepTechTerms,
                    simpleOutput: Boolean(ctx.simpleOutput),
                    signal: controller.signal,
                  });
                  if (controller.signal.aborted) return false;
                  if (scannedOv && scannedOv.translatedParagraphs.length > 0) {
                    sourceParas = scannedOv.sourceParagraphs;
                    transParas = scannedOv.translatedParagraphs;
                  }
                } catch (err) {
                  if (controller.signal.aborted) return false;
                  void err;
                }
              }

              const flat = buildSegmentedParagraphModel(transParas, ctx.targetLang).flatSentences;
              if (hasSpeakableSegments(flat)) {
                ctx.onCacheChapterTranslation(candKey, transParas);
                if (sourceParas.length > 0) setDynamicPageParas(sourceParas);
                setTranslatedParas(transParas);
                ctx.navigateToPdfPage(candPage, true);
                setAutoAdvancingPage(null);
                autoAdvanceActiveRef.current = false;
                ctx.onListenTranslated(flat, 0);
                document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                return true;
              }

              if (!fallbackOriginal && sourceParas.length > 0) {
                const origFlat = buildSegmentedParagraphModel(
                  sourceParas,
                  ctx.book.language || 'en'
                ).flatSentences;
                if (hasSpeakableSegments(origFlat)) {
                  // Offline / transient network resilience: continue reading page in original text instead of skipping pages
                  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                    setDynamicPageParas(sourceParas);
                    ctx.navigateToPdfPage(candPage, true);
                    setAutoAdvancingPage(null);
                    autoAdvanceActiveRef.current = false;
                    ctx.onClickOriginalSentence(0, origFlat);
                    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                    return true;
                  }
                  fallbackOriginal = { page: candPage, sourceParas, origFlat };
                }
              }
            }

            if (fallbackOriginal && !controller.signal.aborted) {
              setDynamicPageParas(fallbackOriginal.sourceParas);
              ctx.navigateToPdfPage(fallbackOriginal.page, true);
              setAutoAdvancingPage(null);
              autoAdvanceActiveRef.current = false;
              ctx.onClickOriginalSentence(0, fallbackOriginal.origFlat);
              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
              return true;
            }
          } else {
            const totalChaps = ctx.book.chapters.length;
            const maxCand = totalChaps - 1;
            for (let candChap = ctx.chapterIndex + 1; candChap <= maxCand; candChap++) {
              if (controller.signal.aborted) return false;
              setAutoAdvancingPage(candChap + 1);
              const chapParas = ctx.book.chapters[candChap]?.paragraphs || [];
              if (chapParas.length === 0) continue;

              const candKey = `${ctx.book.id}::${candChap}::${ctx.targetLang}::${ctx.translationMode}::${
                ctx.keepTechTerms ? '1' : '0'
              }::${ctx.simpleOutput ? '1' : '0'}`;
              const fallbackCandKey = `${ctx.book.id}::${candChap}::${ctx.targetLang}`;
              let transParas = ctx.translatedCache[candKey] || ctx.translatedCache[fallbackCandKey] || [];
              if (transParas.length === 0) {
                try {
                  transParas = await translateParagraphsAligned(
                    chapParas,
                    ctx.book.language || 'auto',
                    ctx.targetLang,
                    () => {},
                    controller.signal,
                    {
                      mode: ctx.translationMode,
                      keepTechTerms: ctx.keepTechTerms,
                      simple: Boolean(ctx.simpleOutput),
                    }
                  );
                } catch (err) {
                  if (controller.signal.aborted) return false;
                  void err;
                  transParas = [];
                }
                if (controller.signal.aborted) return false;
              }

              const flat = buildSegmentedParagraphModel(transParas, ctx.targetLang).flatSentences;
              if (hasSpeakableSegments(flat)) {
                ctx.onCacheChapterTranslation(candKey, transParas);
                setTranslatedParas(transParas);
                ctx.onSelectChapter(candChap, true);
                setAutoAdvancingPage(null);
                autoAdvanceActiveRef.current = false;
                ctx.onListenTranslated(flat, 0);
                document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                return true;
              }

              // Offline / network resilience: seamlessly continue with original chapter text rather than stopping playback
              const origFlat = buildSegmentedParagraphModel(
                chapParas,
                ctx.book.language || 'en'
              ).flatSentences;
              if (hasSpeakableSegments(origFlat)) {
                ctx.onSelectChapter(candChap, true);
                setAutoAdvancingPage(null);
                autoAdvanceActiveRef.current = false;
                ctx.onClickOriginalSentence(0, origFlat);
                document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                return true;
              }
            }
          }
        } else if (ctx.book.rawPdfBlob) {
          const maxCand = ctx.pdfTotalPages;
          const ocrLang = resolveEffectiveOcrLang(
            ctx.scriptFilter,
            ctx.book.language,
            ctx.translationMode,
            findWorldLanguage(ctx.book.language || 'en')?.ocrLang
          );
          for (let candPage = ctx.pdfPage + 1; candPage <= maxCand; candPage++) {
            if (controller.signal.aborted) return false;
            setAutoAdvancingPage(candPage);
            if (candPage > ctx.pdfPage + 1) {
              await new Promise((r) => window.setTimeout(r, 0));
            }
            let sourceParas = (ctx.book.pageParagraphs?.[candPage - 1] || []).filter(
              (p) => p.trim().length > 0
            );
            if (sourceParas.length === 0) {
              try {
                const pdfDoc = await getSharedPdfDocument(ctx.book.rawPdfBlob);
                if (controller.signal.aborted) return false;
                const page = await pdfDoc.getPage(candPage);
                const blocks = await extractPageLayoutBlocks(page, page.getViewport({ scale: 1 }));
                const extracted = blocks
                  .map((b) => b.text.trim())
                  .filter((p) => p.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(p));
                sourceParas = hasReadablePdfParagraphs(extracted) ? extracted : [];
              } catch {
                sourceParas = [];
              }
            }
            if (sourceParas.length === 0) {
              try {
                const scannedOv = await recognizeAndCacheScannedPageOverlay({
                  pdfBlob: ctx.book.rawPdfBlob,
                  pageNumber: candPage,
                  zoomPercent: ctx.zoomPercent,
                  sourceLang: ctx.book.language || 'auto',
                  ocrLang,
                  translateToLang: ctx.book.language || 'en',
                  translationMode: 'free',
                  keepTechTerms: true,
                  simpleOutput: false,
                  signal: controller.signal,
                });
                if (controller.signal.aborted) return false;
                if (scannedOv && scannedOv.sourceParagraphs.length > 0) {
                  sourceParas = scannedOv.sourceParagraphs.filter((p) => p.trim().length > 0);
                  if (sourceParas.length > 0) {
                    ctx.onApplyOcrText(candPage, sourceParas.join('\n\n'));
                  }
                }
              } catch (err) {
                if (controller.signal.aborted) return false;
                void err;
              }
            }
            if (controller.signal.aborted) return false;
            const flat = buildSegmentedParagraphModel(
              sourceParas,
              ctx.book.language || 'en'
            ).flatSentences;
            if (hasSpeakableSegments(flat)) {
              setDynamicPageParas(sourceParas);
              ctx.navigateToPdfPage(candPage, true);
              setAutoAdvancingPage(null);
              autoAdvanceActiveRef.current = false;
              ctx.onClickOriginalSentence(0, flat);
              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
              return true;
            }
          }
        } else {
          const maxChap = ctx.book.chapters.length - 1;
          for (let nextChap = ctx.chapterIndex + 1; nextChap <= maxChap; nextChap++) {
            const nextParas = ctx.book.chapters[nextChap]?.paragraphs || [];
            const flat = buildSegmentedParagraphModel(
              nextParas,
              ctx.book.language || 'en'
            ).flatSentences;
            if (hasSpeakableSegments(flat)) {
              ctx.onSelectChapter(nextChap, true);
              setAutoAdvancingPage(null);
              autoAdvanceActiveRef.current = false;
              ctx.onClickOriginalSentence(0, flat);
              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
              return true;
            }
          }
        }
        return false;
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setTransError(formatCleanApiError(err, 'translate'));
        }
        return false;
      } finally {
        setAutoAdvancingPage(null);
        autoAdvanceActiveRef.current = false;
      }
    };

    onRegisterContinueHandler(handler);
    return () => onRegisterContinueHandler(null);
  }, [onRegisterContinueHandler]);

  const handleListenTargetLanguage = async () => {
    if (!book || !chapter) return;
    cancelContinuation();
    unlockAudioPlayback();
    setTransError(null);
    const hasExisting = translatedModel.flatSentences.some((s) => s.trim().length > 0);
    if (hasExisting && !translating) {
      const resumeIdx = isTranslatedAudio
        ? Math.max(0, Math.min(activeSentenceIndex, translatedModel.flatSentences.length - 1))
        : 0;
      onListenTranslated(translatedModel.flatSentences, resumeIdx);
      return;
    }

    setPreparingTargetAudio(true);
    try {
      let sourceParas = activeSourceParagraphs;

      // On-demand page extraction if user clicks Listen {Target} before opening Hindi Reader
      if (sourceParas.length === 0 && book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
        try {
          const pdfDoc = await getSharedPdfDocument(book.rawPdfBlob);
          const clamped = Math.max(1, Math.min(pdfPage, pdfDoc.numPages));
          const page = await pdfDoc.getPage(clamped);
          const layoutBlocks = await extractPageLayoutBlocks(page, page.getViewport({ scale: 1 }));
          const extracted = layoutBlocks
            .map((b) => b.text.trim())
            .filter((p) => p.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(p));
          if (extracted.length > 0 && hasReadablePdfParagraphs(extracted)) {
            sourceParas = extracted;
            setDynamicPageParas(extracted);
          }
        } catch {
          // ignore PDF text extraction fallback
        }
      }

      if (sourceParas.length === 0 && book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
        const ocrLang = resolveEffectiveOcrLang(
          scriptFilter,
          book.language,
          translationMode,
          targetMeta.ocrLang
        );
        const ocrCtrl = new AbortController();
        const scannedOv = await recognizeAndCacheScannedPageOverlay({
          pdfBlob: book.rawPdfBlob,
          pageNumber: pdfPage,
          zoomPercent,
          sourceLang: book.language || 'auto',
          ocrLang,
          translateToLang: targetLang,
          translationMode,
          keepTechTerms,
          simpleOutput: Boolean(simpleOutput),
          signal: ocrCtrl.signal,
        });
        if (scannedOv && scannedOv.translatedParagraphs.length > 0) {
          sourceParas = scannedOv.sourceParagraphs;
          setDynamicPageParas(scannedOv.sourceParagraphs);
          onApplyOcrText(pdfPage, scannedOv.sourceParagraphs.join('\n\n'));
          onCacheChapterTranslation(cacheKey, scannedOv.translatedParagraphs);
          setTranslatedParas(scannedOv.translatedParagraphs);
          const flatOcr = scannedOv.translatedParagraphs.flatMap((p) =>
            (p || '')
              .split('\n')
              .flatMap((ln) => segmentSentences(ln, targetLang))
          );
          if (flatOcr.some((s) => s.trim().length > 0)) {
            onListenTranslated(flatOcr, 0);
            return;
          }
        }
      }

      if (sourceParas.length === 0) {
        setTransError(
          `No readable text extracted from this page yet — click OCR to scan it.`
        );
        return;
      }

      const cached = translatedCache[cacheKey];
      const finalParas =
        cached && cached.length === sourceParas.length
          ? cached
          : await translateParagraphsAligned(
              sourceParas,
              book.language || 'auto',
              targetLang,
              () => {},
              undefined,
              { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
            );
      onCacheChapterTranslation(cacheKey, finalParas);
      setTranslatedParas(finalParas);
      const flat = finalParas.flatMap((p) =>
        (p || '')
          .split('\n')
          .flatMap((ln) => segmentSentences(ln, targetLang))
      );
      if (flat.some((s) => s.trim().length > 0)) {
        onListenTranslated(flat, 0);
      } else {
        setTransError('No translated sentences available to read aloud.');
      }
    } catch (err) {
      setTransError(formatCleanApiError(err, 'translate'));
    } finally {
      setPreparingTargetAudio(false);
    }
  };

  useEffect(() => {
    if (!isPlaying) return;
    const scrollToActive = () => {
      const target = isTranslatedAudio ? activeTransSentRef.current : activeSentRef.current;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    const rafId = window.requestAnimationFrame(scrollToActive);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        window.requestAnimationFrame(scrollToActive);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [
    activeSentenceIndex,
    isPlaying,
    isTranslatedAudio,
    pdfPage,
    chapterIndex,
    subTab,
    translatedParas.length,
    dynamicPageParas.length,
  ]);

  const totalChapters = book?.chapters.length || 0;
  // Enforce true single-page layout: step 1 independent page at a time
  const pdfStepSize = 1;

  const handleReportPdfTotalPages = useCallback(
    (reportedTotal: number) => {
      if (!reportedTotal || reportedTotal < 1) return;
      setPdfTotalPages((prev) => {
        const res = reconcilePageCountMonotonic(prev, reportedTotal, 'pdfjs');
        return res.pageCount || reportedTotal;
      });
      if (book && reportedTotal !== book.totalPages) {
        onSyncBookTotalPages?.(book.id, reportedTotal);
      }
    },
    [book, onSyncBookTotalPages]
  );

  // Trigger smooth directional page-turn and chapter-slide animations synchronously before paint
  useLayoutEffect(() => {
    const prev = prevNavStateRef.current;
    const currentBookId = book?.id;

    if (prev.bookId !== currentBookId) {
      prevNavStateRef.current = {
        bookId: currentBookId,
        chapterIndex,
        pdfPage,
        subTab,
      };
      return;
    }

    const chapterChanged = chapterIndex !== prev.chapterIndex;
    const pageChanged = pdfPage !== prev.pdfPage;
    const subTabChanged = subTab !== prev.subTab;

    if (subTabChanged) {
      restartSingleCssAnimation(tabStageRef.current, 'bb-tab-fade');
    }

    if (chapterChanged || pageChanged) {
      const dir: 'next' | 'prev' = chapterChanged
        ? chapterIndex > prev.chapterIndex
          ? 'next'
          : 'prev'
        : pdfPage > prev.pdfPage
        ? 'next'
        : 'prev';

      const isVisualOrigPdf = Boolean(book?.rawPdfBlob);
      const isVisualTransPdf = Boolean(book?.rawPdfBlob && effectivePreservePdfLayout);

      restartDirectionalCssAnimation(
        origPaperRef.current,
        'bb-page-turn-next',
        'bb-page-turn-prev',
        dir
      );
      restartDirectionalCssAnimation(
        transPaperRef.current,
        'bb-page-turn-next',
        'bb-page-turn-prev',
        dir
      );
      if (!isVisualOrigPdf) {
        restartDirectionalCssAnimation(
          origPdfStageRef.current,
          'bb-page-turn-next',
          'bb-page-turn-prev',
          dir
        );
        restartDirectionalCssAnimation(
          origCurlOverlayRef.current,
          'bb-curl-overlay-next',
          'bb-curl-overlay-prev',
          dir
        );
      }
      if (!isVisualTransPdf) {
        restartDirectionalCssAnimation(
          transPdfStageRef.current,
          'bb-page-turn-next',
          'bb-page-turn-prev',
          dir
        );
        restartDirectionalCssAnimation(
          transCurlOverlayRef.current,
          'bb-curl-overlay-next',
          'bb-curl-overlay-prev',
          dir
        );
      }
    }

    prevNavStateRef.current = {
      bookId: currentBookId,
      chapterIndex,
      pdfPage,
      subTab,
    };
  }, [book?.id, book?.rawPdfBlob, chapterIndex, pdfPage, effectivePreservePdfLayout, subTab]);

  const handleStageTouchStart = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (e.touches.length !== 1 || editingOriginal || editingTranslated) {
        touchSwipeStartRef.current = null;
        return;
      }
      const target = e.target as HTMLElement | null;
      const interactive = Boolean(
        target?.closest('input, textarea, select, button, a, [role="slider"]')
      );
      // Do not intercept horizontal panning when zoomed wider than viewport
      const scrollableAncestor = target?.closest('.overflow-x-auto') as HTMLElement | null;
      const hasHorizontalPan = Boolean(
        scrollableAncestor && scrollableAncestor.scrollWidth > scrollableAncestor.clientWidth + 6
      );
      const t = e.touches[0];
      touchSwipeStartRef.current = {
        x: t.clientX,
        y: t.clientY,
        blocked: interactive || hasHorizontalPan,
      };
    },
    [editingOriginal, editingTranslated]
  );

  const handleStageTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      const start = touchSwipeStartRef.current;
      touchSwipeStartRef.current = null;
      if (!start || start.blocked || !book || e.changedTouches.length !== 1) return;
      if ((window.getSelection()?.toString().trim() || '').length > 0) return;

      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.65) return;

      if (dx < 0) {
        // Swipe left -> Next page / chapter
        if (book.rawPdfBlob) {
          if (pdfPage < pdfTotalPages) navigateToPdfPage(pdfPage + 1);
        } else if (chapterIndex < totalChapters - 1) {
          onSelectChapter(chapterIndex + 1);
        }
      } else {
        // Swipe right -> Previous page / chapter
        if (book.rawPdfBlob) {
          if (pdfPage > 1) navigateToPdfPage(pdfPage - 1);
        } else if (chapterIndex > 0) {
          onSelectChapter(chapterIndex - 1);
        }
      }
    },
    [
      book,
      pdfPage,
      pdfTotalPages,
      chapterIndex,
      totalChapters,
      navigateToPdfPage,
      onSelectChapter,
    ]
  );

  useEffect(() => {
    if (!book || !chapter || (subTab !== 'original' && subTab !== 'translated')) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        ((target.tagName === 'INPUT' &&
          (target as HTMLInputElement).type !== 'range' &&
          (target as HTMLInputElement).type !== 'button' &&
          (target as HTMLInputElement).type !== 'checkbox') ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTextInput) {
        return;
      }
      if (
        target?.tagName === 'INPUT' &&
        (target as HTMLInputElement).type === 'range' &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'PageUp' || e.key === 'PageDown')
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        if (book.rawPdfBlob) {
          navigateToPdfPage(Math.max(1, pdfPage - pdfStepSize));
        } else {
          onSelectChapter(Math.max(0, chapterIndex - 1));
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        if (book.rawPdfBlob) {
          navigateToPdfPage(Math.min(effectivePdfTotalPages, pdfPage + pdfStepSize));
        } else {
          onSelectChapter(Math.min(totalChapters - 1, chapterIndex + 1));
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (book.rawPdfBlob) navigateToPdfPage(1);
        else onSelectChapter(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        if (book.rawPdfBlob) navigateToPdfPage(effectivePdfTotalPages);
        else onSelectChapter(Math.max(0, totalChapters - 1));
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoomPercent((z) => Math.min(200, z + 10));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoomPercent((z) => Math.max(70, z - 10));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoomPercent(115);
      } else if (e.key === ']') {
        e.preventDefault();
        setFontScalePercent((prev) =>
          Math.min(MAX_READER_FONT_SCALE_PERCENT, prev + READER_FONT_SCALE_STEP)
        );
      } else if (e.key === '[') {
        e.preventDefault();
        setFontScalePercent((prev) =>
          Math.max(MIN_READER_FONT_SCALE_PERCENT, prev - READER_FONT_SCALE_STEP)
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    book,
    chapter,
    subTab,
    pdfPage,
    pdfTotalPages,
    pdfStepSize,
    chapterIndex,
    totalChapters,
    onSelectChapter,
    navigateToPdfPage,
  ]);

  const handleRunOcr = async (opts?: { convertToTarget?: boolean }) => {
    if (!book) return;
    const convertToTarget = Boolean(opts?.convertToTarget);
    const effectiveMode: TranslationMode = translationMode;
    const effectiveTargetLang = targetLang;

    setOcrRunning(true);
    setOcrMessage(
      convertToTarget
        ? `Recognizing & converting page ${pdfPage} to ${targetMeta.shortLabel}…`
        : 'Loading OCR engine…'
    );

    try {
      if (book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
        const ocrLang = resolveEffectiveOcrLang(
          scriptFilter,
          book.language,
          effectiveMode,
          targetMeta.ocrLang
        );
        const sourceHint = book.language || 'auto';

        setOcrMessage(
          convertToTarget
            ? `Extracting text & converting page ${pdfPage} to ${targetMeta.shortLabel}…`
            : `Recognizing text on page ${pdfPage}…`
        );

        setTransError(null);
        const ocrCtrl = new AbortController();
        const overlayResult = await recognizeAndCacheScannedPageOverlay({
          pdfBlob: book.rawPdfBlob,
          pageNumber: pdfPage,
          zoomPercent,
          sourceLang: sourceHint,
          ocrLang,
          translateToLang: effectiveTargetLang,
          translationMode: effectiveMode,
          keepTechTerms,
          simpleOutput: Boolean(simpleOutput),
          forceRescan: true,
          signal: ocrCtrl.signal,
        });

        let extractedParas = overlayResult?.sourceParagraphs.filter((p) => p.trim().length > 0) || [];
        let convertedParas = overlayResult?.translatedParagraphs.filter((p) => p.trim().length > 0) || [];

        // Direct Tesseract fallback with contrast preprocessing and strict hallucination guard
        if (extractedParas.length === 0) {
          let targetCanvas = pdfCanvasRef.current;
          if (!targetCanvas || targetCanvas.width === 0 || targetCanvas.height === 0) {
            const rendered = await renderAndCachePdfPage(book.rawPdfBlob, pdfPage, zoomPercent);
            targetCanvas = rendered.entry.canvas;
          }
          const tesseractUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';
          const tesseractMod = (await import(
            /* @vite-ignore */ tesseractUrl
          )) as {
            recognize: (
              image: HTMLCanvasElement,
              langs: string,
              options?: { logger?: (m: { status: string; progress: number }) => void }
            ) => Promise<{ data: { text: string; confidence?: number } }>;
          };
          const recognizeOpts = {
            logger: (m: { status: string; progress: number }) => {
              if (m.status === 'recognizing text') {
                setOcrMessage(`OCR ${Math.round(m.progress * 100)}%…`);
              }
            },
          };
          const enhancedCanvas = createContrastEnhancedOcrCanvas(targetCanvas);
          let result: { data: { text: string; confidence?: number } };
          try {
            try {
              result = await tesseractMod.recognize(enhancedCanvas, ocrLang, recognizeOpts);
            } catch (firstErr) {
              if (ocrLang !== 'eng') {
                result = await tesseractMod.recognize(enhancedCanvas, 'eng', recognizeOpts);
              } else {
                throw firstErr;
              }
            }
          } finally {
            if (enhancedCanvas !== targetCanvas) {
              enhancedCanvas.width = 0;
              enhancedCanvas.height = 0;
            }
          }
          const rawText = result?.data?.text?.trim() || '';
          if (rawText) {
            const rawLines = rawText
              .split(/\n{2,}|\n/)
              .map((p) => p.replace(/\s+/g, ' ').trim())
              .filter(Boolean);
            const candidateParas = rawLines.filter((line) =>
              isReadableOcrText(line, result?.data?.confidence)
            );
            const rawChars = rawLines.join('').length;
            const keptChars = candidateParas.join('').length;
            if (
              rawChars > 0 &&
              keptChars / rawChars >= 0.5 &&
              hasReadableOcrParagraphs(candidateParas, result?.data?.confidence)
            ) {
              extractedParas = candidateParas;
            }
          }
        }

        if (extractedParas.length > 0) {
          setDynamicPageParas(extractedParas);
          setProbedNoEmbeddedText(false);
          appliedOcrPagesRef.current.add(`${book.id}::${pdfPage}`);
          await onApplyOcrText(pdfPage, extractedParas.join('\n\n'));

          const detectedSource =
            !sourceHint || sourceHint === 'auto'
              ? detectTextLanguage(extractedParas.slice(0, 3).join(' '))
              : sourceHint;

          if (convertedParas.length === 0 && (convertToTarget || subTab === 'translated')) {
            convertedParas = await translateParagraphsAligned(
              extractedParas,
              detectedSource,
              effectiveTargetLang,
              () => {},
              undefined,
              { mode: effectiveMode, keepTechTerms, simple: Boolean(simpleOutput) }
            );
          }

          if (convertedParas.length > 0) {
            const targetCacheKey = `${book.id}::page-${pdfPage}::${effectiveTargetLang}::${effectiveMode}::${
              keepTechTerms ? '1' : '0'
            }::${simpleOutput ? '1' : '0'}`;
            onCacheChapterTranslation(targetCacheKey, convertedParas);
            setTranslatedParas(convertedParas, targetCacheKey);
          }

          setOcrRefreshNonce((n) => n + 1);
          const wordCount = extractedParas.join(' ').split(/\s+/).filter(Boolean).length;
          if (convertToTarget) {
            setPreservePdfLayout(true);
            setShowTranslationOverlay(true);
            onChangeSubTab('translated');
            const msg = `OCR extracted ${wordCount} words & converted page ${pdfPage} into ${targetMeta.shortLabel}.`;
            setOcrMessage(msg);
            onNotify?.(msg, 'success');
          } else {
            const msg = `OCR extracted ${wordCount} words from page ${pdfPage}.`;
            setOcrMessage(msg);
            onNotify?.(msg, 'success');
          }
        } else {
          const msg = 'No readable text detected on this page.';
          setOcrMessage(msg);
          onNotify?.(msg, 'info');
        }
      } else {
        if (convertToTarget && activeSourceParagraphs.length > 0) {
          onChangeSubTab('translated');
          const msg = `Switched to ${targetMeta.shortLabel} reader view.`;
          setOcrMessage(msg);
          onNotify?.(msg, 'info');
        } else {
          setOcrMessage('Text layer already extracted cleanly for this chapter.');
        }
      }
    } catch {
      const msg = 'OCR unavailable — try checking network and retry.';
      setOcrMessage(msg);
      onNotify?.(msg, 'error');
    } finally {
      setOcrRunning(false);
      window.setTimeout(() => setOcrMessage(null), 5000);
    }
  };

  const safeBookId = book?.id || '';
  const totalPagesDisplay = book?.rawPdfBlob
    ? Math.max(1, effectivePdfTotalPages)
    : Math.max(totalChapters, book?.totalPages || totalChapters || 1);
  const currentPageDisplay = book?.rawPdfBlob ? pdfPage : chapterIndex + 1;
  const isCurrentPageBookmarked = useMemo(
    () =>
      Boolean(safeBookId) &&
      bookmarks.some(
        (bm) =>
          bm.bookId === safeBookId &&
          (bm.pageNumber
            ? bm.pageNumber === currentPageDisplay
            : bm.chapterIndex === chapterIndex)
      ),
    [bookmarks, safeBookId, currentPageDisplay, chapterIndex]
  );

  if ((!book || !chapter) && subTab !== 'converter') {
    if (isLoadingLibrary) {
      return (
        <section
          aria-busy="true"
          aria-label="Loading reader content"
          className="px-4 sm:px-6 py-6 sm:py-8 max-w-4xl mx-auto space-y-5"
        >
          <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="h-8 w-24 rounded-md bb-skeleton" />
              <div className="h-8 w-28 rounded-md bb-skeleton" />
              <div className="h-8 w-20 rounded-md bb-skeleton" />
            </div>
            <div className="flex items-center gap-2">
              <div className="h-8 w-24 rounded-md bb-skeleton" />
              <div className="h-8 w-8 rounded-md bb-skeleton" />
            </div>
          </div>

          <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-6 sm:p-10 space-y-5 shadow-sm">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#EBE6DF] dark:border-[#2E2924]">
              <div className="space-y-2 flex-1">
                <div className="h-3 w-32 rounded bb-skeleton" />
                <div className="h-6 w-2/3 rounded bb-skeleton" />
              </div>
              <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                <Loader2 className="w-4 h-4 animate-spin text-[#9A3412]" />
                <span>Opening library…</span>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <div className="h-4 w-full rounded bb-skeleton" />
              <div className="h-4 w-[95%] rounded bb-skeleton" />
              <div className="h-4 w-[89%] rounded bb-skeleton" />
              <div className="h-4 w-[92%] rounded bb-skeleton" />
              <div className="h-4 w-3/4 rounded bb-skeleton" />
            </div>

            <div className="space-y-3 pt-4">
              <div className="h-4 w-[96%] rounded bb-skeleton" />
              <div className="h-4 w-full rounded bb-skeleton" />
              <div className="h-4 w-[85%] rounded bb-skeleton" />
              <div className="h-4 w-2/3 rounded bb-skeleton" />
            </div>
          </div>
        </section>
      );
    }
    return (
      <section className="px-4 sm:px-6 py-16 text-center">
        <p className="font-serif text-xl text-[#1C1917] dark:text-[#F5F2EB]">
          No book selected in Reader
        </p>
        <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] mt-1">
          Upload a PDF/EPUB/TXT or choose a volume from Library or World Books.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
          <button
            type="button"
            onClick={onGoToLibrary}
            className="h-[40px] px-4 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium cursor-pointer"
          >
            Open Library
          </button>
          <button
            type="button"
            onClick={() => onChangeSubTab('converter')}
            className="h-[40px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium cursor-pointer"
          >
            Open Text Converter
          </button>
        </div>
      </section>
    );
  }

  if (!book || !chapter) {
    return (
      <ErrorBoundary
        scope="Text Converter"
        compact
        onReset={() => onChangeSubTab('original')}
      >
        <React.Suspense
          fallback={
            <div className="mx-auto max-w-4xl px-4 py-12 flex items-center justify-center text-sm text-[#78716C]">
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
              Loading converter…
            </div>
          }
        >
          <TextConverterView
            targetLang={targetLang}
            onChangeTargetLang={onChangeTargetLang}
            translationMode={translationMode}
            onChangeMode={onChangeMode}
            keepTechTerms={keepTechTerms}
            simpleOutput={Boolean(simpleOutput)}
            onToggleSimpleOutput={onToggleSimpleOutput}
            persona={voicePersona}
            studioCategory={studioCategory}
            studioTone={studioTone}
            autoTone={autoTone}
            rate={voiceRate}
            pitch={voicePitch}
            volume={voiceVolume}
            onSaveAsBook={onSaveConvertedAsBook}
            onNotify={onNotify}
          />
        </React.Suspense>
      </ErrorBoundary>
    );
  }

  const visibleOriginalPdfPages = book.rawPdfBlob
    ? getSinglePageViewportPages(pdfPage, effectivePdfTotalPages)
    : [1];

  const pctRead = book.rawPdfBlob
    ? Math.min(
        100,
        Math.round(
          ((pdfPage -
            1 +
            (activeSentenceIndex + 1) / Math.max(1, originalModel.flatSentences.length)) /
            Math.max(1, effectivePdfTotalPages)) *
            100
        )
      )
    : Math.min(
        100,
        Math.round(
          ((chapterIndex +
            (activeSentenceIndex + 1) / Math.max(1, originalModel.flatSentences.length)) /
            Math.max(1, totalChapters)) *
            100
        )
      );
  const remainingWords = Math.max(
    0,
    book.chapters.slice(chapterIndex).reduce((sum, c) => sum + c.wordCount, 0) -
      Math.round((activeSentenceIndex + 1) * 14)
  );
  const minsLeft = Math.max(1, Math.round(remainingWords / Math.max(100, wpm)));

  const activeSentenceText = originalModel.flatSentences[activeSentenceIndex] || '';

  const modeShortLabel =
    translationMode === 'literary'
      ? 'Author Voice'
      : translationMode === 'transliterate'
      ? 'Transliterate'
      : translationMode === 'literal'
      ? 'AI Literal'
      : translationMode === 'tutor'
      ? 'AI Tutor'
      : 'Free Open';

  return (
    <div className="w-full">
      {/* Compact Tertiary Reader Action Toolbar: All controls centered and flowing inline */}
      <div className="bg-[#FBF9F5] dark:bg-[#161412] border-b border-[#D6CEBE] dark:border-[#3A342E] px-2.5 sm:px-4 py-1.5 relative z-20">
        <div
          data-testid="reader-tertiary-row"
          className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2"
        >
          <button
            type="button"
            onClick={onOpenDrawer}
            aria-label="Open chapters and bookmarks drawer"
            title="Chapters & Bookmarks Drawer"
            className="h-[28px] w-[28px] rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
          </button>

          <div
            role="group"
            aria-label="Reader view modes"
            className="inline-flex flex-wrap items-center justify-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5 gap-0.5"
          >
            <button
              type="button"
              onClick={() => onChangeSubTab('original')}
              className={`h-[24px] px-2 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === 'original' && !isDualPane
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              Original PDF
            </button>

            <button
              type="button"
              onClick={() => onChangeSubTab('translated')}
              className={`h-[24px] px-2 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === 'translated' && !isDualPane
                  ? 'bg-[#9A3412] text-[#FBF9F5]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              {targetMeta.name} Reader
            </button>

            <button
              type="button"
              onClick={() => onChangeSubTab('chapters')}
              className={`h-[24px] px-2 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === 'chapters' && !isDualPane
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              Chapters
            </button>

            <button
              type="button"
              onClick={() => onChangeSubTab('converter')}
              className={`h-[24px] px-2 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === 'converter' && !isDualPane
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              Text Converter
            </button>
          </div>

          <button
            type="button"
            aria-pressed={isDualPane}
            onClick={onToggleDualPane}
            className={`h-[28px] px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isDualPane
                ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]'
            }`}
          >
            <Columns2 className="w-3 h-3" />
            <span className="hidden sm:inline">Dual Pane</span>
            <span className="sm:hidden">Dual</span>
          </button>

          <div className="inline-flex items-center gap-1 shrink-0">
            <Languages className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
            <select
              aria-label="Target world language"
              value={targetLang}
              onChange={(e) => onChangeTargetLang(e.target.value)}
              className="h-[28px] max-w-[120px] sm:max-w-[165px] px-1.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
            >
              {activeLanguages.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            aria-expanded={toolsExpanded}
            aria-controls="reader-collapsible-tools"
            onClick={() => setToolsExpanded((v) => !v)}
            className={`h-[28px] px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              toolsExpanded
                ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>Tools</span>
            <span className="hidden lg:inline text-[10px] font-mono tabular-nums text-[#78716C] dark:text-[#A8A095]">
              · {modeShortLabel}
            </span>
            <ChevronDown
              className={`w-3 h-3 transition-transform ${toolsExpanded ? 'rotate-180' : ''}`}
            />
          </button>

          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label="Toggle Light/Dark reading theme"
            className="h-[28px] w-[28px] rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] inline-flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] shrink-0 cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Collapsible Reader Tools Panel (Translation Modes, Font Scale, Library Actions, Reading Pace) */}
        {toolsExpanded && (
          <div
            id="reader-collapsible-tools"
            ref={toolsDrawerRef}
            className="mt-2.5 pt-2.5 border-t border-[#E5DEC9] dark:border-[#2E2924] grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs"
          >
            {/* Category A: Translation Mode & Readability Filters */}
            <div className="lg:col-span-6 space-y-1.5">
              <div className="text-[11px] font-medium text-[#78716C] dark:text-[#A8A095]">
                Translation Style &amp; Readability
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex flex-wrap items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeMode('free')}
                    title="Standard respectful phrasing with accurate terminology"
                    className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      translationMode === 'free'
                        ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    Free Open
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMode('tutor')}
                    title="Standard Hindi using appropriate religious & Islamic terminology"
                    className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap flex items-center gap-1 cursor-pointer transition-colors ${
                      translationMode === 'tutor'
                        ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    AI Tutor
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMode('literal')}
                    title="Strictly literal word-for-word Devanagari translation without interpretation"
                    className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap flex items-center gap-1 cursor-pointer transition-colors ${
                      translationMode === 'literal'
                        ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    <Wand2 className="w-3 h-3" />
                    AI Literal
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMode('literary')}
                    title="Matches original tone, sentence structure, emotional depth, and author's voice without simplifying meaning"
                    className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap flex items-center gap-1 cursor-pointer transition-colors ${
                      translationMode === 'literary'
                        ? 'bg-[#9A3412] text-[#FBF9F5]'
                        : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    <Feather className="w-3 h-3" />
                    Author Voice
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMode('transliterate')}
                    title="Phonetic script transliteration (any script into Devanagari or target script)"
                    className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap flex items-center gap-1 cursor-pointer transition-colors ${
                      translationMode === 'transliterate'
                        ? 'bg-[#9A3412] text-[#FBF9F5]'
                        : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    <Languages className="w-3 h-3" />
                    Transliterate
                  </button>
                </div>

                {onToggleSimpleOutput && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(simpleOutput)}
                    onClick={onToggleSimpleOutput}
                    title="Use simple, easy words suitable for children and older readers"
                    className={`h-[32px] px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      simpleOutput
                        ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    Simple &amp; Clear
                  </button>
                )}

                <button
                  type="button"
                  role="checkbox"
                  aria-checked={keepTechTerms}
                  onClick={onToggleKeepTechTerms}
                  className={`h-[32px] px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    keepTechTerms
                      ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#EA580C]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded-xs border border-current flex items-center justify-center">
                    {keepTechTerms && <Check className="w-2.5 h-2.5" />}
                  </span>
                  Keep Tech Terms
                </button>
              </div>
            </div>

            {/* Category B: Typography & Offline Book Actions */}
            <div className="lg:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#78716C] dark:text-[#A8A095]">
                <span className="font-medium">Font Size, Offline Save &amp; Batch Actions</span>
                <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                  <span>{wpm} WPM</span>
                  <span aria-hidden="true">·</span>
                  <span>~{minsLeft}m left</span>
                  <button
                    type="button"
                    onClick={() => {
                      sessionStartRef.current = Date.now();
                      setSessionWords(0);
                      setWpm(240);
                    }}
                    aria-label="Reset reading pace telemetry"
                    title="Reset reading pace"
                    className="p-0.5 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#2E2924] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div ref={fontControlRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setFontControlOpen((v) => !v)}
                    aria-expanded={fontControlOpen}
                    aria-haspopup="dialog"
                    aria-label="Adjust reader font size"
                    className={`h-[32px] px-2.5 rounded-md border text-xs font-medium font-mono tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      fontControlOpen || fontScalePercent !== DEFAULT_READER_FONT_SCALE_PERCENT
                        ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB]'
                    }`}
                  >
                    <Type className="w-3.5 h-3.5" />
                    <span>{fontScalePercent}%</span>
                  </button>

                  {fontControlOpen && (
                    <div
                      role="dialog"
                      aria-label="Reader font size controls"
                      className="absolute left-0 top-full mt-1.5 w-64 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] shadow-xl p-3 space-y-2.5 z-50 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                          Reader Font Scale
                        </span>
                        <span className="font-mono tabular-nums text-[#9A3412] dark:text-[#EA580C] font-semibold">
                          {fontScalePercent}%
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={fontScalePercent <= MIN_READER_FONT_SCALE_PERCENT}
                          onClick={() =>
                            setFontScalePercent((prev) =>
                              Math.max(MIN_READER_FONT_SCALE_PERCENT, prev - READER_FONT_SCALE_STEP)
                            )
                          }
                          aria-label="Decrease font size"
                          className="h-[30px] w-[30px] rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="range"
                          aria-label="Font scale slider"
                          min={MIN_READER_FONT_SCALE_PERCENT}
                          max={MAX_READER_FONT_SCALE_PERCENT}
                          step={5}
                          value={fontScalePercent}
                          onChange={(e) => setFontScalePercent(Number(e.target.value))}
                          className="flex-1 accent-[#9A3412] cursor-pointer"
                        />
                        <button
                          type="button"
                          disabled={fontScalePercent >= MAX_READER_FONT_SCALE_PERCENT}
                          onClick={() =>
                            setFontScalePercent((prev) =>
                              Math.min(MAX_READER_FONT_SCALE_PERCENT, prev + READER_FONT_SCALE_STEP)
                            )
                          }
                          aria-label="Increase font size"
                          className="h-[30px] w-[30px] rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {[85, 100, 125, 150].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setFontScalePercent(preset)}
                            className={`h-[26px] rounded text-[11px] font-mono tabular-nums cursor-pointer border ${
                              fontScalePercent === preset
                                ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                                : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
                            }`}
                          >
                            {preset}%
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isPending('save-book')}
                  aria-busy={isPending('save-book')}
                  onClick={() =>
                    void runLocked(
                      'save-book',
                      async () => {
                        await onSaveBookToDb();
                        setSavedFlag(true);
                        window.setTimeout(() => setSavedFlag(false), 1800);
                      },
                      { cooldownMs: 400 }
                    )
                  }
                  className="h-[32px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] disabled:opacity-60 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  {savedFlag ? 'Saved' : 'Save Book'}
                </button>

                <button
                  type="button"
                  disabled={isPending('bookmark-page')}
                  aria-pressed={isCurrentPageBookmarked}
                  onClick={() =>
                    void runLocked(
                      'bookmark-page',
                      () =>
                        onBookmarkPageOrSentence(
                          currentPageDisplay,
                          activeSentenceIndex,
                          activeSentenceText || chapter.title
                        ),
                      { cooldownMs: 400 }
                    )
                  }
                  className={`h-[32px] px-2.5 rounded-md border text-xs font-medium font-mono tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    isCurrentPageBookmarked
                      ? 'border-[#B45309] bg-[#FEF3C7]/60 dark:bg-[#2D2016] text-[#9A3412] dark:text-[#FDBA74]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] text-[#1C1917] dark:text-[#F5F2EB]'
                  }`}
                >
                  <Bookmark
                    className={`w-3.5 h-3.5 text-[#9A3412] ${
                      isCurrentPageBookmarked ? 'fill-current' : ''
                    }`}
                  />
                  {isCurrentPageBookmarked ? `Marked p.${currentPageDisplay}` : `Mark p.${currentPageDisplay}`}
                </button>

                <button
                  type="button"
                  disabled={Boolean(fullBookProgress) || isPending('translate-full-book')}
                  onClick={() =>
                    void runLocked(
                      'translate-full-book',
                      () => onTranslateFullBook(),
                      { cooldownMs: 500 }
                    )
                  }
                  className="h-[32px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] disabled:opacity-60 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-[#9A3412]" />
                  {fullBookProgress
                    ? `Translating ${fullBookProgress.current}/${fullBookProgress.total}…`
                    : 'Full PDF Fast'}
                </button>

                <button
                  type="button"
                  disabled={ocrRunning || isPending('ocr-run')}
                  onClick={() =>
                    void runLocked('ocr-run', () => handleRunOcr(), { cooldownMs: 400 })
                  }
                  className="h-[32px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] disabled:opacity-60 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  {ocrRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412]" />
                  ) : (
                    <ScanText className="w-3.5 h-3.5" />
                  )}
                  OCR Page
                </button>

                {onOpenStoreWithBook && (
                  <button
                    type="button"
                    onClick={() => onOpenStoreWithBook(book.title)}
                    title="Find and buy printed copy across Amazon, Flipkart, Meesho, or Bhasha Store"
                    className="h-[32px] px-2.5 rounded-md border border-[#9A3412]/40 bg-[#9A3412]/10 hover:bg-[#9A3412]/15 text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    Buy Printed Copy
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Compact Page & View Controls Strip (only shown during active reading) */}
      {(subTab === 'original' || subTab === 'translated' || isDualPane) && (
        <div className="relative px-2.5 sm:px-4 py-1 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#F8F5EE] dark:bg-[#1B1815] text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            {/* Quiet Unboxed Book & Progress Summary */}
            <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
              <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate max-w-[130px] sm:max-w-[220px]">
                {chapter.title}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#9A3412] dark:text-[#EA580C] font-semibold shrink-0">
                {pctRead}%
              </span>
              {ocrMessage && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#9A3412] dark:text-[#FDBA74] truncate max-w-[200px]">
                    {ocrMessage}
                  </span>
                </>
              )}
            </div>

            {/* Center Page Navigator < [page] / total > + Scrubber */}
            <div className="flex items-center gap-1.5 font-mono tabular-nums">
              <button
                type="button"
                disabled={currentPageDisplay <= 1}
                onClick={() => {
                  if (book.rawPdfBlob) {
                    navigateToPdfPage(Math.max(1, pdfPage - pdfStepSize));
                  } else {
                    onSelectChapter(Math.max(0, chapterIndex - 1));
                  }
                }}
                aria-label="Previous page"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commitPageJump(pageInput, { blur: true, restoreIfEmpty: true });
                }}
                className="inline-flex items-center m-0"
              >
                <input
                  ref={pageInputRef}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9\u0966-\u096F\u0660-\u0669\u06F0-\u06F9]*"
                  enterKeyHint="go"
                  aria-label="Current page number"
                  value={pageInput}
                  onFocus={(e) => {
                    isEditingPageRef.current = true;
                    justFocusedPageInputRef.current = true;
                    const el = e.currentTarget;
                    el.select();
                    window.requestAnimationFrame(() => {
                      if (document.activeElement === el) {
                        try {
                          el.select();
                        } catch {
                          // ignore mobile WebView selection quirks
                        }
                      }
                    });
                  }}
                  onMouseUp={(e) => {
                    if (justFocusedPageInputRef.current) {
                      e.preventDefault();
                      justFocusedPageInputRef.current = false;
                      try {
                        e.currentTarget.select();
                      } catch {
                        // ignore
                      }
                    }
                  }}
                  onChange={(e) => {
                    justFocusedPageInputRef.current = false;
                    const nextVal = e.target.value;
                    setPageInput(nextVal);
                    cancelPageJumpTimer();
                    const normalized = normalizeLocalizedDigits(nextVal).trim();
                    if (normalized.length > 0) {
                      pageJumpTimerRef.current = window.setTimeout(() => {
                        pageJumpTimerRef.current = null;
                        commitPageJump(nextVal, {
                          blur: false,
                          restoreIfEmpty: false,
                          allowZeroClamp: false,
                        });
                      }, 550);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.code === 'NumpadEnter' || e.keyCode === 13) {
                      e.preventDefault();
                      commitPageJump(e.currentTarget.value, { blur: true, restoreIfEmpty: true });
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelPageJumpTimer();
                      isEditingPageRef.current = false;
                      setPageInput(String(currentPageDisplay));
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    justFocusedPageInputRef.current = false;
                    isEditingPageRef.current = false;
                    commitPageJump(e.currentTarget.value, { blur: false, restoreIfEmpty: true });
                  }}
                  className="w-11 h-[26px] text-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs"
                />
                <button type="submit" tabIndex={-1} aria-hidden="true" className="sr-only">
                  Go
                </button>
              </form>
              <span className="text-[#57534E] dark:text-[#B8B0A4] text-[11px]">
                / {totalPagesDisplay}
              </span>

              <button
                type="button"
                disabled={currentPageDisplay >= totalPagesDisplay}
                onClick={() => {
                  if (book.rawPdfBlob) {
                    navigateToPdfPage(Math.min(effectivePdfTotalPages, pdfPage + pdfStepSize));
                  } else {
                    onSelectChapter(Math.min(totalChapters - 1, chapterIndex + 1));
                  }
                }}
                aria-label="Next page"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              {book.rawPdfBlob && effectivePdfTotalPages > 2 && (
                <input
                  type="range"
                  aria-label="Quick PDF page scrubber"
                  min={1}
                  max={effectivePdfTotalPages}
                  value={pdfPage}
                  onChange={(e) => navigateToPdfPage(Number(e.target.value))}
                  className="hidden sm:block w-24 lg:w-36 h-1.5 ml-2 accent-[#9A3412] cursor-pointer"
                />
              )}
            </div>

            {/* Right Layout Mode, Fit-Width, Zoom, & Quick OCR */}
            <div className="flex items-center gap-1.5 shrink-0">
              {book.rawPdfBlob && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (isPdfGeometryLocked) {
                        setPdfFitWidth(false);
                        onNotify?.(
                          'Strict layout override active — PDF page width is locked to exact document geometry.',
                          'info'
                        );
                        return;
                      }
                      setPdfFitWidth((v) => !v);
                    }}
                    title="Exact PDF spatial layout width (responsive fit-width bypassed)"
                    className={`h-[26px] px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                      effectivePdfFitWidth
                        ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span className="hidden sm:inline">Fit</span>
                  </button>

                  <div className="inline-flex items-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-0.5">
                    <button
                      type="button"
                      disabled={zoomPercent <= 70}
                      onClick={() => setZoomPercent((z) => Math.max(70, z - 10))}
                      aria-label="Zoom out PDF"
                      className="h-[20px] w-[20px] rounded flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ZoomOut className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomPercent(115)}
                      title="Reset PDF zoom to 115%"
                      className="px-1.5 text-[11px] font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                    >
                      {zoomPercent}%
                    </button>
                    <button
                      type="button"
                      disabled={zoomPercent >= 200}
                      onClick={() => setZoomPercent((z) => Math.min(200, z + 10))}
                      aria-label="Zoom in PDF"
                      className="h-[20px] w-[20px] rounded flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ZoomIn className="w-3 h-3" />
                    </button>
                  </div>
                </>
              )}

              {book.rawPdfBlob && (subTab === 'translated' || isDualPane) && (
                <button
                  type="button"
                  onClick={() => {
                    if (isPdfGeometryLocked) {
                      setPreservePdfLayout(true);
                      onNotify?.(
                        'Original PDF spatial layout & column geometry are locked in Hindi Reader.',
                        'info'
                      );
                      return;
                    }
                    setPreservePdfLayout((v) => !v);
                  }}
                  title="Preserve original PDF column structure & spatial alignment (Text View disabled for PDFs)"
                  className={`h-[26px] px-2 rounded border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                    effectivePreservePdfLayout
                      ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#EA580C]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  {effectivePreservePdfLayout ? <Layers className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                  {effectivePreservePdfLayout ? 'PDF Layout' : 'Text View'}
                </button>
              )}

              <button
                type="button"
                disabled={ocrRunning || isPending('ocr-run')}
                onClick={() =>
                  void runLocked('ocr-run', () => handleRunOcr(), { cooldownMs: 400 })
                }
                title="Extract text on current page via OCR"
                className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#EBE6DF] text-[11px] font-medium items-center gap-1 cursor-pointer whitespace-nowrap hidden sm:inline-flex disabled:opacity-50"
              >
                {ocrRunning ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#9A3412]" />
                ) : (
                  <ScanText className="w-3 h-3" />
                )}
                OCR
              </button>
            </div>
          </div>

          {/* Hairline reading progress indicator */}
          <div
            aria-hidden="true"
            className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#E5DEC9]/60 dark:bg-[#2E2924]"
          >
            <div
              className="h-full bg-[#9A3412] dark:bg-[#EA580C] transition-[width] duration-200"
              style={{ width: `${pctRead}%` }}
            />
          </div>
        </div>
      )}

      {/* Decoupled Content Sub-Views: kept mounted via CSS visibility so mode switches never unmount PDF canvases */}
      <div ref={tabStageRef} className="bb-chapter-stage">
        {subTab === 'converter' && (
          <div className="block">
            <ErrorBoundary
              scope="Text Converter"
              compact
              resetKeys={[book.id, targetLang]}
              onReset={() => onChangeSubTab('original')}
            >
              <React.Suspense
                fallback={
                  <div className="mx-auto max-w-4xl px-4 py-12 flex items-center justify-center text-sm text-[#78716C]">
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Loading converter…
                  </div>
                }
              >
                <TextConverterView
                  targetLang={targetLang}
                  onChangeTargetLang={onChangeTargetLang}
                  translationMode={translationMode}
                  onChangeMode={onChangeMode}
                  keepTechTerms={keepTechTerms}
                  simpleOutput={Boolean(simpleOutput)}
                  onToggleSimpleOutput={onToggleSimpleOutput}
                  persona={voicePersona}
                  studioCategory={studioCategory}
                  studioTone={studioTone}
                  autoTone={autoTone}
                  rate={voiceRate}
                  pitch={voicePitch}
                  volume={voiceVolume}
                  onSaveAsBook={onSaveConvertedAsBook}
                  onNotify={onNotify}
                />
              </React.Suspense>
            </ErrorBoundary>
          </div>
        )}

        <div className={subTab === 'chapters' ? 'block' : 'hidden'}>
          <ErrorBoundary
            scope="Chapters List"
            compact
            resetKeys={[book.id, totalChapters]}
            onReset={() => onChangeSubTab('original')}
          >
            <section className="px-4 sm:px-6 pt-5 pb-14 space-y-2.5 max-w-2xl mx-auto">
              <div className="flex items-center justify-between pb-3 border-b border-[#D6CEBE] dark:border-[#3A342E]">
                <h2 className="font-serif text-xl font-semibold">
                  Table of Contents ({totalChapters} chapters · {totalPagesDisplay} pages)
                </h2>
                <span className="text-xs text-[#57534E] font-mono tabular-nums">
                  {book.totalWords.toLocaleString()} words total
                </span>
              </div>
              {book.chapters.map((ch) => (
                <div
                  key={ch.index}
                  className={`p-3 rounded-lg border flex items-center justify-between gap-3 transition-colors ${
                    ch.index === chapterIndex
                      ? 'border-[#9A3412] bg-[#F3EFE6] dark:bg-[#201D1A]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectChapter(ch.index);
                      onChangeSubTab(lastReadingSubTab);
                      document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="font-serif text-sm font-semibold truncate">{ch.title}</div>
                    <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] font-mono tabular-nums mt-0.5">
                      Chapter {ch.index + 1} · {ch.wordCount.toLocaleString()} words
                      {ch.startPage
                        ? ch.endPage && ch.endPage > ch.startPage
                          ? ` · p. ${ch.startPage}–${ch.endPage}`
                          : ` · p. ${ch.startPage}`
                        : ''}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudioPlayback();
                      onListenChapter(ch.index);
                      onChangeSubTab('original');
                    }}
                    className="h-[34px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Headphones className="w-3.5 h-3.5" />
                    Listen
                  </button>
                </div>
              ))}
            </section>
          </ErrorBoundary>
        </div>

        {(() => {
          const isReadingModeVisible = subTab === 'original' || subTab === 'translated' || isDualPane;
          const showOriginalPane = isDualPane || subTab === 'original';
          const showTranslatedPane = isDualPane || subTab === 'translated';

          const listenTargetFooter = (
            <div className="px-3.5 py-2.5 border-t border-[#D6CEBE] dark:border-[#3A342E] bg-[#F8F5EE] dark:bg-[#23201C] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={
                  preparingTargetAudio ||
                  (!book.rawPdfBlob &&
                    activeSourceParagraphs.length === 0 &&
                    translatedModel.flatSentences.length === 0)
                }
                onClick={handleListenTargetLanguage}
                className="h-[38px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-xs font-semibold flex items-center gap-2 whitespace-nowrap shadow-xs cursor-pointer transition-colors"
              >
                {preparingTargetAudio ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Headphones className="w-4 h-4" />
                )}
                {preparingTargetAudio
                  ? `Preparing ${targetMeta.shortLabel}…`
                  : `Listen ${targetMeta.shortLabel}`}
              </button>

              {transError && (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs text-[#9A3412] dark:text-[#EA580C]">{transError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setTransError(null);
                      setTransRetryTick((t) => t + 1);
                      if (!isDualPane) onChangeSubTab('translated');
                    }}
                    className="h-[30px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] text-xs font-medium cursor-pointer whitespace-nowrap"
                  >
                    Retry Translation
                  </button>
                </div>
              )}
            </div>
          );

          const originalPaneCard = (
            <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#1E1B18] overflow-hidden min-w-0 flex flex-col">
              <div className="px-3 py-1.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F8F5EE] dark:bg-[#23201C] flex flex-wrap items-center justify-between gap-1.5">
                <div className="min-w-0 flex items-center gap-2">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-[#57534E] dark:text-[#B8B0A4] shrink-0">
                    {pageHasNoEmbeddedText ? 'Scanned Page' : 'Original Document'}
                  </span>
                  <span className="text-[11px] font-serif font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                    {book.title} · p.{currentPageDisplay}/{totalPagesDisplay}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (editingOriginal) {
                        setEditingOriginal(false);
                      } else {
                        const initialDraft = activeSourceParagraphs.join('\n\n');
                        originalPreEditRef.current = initialDraft;
                        setOriginalDraft(initialDraft);
                        setEditingOriginal(true);
                      }
                    }}
                    title="Edit extracted page text live (updates offline cache & audio queue)"
                    className={`h-[26px] px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                      editingOriginal
                        ? 'bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'text-[#78716C] dark:text-[#A8A095] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:bg-[#EBE6DF]/60 dark:hover:bg-[#2A2622]/60'
                    }`}
                  >
                    <Pencil className="w-3 h-3 opacity-80" />
                    {editingOriginal ? 'Editing Source' : 'Edit Text'}
                  </button>
                  <button
                    type="button"
                    disabled={originalModel.flatSentences.length === 0}
                    onClick={() => {
                      unlockAudioPlayback();
                      onClickOriginalSentence(0, originalModel.flatSentences);
                    }}
                    className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] disabled:opacity-45 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <Headphones className="w-3 h-3 text-[#9A3412]" />
                    Listen Original
                  </button>
                </div>
              </div>

              {book.rawPdfBlob && pageHasNoEmbeddedText && (
                <div className="px-3.5 py-2.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF5EA] dark:bg-[#26211B] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#57534E] dark:text-[#D6CFC4]">
                    Scanned PDF page (no embedded text). Extract text via OCR or convert directly into {targetMeta.name}.
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={ocrRunning}
                      onClick={() => handleRunOcr()}
                      className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] disabled:opacity-50 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      {ocrRunning ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#9A3412]" />
                      ) : (
                        <ScanText className="w-3 h-3 text-[#9A3412]" />
                      )}
                      OCR Extract
                    </button>
                    <button
                      type="button"
                      disabled={ocrRunning}
                      onClick={() => handleRunOcr({ convertToTarget: true })}
                      className="h-[28px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[11px] font-medium text-[#FBF9F5] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Languages className="w-3 h-3" />
                      OCR &amp; Convert → {targetMeta.shortLabel}
                    </button>
                  </div>
                </div>
              )}

              {book.rawPdfBlob && isPlaying && !isTranslatedAudio && activeSentenceText && (
                <div className="px-3.5 py-2 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#FEF7EC] dark:bg-[#241E17] flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#9A3412] dark:text-[#EA580C] font-semibold mr-2">
                      Reading p.{currentPageDisplay} · {activeSentenceIndex + 1}/{Math.max(1, originalModel.flatSentences.length)}
                    </span>
                    <span className="font-serif text-[#1C1917] dark:text-[#F5F2EB]">
                      {activeSentenceText}
                    </span>
                  </div>
                </div>
              )}

              {book.rawPdfBlob && editingOriginal && (
                <div className="px-4 py-3 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#FDFBF7] dark:bg-[#191613] space-y-3">
                  <div className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                    Live text correction — edits immediately update your offline IndexedDB library and audio queue.
                  </div>
                  <textarea
                    rows={8}
                    value={originalDraft}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setOriginalDraft(nextVal);
                      const liveParas = nextVal
                        .split(/\n{2,}/)
                        .map((p) => p.replace(/\s+/g, ' ').trim())
                        .filter(Boolean);
                      if (liveParas.length === 0) return;
                      setDynamicPageParas(liveParas);
                      setProbedNoEmbeddedText(false);
                      if (originalLiveTimerRef.current !== null) {
                        window.clearTimeout(originalLiveTimerRef.current);
                      }
                      originalLiveTimerRef.current = window.setTimeout(() => {
                        originalLiveTimerRef.current = null;
                        void onApplyOcrText(currentPageDisplay, nextVal.trim(), { silent: true });
                      }, 220);
                    }}
                    style={{ fontSize: `${readerFontPx(15)}px` }}
                    dir={
                      isRtlLanguageOrText(book.language, activeSourceParagraphs[0])
                        ? 'rtl'
                        : 'ltr'
                    }
                    className="w-full p-3.5 rounded-md border border-[#B45309]/50 bg-[#FBF9F5] dark:bg-[#161412] font-serif leading-[1.82] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        if (originalLiveTimerRef.current !== null) {
                          window.clearTimeout(originalLiveTimerRef.current);
                          originalLiveTimerRef.current = null;
                        }
                        const clean = originalDraft.trim();
                        if (!clean) return;
                        const paras = clean
                          .split(/\n{2,}/)
                          .map((p) => p.replace(/\s+/g, ' ').trim())
                          .filter(Boolean);
                        setDynamicPageParas(paras);
                        setProbedNoEmbeddedText(false);
                        await onApplyOcrText(currentPageDisplay, clean, { silent: false });
                        originalPreEditRef.current = null;
                        setEditingOriginal(false);
                        setTranslatedParas([]);
                      }}
                      className="h-[40px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save OCR Text
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (originalLiveTimerRef.current !== null) {
                          window.clearTimeout(originalLiveTimerRef.current);
                          originalLiveTimerRef.current = null;
                        }
                        if (originalPreEditRef.current) {
                          const prevParas = originalPreEditRef.current
                            .split(/\n{2,}/)
                            .map((p) => p.replace(/\s+/g, ' ').trim())
                            .filter(Boolean);
                          setDynamicPageParas(prevParas);
                          void onApplyOcrText(currentPageDisplay, originalPreEditRef.current, { silent: true });
                        }
                        originalPreEditRef.current = null;
                        setEditingOriginal(false);
                      }}
                      className="h-[40px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="p-3 sm:p-4 space-y-4 bb-page-stage">
                <div ref={origCurlOverlayRef} aria-hidden="true" className="bb-curl-overlay" />
                {book.rawPdfBlob ? (
                  <div ref={origPdfStageRef} className="flex flex-col items-center gap-5">
                    {visibleOriginalPdfPages.map((pgNum) => (
                      <div key={`${book.id}-${pgNum}`} className="w-full flex flex-col items-center gap-1.5">
                        <ErrorBoundary
                          scope="Original PDF Viewer"
                          compact
                          resetKeys={[book.id, pgNum, zoomPercent, pdfFitWidth, canvasRetryNonce]}
                          onReset={() => setCanvasRetryNonce((n) => n + 1)}
                          secondaryActionLabel="Switch to Text View"
                          onSecondaryAction={() => {
                            setPreservePdfLayout(false);
                            onChangeSubTab('translated');
                          }}
                        >
                          <PdfPageCanvas
                            pdfBlob={book.rawPdfBlob!}
                            pageNumber={pgNum}
                            zoomPercent={zoomPercent}
                            fitWidth={effectivePdfFitWidth}
                            bypassResponsiveReflow={true}
                            isActive={Boolean(isActive) && showOriginalPane}
                            fontScaleMultiplier={fontScaleMultiplier}
                            prefetchStepSize={1}
                            enablePrefetch={pgNum === pdfPage}
                            onSwitchToTextView={() => {
                              setPreservePdfLayout(false);
                              onChangeSubTab('translated');
                            }}
                            onCanvasReady={
                              pgNum === pdfPage
                                ? (canvas) => {
                                    pdfCanvasRef.current = canvas;
                                  }
                                : undefined
                            }
                            onTotalPages={pgNum === pdfPage ? handleReportPdfTotalPages : undefined}
                          />
                        </ErrorBoundary>
                      </div>
                    ))}
                  </div>
                ) : (
                  <ErrorBoundary
                    scope="Original Text View"
                    compact
                    resetKeys={[book.id, chapterIndex, editingOriginal]}
                    onReset={() => setEditingOriginal(false)}
                  >
                    <div
                      ref={origPaperRef}
                      className="rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FDFBF7] dark:bg-[#191613] shadow-sm px-5 sm:px-7 py-6 space-y-4"
                    >
                      <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-[#78716C] border-b border-[#E5DEC9] dark:border-[#2E2924] pb-2">
                        <span className="truncate max-w-[65%]">{book.title}</span>
                        <span className="truncate">{book.author}</span>
                      </div>
                      <h3 className="font-serif text-lg font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                        {chapter.title}
                      </h3>

                      {editingOriginal ? (
                        <div className="space-y-3">
                          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                            Live text correction — edits immediately update your offline IndexedDB library and TTS audio queue.
                          </p>
                          <textarea
                            rows={9}
                            value={originalDraft}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setOriginalDraft(nextVal);
                              const clean = nextVal.trim();
                              if (!clean) return;
                              if (originalLiveTimerRef.current !== null) {
                                window.clearTimeout(originalLiveTimerRef.current);
                              }
                              originalLiveTimerRef.current = window.setTimeout(() => {
                                originalLiveTimerRef.current = null;
                                void onApplyOcrText(currentPageDisplay, clean, { silent: true });
                              }, 220);
                            }}
                            style={{ fontSize: `${readerFontPx(16)}px` }}
                            dir={
                              isRtlLanguageOrText(book.language, activeSourceParagraphs[0])
                                ? 'rtl'
                                : 'ltr'
                            }
                            className="w-full p-3.5 rounded-md border border-[#B45309]/50 bg-[#FBF9F5] dark:bg-[#161412] font-serif leading-[1.85] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                if (originalLiveTimerRef.current !== null) {
                                  window.clearTimeout(originalLiveTimerRef.current);
                                  originalLiveTimerRef.current = null;
                                }
                                const clean = originalDraft.trim();
                                if (!clean) return;
                                await onApplyOcrText(currentPageDisplay, clean, { silent: false });
                                originalPreEditRef.current = null;
                                setEditingOriginal(false);
                                setTranslatedParas([]);
                              }}
                              className="h-[40px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save Changes
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (originalLiveTimerRef.current !== null) {
                                  window.clearTimeout(originalLiveTimerRef.current);
                                  originalLiveTimerRef.current = null;
                                }
                                if (originalPreEditRef.current) {
                                  void onApplyOcrText(currentPageDisplay, originalPreEditRef.current, { silent: true });
                                }
                                originalPreEditRef.current = null;
                                setEditingOriginal(false);
                              }}
                              className="h-[40px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : originalModel.paragraphSentences.length === 0 ? (
                        <div className="py-8 text-center space-y-2.5 border border-dashed border-[#E5DEC9] dark:border-[#2E2924] rounded bg-[#FBF9F5] dark:bg-[#161412]">
                          <p className="text-sm font-serif font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                            Source Text Preview
                          </p>
                          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                            No paragraphs are stored on this page yet. Add or paste text below to read and translate.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setOriginalDraft('');
                              setEditingOriginal(true);
                            }}
                            className="h-[32px] px-3 rounded bg-[#9A3412] text-[#FBF9F5] text-xs font-medium cursor-pointer"
                          >
                            Edit Source Text
                          </button>
                        </div>
                      ) : (
                        <div
                          style={{ fontSize: `${readerFontPx(16)}px` }}
                          dir={
                            isRtlLanguageOrText(book.language, activeSourceParagraphs[0])
                              ? 'rtl'
                              : 'ltr'
                          }
                          className={`font-serif ${textScale === 'normal' ? 'leading-[1.78]' : 'leading-[1.95]'} space-y-3.5 select-text`}
                        >
                          {originalModel.paragraphSentences.map((para) => {
                            const hasColumnAlignment = para.lines.some(
                              (line) =>
                                line.indent.length >= 2 ||
                                line.items.some((sent) => / {2,}|\t|\|/.test(sent.text))
                            );
                            const paragraphNode = (
                              <p
                                key={para.paraIndex}
                                className={
                                  hasColumnAlignment
                                    ? 'whitespace-pre min-w-max'
                                    : 'whitespace-pre-wrap'
                                }
                              >
                                {para.lines.map((line, lIdx) => (
                                  <React.Fragment key={lIdx}>
                                    {lIdx > 0 && <br />}
                                    {line.indent}
                                    {line.items.map((sent) => {
                                      const isActive = !isTranslatedAudio && sent.index === activeSentenceIndex;
                                      return (
                                        <span
                                          key={sent.index}
                                          ref={isActive ? activeSentRef : undefined}
                                          title="Click to read aloud from this segment"
                                          onClick={() => {
                                            if ((window.getSelection()?.toString().trim() || '').length >= 2) {
                                              return;
                                            }
                                            cancelContinuation();
                                            onClickOriginalSentence(sent.index, originalModel.flatSentences);
                                          }}
                                          className={`bb-sentence ${isActive ? 'bb-sentence-active' : ''}`}
                                        >
                                          {sent.text}{' '}
                                        </span>
                                      );
                                    })}
                                  </React.Fragment>
                                ))}
                              </p>
                            );
                            return hasColumnAlignment ? (
                              <div key={para.paraIndex} className="w-full overflow-x-auto">
                                {paragraphNode}
                              </div>
                            ) : (
                              paragraphNode
                            );
                          })}
                        </div>
                      )}
                      <div className="pt-3 border-t border-[#E5DEC9] dark:border-[#2E2924] text-center font-mono text-[11px] text-[#78716C] tabular-nums">
                        Page {currentPageDisplay} of {totalPagesDisplay}
                      </div>
                    </div>
                  </ErrorBoundary>
                )}
              </div>
              {!isDualPane && listenTargetFooter}
            </div>
          );

          const translatedPaneCard = (
            <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#1E1B18] overflow-hidden min-w-0 flex flex-col">
              <div className="px-3 py-1.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F8F5EE] dark:bg-[#23201C] flex flex-wrap items-center justify-between gap-1.5">
                <div className="min-w-0 flex items-center gap-2">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#EA580C] shrink-0">
                    {targetMeta.shortLabel} Reader
                  </span>
                  <span className="text-[11px] font-serif font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                    {book.title} · p.{currentPageDisplay}/{totalPagesDisplay}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1 shrink-0">
                  {book.rawPdfBlob && (
                    <button
                      type="button"
                      disabled={ocrRunning}
                      onClick={() => handleRunOcr({ convertToTarget: true })}
                      title={`Run OCR & convert this page into ${targetMeta.name}`}
                      className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] disabled:opacity-50 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      {ocrRunning ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#9A3412]" />
                      ) : (
                        <ScanText className="w-3 h-3 text-[#9A3412]" />
                      )}
                      OCR
                    </button>
                  )}
                  {book.rawPdfBlob && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowTranslationOverlay((v) => {
                          const next = !v;
                          if (next) setPreservePdfLayout(true);
                          return next;
                        });
                      }}
                      title="Toggle dynamic OCR/translated text overlay cleanly over scan bounding boxes"
                      className={`h-[26px] px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                        showTranslationOverlay && effectivePreservePdfLayout
                          ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                          : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#44403C] dark:text-[#D6CEBE]'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      {showTranslationOverlay && effectivePreservePdfLayout ? 'Overlay On' : 'Raw Scan'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={translatedParas.length === 0 && !editingTranslated}
                    onClick={() => {
                      if (editingTranslated) {
                        setEditingTranslated(false);
                      } else {
                        translatedPreEditRef.current = [...translatedParas];
                        setTranslatedDraft(translatedParas.join('\n\n'));
                        setEditingTranslated(true);
                      }
                    }}
                    title="Edit translated text live (updates overlay, IndexedDB & audio queue)"
                    className={`h-[26px] px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-45 transition-colors ${
                      editingTranslated
                        ? 'bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'text-[#78716C] dark:text-[#A8A095] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:bg-[#EBE6DF]/60 dark:hover:bg-[#2A2622]/60'
                    }`}
                  >
                    <Pencil className="w-3 h-3 opacity-80" />
                    {editingTranslated ? 'Editing' : 'Edit Text'}
                  </button>
                </div>
              </div>

              {editingTranslated && (
                <div className="px-4 py-3 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#FDFBF7] dark:bg-[#191613] space-y-3">
                  <div className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                    Live text correction — edits immediately update bounding-box overlay, IndexedDB cache, and TTS audio queue.
                  </div>
                  <textarea
                    rows={8}
                    value={translatedDraft}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setTranslatedDraft(nextVal);
                      const editedParas = nextVal
                        .split(/\n{2,}/)
                        .map((p) => p.trim())
                        .filter(Boolean);
                      if (editedParas.length === 0) return;
                      setTranslatedParas(editedParas);
                      if (book?.rawPdfBlob) {
                        const ovKey = makeOverlayCacheKey(
                          book.rawPdfBlob,
                          pdfPage,
                          zoomPercent,
                          targetLang,
                          translationMode,
                          keepTechTerms,
                          Boolean(simpleOutput)
                        );
                        updateCachedPageOverlayParagraphs(ovKey, editedParas);
                      }
                      if (translatedLiveTimerRef.current !== null) {
                        window.clearTimeout(translatedLiveTimerRef.current);
                      }
                      translatedLiveTimerRef.current = window.setTimeout(() => {
                        translatedLiveTimerRef.current = null;
                        onCacheChapterTranslation(cacheKey, editedParas);
                        const rebuilt = buildSegmentedParagraphModel(editedParas, targetLang).flatSentences;
                        if (rebuilt.length > 0) {
                          onSyncTranslatedView?.(rebuilt, true, true);
                        }
                      }, 220);
                    }}
                    dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                    style={{ fontSize: `${readerFontPx(16)}px` }}
                    className="w-full p-3.5 rounded-md border border-[#B45309]/50 bg-[#FBF9F5] dark:bg-[#161412] font-serif leading-[1.85] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (translatedLiveTimerRef.current !== null) {
                          window.clearTimeout(translatedLiveTimerRef.current);
                          translatedLiveTimerRef.current = null;
                        }
                        const editedParas = translatedDraft
                          .split(/\n{2,}/)
                          .map((p) => p.trim())
                          .filter(Boolean);
                        if (editedParas.length === 0) return;
                        setTranslatedParas(editedParas);
                        if (book?.rawPdfBlob) {
                          const ovKey = makeOverlayCacheKey(
                            book.rawPdfBlob,
                            pdfPage,
                            zoomPercent,
                            targetLang,
                            translationMode,
                            keepTechTerms,
                            Boolean(simpleOutput)
                          );
                          updateCachedPageOverlayParagraphs(ovKey, editedParas);
                        }
                        onCacheChapterTranslation(cacheKey, editedParas);
                        const rebuilt = buildSegmentedParagraphModel(editedParas, targetLang).flatSentences;
                        if (rebuilt.length > 0) {
                          onSyncTranslatedView?.(rebuilt, true, true);
                        }
                        translatedPreEditRef.current = null;
                        setEditingTranslated(false);
                      }}
                      className="h-[40px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save Changes
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (translatedLiveTimerRef.current !== null) {
                          window.clearTimeout(translatedLiveTimerRef.current);
                          translatedLiveTimerRef.current = null;
                        }
                        if (translatedPreEditRef.current && translatedPreEditRef.current.length > 0) {
                          const prevParas = translatedPreEditRef.current;
                          setTranslatedParas(prevParas);
                          if (book?.rawPdfBlob) {
                            const ovKey = makeOverlayCacheKey(
                              book.rawPdfBlob,
                              pdfPage,
                              zoomPercent,
                              targetLang,
                              translationMode,
                              keepTechTerms,
                              Boolean(simpleOutput)
                            );
                            updateCachedPageOverlayParagraphs(ovKey, prevParas);
                          }
                          onCacheChapterTranslation(cacheKey, prevParas);
                          const rebuilt = buildSegmentedParagraphModel(prevParas, targetLang).flatSentences;
                          if (rebuilt.length > 0) {
                            onSyncTranslatedView?.(rebuilt, true, true);
                          }
                        }
                        translatedPreEditRef.current = null;
                        setEditingTranslated(false);
                      }}
                      className="h-[40px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {autoAdvancingPage !== null && (
                <div className="px-4 py-2 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#9A3412]/10 flex items-center gap-2 text-xs text-[#9A3412] dark:text-[#EA580C]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Loading Page {autoAdvancingPage} for continuous playback…</span>
                </div>
              )}

              {translating && (
                <div className="px-4 py-2 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#F8F5EE]/70 dark:bg-[#1E1B18] flex items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412] shrink-0" />
                  <div className="flex-1 h-1.5 bg-[#EBE6DF] dark:bg-[#2E2924] rounded-full overflow-hidden">
                    <div className="h-full bg-[#9A3412] transition-all" style={{ width: `${transPct}%` }} />
                  </div>
                  <span className="font-mono tabular-nums">{transPct}%</span>
                </div>
              )}

              {!translating && transError && (
                <div className="px-4 py-2.5 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#9A3412]/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#9A3412] dark:text-[#FDBA74]">{transError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTransError(null);
                      setTransRetryTick((t) => t + 1);
                    }}
                    className="h-[30px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Retry {targetMeta.shortLabel} Translation
                  </button>
                </div>
              )}

              <div className="p-3 sm:p-4 space-y-4 bb-page-stage">
                <div ref={transCurlOverlayRef} aria-hidden="true" className="bb-curl-overlay" />

                {book.rawPdfBlob && (
                  <div
                    ref={transPdfStageRef}
                    className={
                      effectivePreservePdfLayout
                        ? 'w-full min-w-0 bb-translation-bound block'
                        : 'hidden'
                    }
                  >
                    <ErrorBoundary
                      scope="Translated PDF Viewer"
                      compact
                      resetKeys={[
                        book.id,
                        pdfPage,
                        zoomPercent,
                        pdfFitWidth,
                        targetLang,
                        translationMode,
                        canvasRetryNonce,
                      ]}
                      onReset={() => setCanvasRetryNonce((n) => n + 1)}
                    >
                      <PdfPageCanvas
                        pdfBlob={book.rawPdfBlob}
                        pageNumber={pdfPage}
                        zoomPercent={zoomPercent}
                        fitWidth={effectivePdfFitWidth}
                        bypassResponsiveReflow={true}
                        isActive={Boolean(isActive) && showTranslatedPane && effectivePreservePdfLayout}
                        fontScaleMultiplier={fontScaleMultiplier}
                        sourceLang={book.language}
                        ocrLang={resolveEffectiveOcrLang(
                          scriptFilter,
                          book.language,
                          translationMode,
                          targetMeta.ocrLang
                        )}
                        translateToLang={targetLang}
                        showOverlay={showTranslationOverlay}
                        translationMode={translationMode}
                        keepTechTerms={keepTechTerms}
                        simpleOutput={Boolean(simpleOutput)}
                        ocrRefreshNonce={ocrRefreshNonce}
                        customTranslatedParagraphs={
                          editingTranslated
                            ? translatedParas
                            : translatedCache[cacheKey]?.length
                              ? translatedCache[cacheKey]
                              : undefined
                        }
                        isCustomTranslationEdited={editingTranslated}
                        activeSegmentIndex={isTranslatedAudio ? activeSentenceIndex : -1}
                        activeWordTokenIndex={activeWordTokenIndex}
                        isPlaying={isPlaying}
                        onSegmentClick={(flat, startIdx) => {
                          cancelContinuation();
                          unlockAudioPlayback();
                          onListenTranslated(flat, startIdx);
                        }}
                        onTotalPages={handleReportPdfTotalPages}
                        onWordLookup={onWordLookup}
                        onPageTextExtracted={(pgNum, sourceParas, transParas) => {
                          if (pgNum !== pdfPage) return;
                          const extractedKey = `${book.id}::${isPageSyncedDual ? `page-${pgNum}` : chapterIndex}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`;
                          if (sourceParas.length > 0) {
                            setDynamicPageParas(sourceParas);
                            const pageKey = `${book.id}::${pgNum}`;
                            const existingPre = (book.pageParagraphs?.[pgNum - 1] || []).filter(
                              (p) => p.trim().length > 0
                            );
                            if (existingPre.length === 0 && !appliedOcrPagesRef.current.has(pageKey)) {
                              appliedOcrPagesRef.current.add(pageKey);
                              onApplyOcrText(pgNum, sourceParas.join('\n\n'), { silent: true });
                              setProbedNoEmbeddedText(false);
                            }
                          }
                          if (
                            transParas.length > 0 &&
                            !editingTranslated &&
                            (!translatedCache[extractedKey]?.length || translatedParas.length === 0)
                          ) {
                            setTranslatedParas(transParas, extractedKey);
                            onCacheChapterTranslation(extractedKey, transParas);
                          }
                        }}
                      />
                    </ErrorBoundary>
                  </div>
                )}

                <div className={!book.rawPdfBlob || !effectivePreservePdfLayout ? 'block' : 'hidden'}>
                  <ErrorBoundary
                    scope="Translated Text View"
                    compact
                    resetKeys={[book.id, pdfPage, targetLang, translationMode, transRetryTick]}
                    onReset={() => setTransRetryTick((t) => t + 1)}
                  >
                    <div
                      ref={transPaperRef}
                      className="rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FDFBF7] dark:bg-[#191613] shadow-sm px-5 sm:px-7 py-6 space-y-4 min-w-0 bb-translation-bound"
                    >
                      <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-[#78716C] border-b border-[#E5DEC9] dark:border-[#2E2924] pb-2">
                        <span className="truncate max-w-full">
                          {book.title} ({targetMeta.shortLabel}) · Text View
                        </span>
                      </div>

                      <div
                        style={{ fontSize: `${readerFontPx(16)}px` }}
                        dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                        className={`font-serif ${textScale === 'normal' ? 'leading-[1.82]' : 'leading-[1.98]'} space-y-4 select-text min-w-0 bb-translation-bound`}
                      >
                        {translatedModel.byParagraph.length === 0 && !translating ? (
                          <div className="py-8 px-4 text-center space-y-3 border border-dashed border-[#E5DEC9] dark:border-[#2E2924] rounded bg-[#FBF9F5] dark:bg-[#161412]" dir="ltr">
                            <p className="text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                              {pageHasNoEmbeddedText
                                ? 'Scanned PDF Page Detected'
                                : `Ready to Render ${targetMeta.name} Text View`}
                            </p>
                            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] max-w-md mx-auto">
                              {pageHasNoEmbeddedText
                                ? `This page has no embedded text layer. Convert it into ${targetMeta.name} using OCR or switch back to PDF layout.`
                                : transError ||
                                  `Tap Retry Translation to load ${targetMeta.name} text for this page, or add/edit text manually.`}
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              {book.rawPdfBlob && pageHasNoEmbeddedText && (
                                <>
                                  <button
                                    type="button"
                                    disabled={ocrRunning}
                                    onClick={() => handleRunOcr()}
                                    className="h-[32px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer whitespace-nowrap"
                                  >
                                    Extract OCR Text
                                  </button>
                                  <button
                                    type="button"
                                    disabled={ocrRunning}
                                    onClick={() => handleRunOcr({ convertToTarget: true })}
                                    className="h-[32px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-xs font-medium text-[#FBF9F5] cursor-pointer whitespace-nowrap"
                                  >
                                    OCR &amp; Convert → {targetMeta.shortLabel}
                                  </button>
                                </>
                              )}
                              {!pageHasNoEmbeddedText && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTransError(null);
                                    setTransRetryTick((t) => t + 1);
                                  }}
                                  className="h-[32px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-xs font-medium text-[#FBF9F5] cursor-pointer whitespace-nowrap"
                                >
                                  Retry Translation
                                </button>
                              )}
                              {book.rawPdfBlob && (
                                <button
                                  type="button"
                                  onClick={() => setPreservePdfLayout(true)}
                                  className="h-[32px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer whitespace-nowrap"
                                >
                                  Show PDF Layout
                                </button>
                              )}
                            </div>
                          </div>
                        ) : null}
                        {translatedModel.byParagraph.map((para, pIdx) => {
                          const hasColumnAlignment = para.lines.some(
                            (line) =>
                              line.indent.length >= 2 ||
                              line.items.some((sent) => / {2,}|\t|\|/.test(sent.text))
                          );
                          const paragraphNode = (
                            <p
                              key={pIdx}
                              className={
                                hasColumnAlignment
                                  ? 'whitespace-pre min-w-max bb-translation-bound'
                                  : 'whitespace-pre-wrap min-w-0 bb-translation-bound'
                              }
                            >
                              {para.items.length > 0 ? (
                                para.lines.map((line, lIdx) => (
                                  <React.Fragment key={lIdx}>
                                    {lIdx > 0 && <br />}
                                    {line.indent}
                                    {line.items.map((sent) => {
                                      const isActiveSent = isTranslatedAudio && sent.index === activeSentenceIndex;
                                      const tokens = tokenizeSentenceWords(sent.text);
                                      return (
                                        <span
                                          key={sent.index}
                                          ref={isActiveSent ? activeTransSentRef : undefined}
                                          title="Click to read aloud from this segment"
                                          onClick={() => {
                                            if ((window.getSelection()?.toString().trim() || '').length >= 2) {
                                              return;
                                            }
                                            cancelContinuation();
                                            unlockAudioPlayback();
                                            onListenTranslated(translatedModel.flatSentences, sent.index);
                                          }}
                                          onMouseUp={(e) => {
                                            const sel = window.getSelection()?.toString().trim() || '';
                                            if (sel.length >= 2 && sel.length <= 80) {
                                              onWordLookup(sel, sent.text, e.clientX, e.clientY, targetLang);
                                            }
                                          }}
                                          className={`bb-sentence ${isActiveSent ? 'bb-sentence-active' : ''}`}
                                        >
                                          {tokens.map((tok, tIdx) =>
                                            tok.isWord ? (
                                              <span
                                                key={tIdx}
                                                className={`bb-word ${
                                                  isActiveSent && isPlaying && tIdx === activeWordTokenIndex
                                                    ? 'bb-word-active'
                                                    : ''
                                                }`}
                                              >
                                                {tok.text}
                                              </span>
                                            ) : (
                                              <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
                                            )
                                          )}{' '}
                                        </span>
                                      );
                                    })}
                                  </React.Fragment>
                                ))
                              ) : (
                                <span className="text-xs text-[#78716C] italic">
                                  {translating ? 'Translating paragraph…' : ''}
                                </span>
                              )}
                            </p>
                          );
                          return hasColumnAlignment ? (
                            <div key={pIdx} className="w-full bb-translation-bound">
                              {paragraphNode}
                            </div>
                          ) : (
                            paragraphNode
                          );
                        })}
                      </div>

                      <div className="pt-3 border-t border-[#E5DEC9] dark:border-[#2E2924] text-center font-mono text-[11px] text-[#78716C] tabular-nums">
                        Page {currentPageDisplay} of {totalPagesDisplay} · {targetMeta.label}
                      </div>
                    </div>
                  </ErrorBoundary>
                </div>
              </div>
              {listenTargetFooter}
            </div>
          );

          return (
            <section
              className={isReadingModeVisible ? 'px-2.5 sm:px-5 py-3 sm:py-4 block' : 'hidden'}
              onTouchStart={handleStageTouchStart}
              onTouchEnd={handleStageTouchEnd}
            >
              <div className={isDualPane ? 'w-full overflow-x-auto' : ''}>
                <div
                  className={
                    isDualPane
                      ? 'max-w-7xl mx-auto grid grid-cols-2 min-w-[780px] gap-3 sm:gap-4 items-start'
                      : book.rawPdfBlob && effectivePreservePdfLayout
                      ? 'max-w-5xl mx-auto space-y-4'
                      : 'max-w-4xl mx-auto space-y-4'
                  }
                >
                  <div className={showOriginalPane ? 'min-w-0 block' : 'hidden'}>
                    {originalPaneCard}
                  </div>
                  <div className={showTranslatedPane ? 'min-w-0 block' : 'hidden'}>
                    {translatedPaneCard}
                  </div>
                </div>
              </div>
            </section>
          );
        })()}
      </div>

      {/* End-of-Page Continuation Bar & Non-Blocking Inline Re-center Speaking Sentence Marker */}
      {(subTab === 'original' || subTab === 'translated' || isDualPane) && (
        <div className={`${isDualPane ? 'max-w-7xl' : 'max-w-3xl'} mx-auto px-4 sm:px-6 pt-2 pb-20 sm:pb-16`}>
          <div className="pt-4 border-t border-[#D6CEBE] dark:border-[#3A342E] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <Check className="w-4 h-4 text-[#15803D] dark:text-[#22C55E] shrink-0" />
              <span>
                Page {currentPageDisplay} auto-saved
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  const targetEl = isTranslatedAudio
                    ? activeTransSentRef.current
                    : activeSentRef.current;
                  if (targetEl) {
                    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  } else {
                    document
                      .querySelector('.bb-sentence-active')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-[#78716C] dark:text-[#A8A095] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:bg-[#EBE6DF]/70 dark:hover:bg-[#2A2622]/70 cursor-pointer transition-colors"
              >
                <Crosshair className="w-3 h-3 text-[#B45309] dark:text-[#EA580C]" />
                Re-center speaking sentence
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {currentPageDisplay > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (book.rawPdfBlob) {
                      navigateToPdfPage(pdfPage - 1);
                    } else {
                      onSelectChapter(Math.max(0, chapterIndex - 1));
                    }
                    document
                      .querySelector('main')
                      ?.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {book.rawPdfBlob ? `Page ${currentPageDisplay - 1}` : 'Previous Chapter'}
                </button>
              )}

              {currentPageDisplay < totalPagesDisplay ? (
                <button
                  type="button"
                  onClick={() => {
                    if (book.rawPdfBlob) {
                      navigateToPdfPage(pdfPage + 1);
                    } else {
                      onSelectChapter(Math.min(totalChapters - 1, chapterIndex + 1));
                    }
                    document
                      .querySelector('main')
                      ?.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="h-[38px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  {book.rawPdfBlob
                    ? `Continue to Page ${currentPageDisplay + 1}`
                    : 'Next Chapter'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="text-xs font-medium text-[#15803D] dark:text-[#22C55E]">
                  Final Page Reached
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
