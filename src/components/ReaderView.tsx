import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Crosshair,
  Eye,
  Feather,
  Gauge,
  Headphones,
  Languages,
  Layers,
  Loader2,
  Moon,
  Pencil,
  RotateCcw,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  Sun,
  User,
  Wand2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { tokenizeSentenceWords, unlockAudioPlayback } from '../services/audiobookEngine';
import { useAppCustomization } from '../services/customizationStore';
import { loadSessionPrefs, saveSessionPrefs } from '../services/sessionStateStore';
import { extractPageLayoutBlocks } from '../services/pdfLayoutEngine';
import {
  getCachedPageOverlay,
  getSharedPdfDocument,
  makeOverlayCacheKey,
  prefetchTextLayerOverlay,
  renderAndCachePdfPage,
  scheduleAdjacentPdfPrefetch,
} from '../services/pdfPageCache';
import {
  buildSegmentedParagraphModel,
  segmentSentences,
  translateParagraphsAligned,
} from '../services/translator';
import {
  getSinglePageViewportPages,
  reconcilePageCountMonotonic,
} from '../services/documentMetadata';
import {
  PdfPageCanvas,
  recognizeAndCacheScannedPageOverlay,
} from './PdfPageCanvas';
import { TextConverterView } from './TextConverterView';
import type {
  BookRecord,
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

const SCRIPT_OPTIONS = [
  { id: 'auto', label: 'Auto Script' },
  { id: 'urd', label: 'Urdu (اردو)' },
  { id: 'ara', label: 'Arabic (العربية)' },
  { id: 'hin', label: 'Devanagari (हिन्दी / मराठी / संस्कृत)' },
  { id: 'eng', label: 'Latin (English)' },
  { id: 'ben', label: 'Bengali / Assamese (বাংলা)' },
  { id: 'tam', label: 'Tamil (தமிழ்)' },
  { id: 'tel', label: 'Telugu (తెలుగు)' },
  { id: 'mar', label: 'Marathi (मराठी)' },
  { id: 'guj', label: 'Gujarati (ગુજરાતી)' },
  { id: 'pan', label: 'Punjabi (ਪੰਜਾਬੀ)' },
  { id: 'kan', label: 'Kannada (ಕನ್ನಡ)' },
  { id: 'mal', label: 'Malayalam (മലയാളം)' },
  { id: 'ori', label: 'Odia (ଓଡ଼ିଆ)' },
  { id: 'san', label: 'Sanskrit (संस्कृतम्)' },
  { id: 'chi_sim', label: 'Chinese / CJK' },
  { id: 'rus', label: 'Cyrillic' },
];

function resolveEffectiveOcrLang(
  scriptFilter: string,
  bookLanguage: string | undefined,
  mode: TranslationMode,
  targetOcrLang: string | undefined,
  isNoEmbeddedText = false
): string {
  if (scriptFilter !== 'auto') return scriptFilter;
  if (mode === 'transliterate' || bookLanguage === 'ur') return 'urd';
  if (bookLanguage === 'ar') return 'ara';
  if (
    isNoEmbeddedText &&
    targetOcrLang === 'hin' &&
    (!bookLanguage || bookLanguage === 'en' || bookLanguage === 'auto')
  ) {
    return 'urd+eng';
  }
  return targetOcrLang || 'eng';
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
  onSaveBookToDb: () => void;
  onBookmarkPageOrSentence: (pageNumber: number, sentenceIdx: number, excerpt: string) => void;
  onTranslateFullBook: () => void;
  onCacheChapterTranslation: (cacheKey: string, paragraphs: string[]) => void;
  onSelectChapter: (chapterIndex: number, preserveAudio?: boolean, keepCurrentPage?: boolean) => void;
  onClickOriginalSentence: (sentenceIndex: number, customSentences?: string[]) => void;
  onListenChapter: (chapterIndex: number) => void;
  onListenTranslated: (sentences: string[], startIndex?: number) => void;
  onSyncTranslatedView?: (sentences: string[], isTranslatedTab: boolean) => void;
  onSyncOriginalView?: (sentences: string[], bookId: string, pageNumber: number) => void;
  onRegisterContinueHandler?: (fn: (() => Promise<boolean> | boolean | void) | null) => void;
  onRegisterCancelContinuation?: (fn: (() => void) | null) => void;
  onWordLookup: (
    word: string,
    contextSentence: string,
    x: number,
    y: number,
    srcLangOverride?: string
  ) => void;
  onApplyOcrText: (pageNumber: number, text: string) => void;
  onSyncBookTotalPages?: (bookId: string, totalPages: number) => void;
  onSaveConvertedAsBook: (
    title: string,
    sourceText: string,
    translatedText: string,
    sourceLang: string,
    targetLang: string
  ) => void;
  onGoToLibrary: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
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
  onNotify,
}) => {
  const chapter = book?.chapters[chapterIndex] || null;
  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);
  const { activeLanguages } = useAppCustomization();

  const initialReaderPrefs = useMemo(() => loadSessionPrefs(), []);
  const [zoomPercent, setZoomPercent] = useState<number>(initialReaderPrefs.zoomPercent);
  const [textScale, setTextScale] = useState<'normal' | 'large' | 'xlarge'>(initialReaderPrefs.textScale);
  const [scriptFilter, setScriptFilter] = useState<string>(initialReaderPrefs.scriptFilter);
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
  const [pageInput, setPageInput] = useState<string>(String(pdfPage));
  const [savedFlag, setSavedFlag] = useState<boolean>(false);
  const [preservePdfLayout, setPreservePdfLayout] = useState<boolean>(initialReaderPrefs.preservePdfLayout);
  const [showTranslationOverlay, setShowTranslationOverlay] = useState<boolean>(initialReaderPrefs.showTranslationOverlay);
  const [showLeftOriginalText, setShowLeftOriginalText] = useState<boolean>(initialReaderPrefs.showLeftOriginalText);
  const [dynamicPageParas, setDynamicPageParas] = useState<string[]>([]);
  const [editingOriginal, setEditingOriginal] = useState<boolean>(false);
  const [originalDraft, setOriginalDraft] = useState<string>('');
  const [editingTranslated, setEditingTranslated] = useState<boolean>(false);
  const [translatedDraft, setTranslatedDraft] = useState<string>('');
  const [transRetryTick, setTransRetryTick] = useState<number>(0);

  const comfortMultiplier = textScale === 'xlarge' ? 1.38 : textScale === 'large' ? 1.18 : 1;

  // Reading telemetry (WPM & time left)
  const [wpm, setWpm] = useState<number>(240);
  const [sessionWords, setSessionWords] = useState<number>(0);
  const sessionStartRef = useRef<number>(Date.now());

  // OCR state
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const appliedOcrPagesRef = useRef<Set<string>>(new Set());
  const [ocrRunning, setOcrRunning] = useState<boolean>(false);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [probedNoEmbeddedText, setProbedNoEmbeddedText] = useState<boolean>(false);

  const [preparingTargetAudio, setPreparingTargetAudio] = useState<boolean>(false);
  const [autoAdvancingPage, setAutoAdvancingPage] = useState<number | null>(null);
  const [showTranslatedText, setShowTranslatedText] = useState<boolean>(initialReaderPrefs.showTranslatedText);
  const [moreToolsOpen, setMoreToolsOpen] = useState<boolean>(false);

  useEffect(() => {
    saveSessionPrefs({
      zoomPercent,
      textScale,
      scriptFilter,
      preservePdfLayout,
      showTranslationOverlay,
      showLeftOriginalText,
      showTranslatedText,
    });
  }, [
    zoomPercent,
    textScale,
    scriptFilter,
    preservePdfLayout,
    showTranslationOverlay,
    showLeftOriginalText,
    showTranslatedText,
  ]);
  const moreToolsRef = useRef<HTMLDivElement | null>(null);
  const autoAdvanceAbortRef = useRef<AbortController | null>(null);
  const autoAdvanceActiveRef = useRef<boolean>(false);

  // Page-turn & chapter-slide transition refs (compositor-only CSS animations)
  const tabStageRef = useRef<HTMLDivElement | null>(null);
  const origPdfStageRef = useRef<HTMLDivElement | null>(null);
  const transPdfStageRef = useRef<HTMLDivElement | null>(null);
  const origPaperRef = useRef<HTMLDivElement | null>(null);
  const transPaperRef = useRef<HTMLDivElement | null>(null);
  const origSelectableRef = useRef<HTMLDivElement | null>(null);
  const transSelectableRef = useRef<HTMLDivElement | null>(null);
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
    if (!moreToolsOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (moreToolsRef.current && !moreToolsRef.current.contains(e.target as Node)) {
        setMoreToolsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreToolsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [moreToolsOpen]);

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
    setEditingOriginal(false);
    setEditingTranslated(false);
  }, [chapterIndex, pdfPage]);

  const isPageSyncedDual = Boolean(
    book?.rawPdfBlob && (subTab === 'translated' || showLeftOriginalText || isDualPane)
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
    if (precomputed.length > 0) return;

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
          if (paras.length > 0) {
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
      if (precomputed.length > 0) return precomputed;
      if (dynamicPageParas.length > 0) return dynamicPageParas;
      return [];
    }
    return chapter.paragraphs;
  }, [book, chapter, pdfPage, dynamicPageParas]);

  const pageHasNoEmbeddedText = Boolean(
    book?.rawPdfBlob && activeSourceParagraphs.length === 0 && probedNoEmbeddedText
  );

  // Translation state for active page (in dual-pane PDF mode) or active chapter
  const cacheKey = book
    ? `${book.id}::${isPageSyncedDual ? `page-${pdfPage}` : chapterIndex}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`
    : '';
  const [translatedParas, setTranslatedParas] = useState<string[]>([]);
  const [translating, setTranslating] = useState<boolean>(false);
  const [transPct, setTransPct] = useState<number>(0);
  const [transError, setTransError] = useState<string | null>(null);
  const transAbortRef = useRef<AbortController | null>(null);

  const activeSentRef = useRef<HTMLSpanElement | null>(null);
  const activeTransSentRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (book?.totalPages) setPdfTotalPages(book.totalPages);
  }, [book?.id, book?.totalPages]);

  useEffect(() => {
    setPageInput(String(pdfPage));
  }, [pdfPage]);

  const navigateToPdfPage = useCallback(
    (nextPage: number, preserveAudio = false) => {
      const clamped = Math.max(1, Math.min(pdfTotalPages, nextPage));
      if (!preserveAudio) {
        cancelContinuation();
      }
      setPdfPage(clamped);
      setPageInput(String(clamped));
      if (book) {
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
    [pdfTotalPages, cancelContinuation, setPdfPage, book, chapterIndex, onSelectChapter]
  );

  // Update WPM estimate cleanly as sentences/chapters advance
  useEffect(() => {
    if (!chapter) return;
    const elapsedMins = Math.max(0.25, (Date.now() - sessionStartRef.current) / 60000);
    const wordsRead = Math.max(40, sessionWords + Math.round((activeSentenceIndex + 1) * 14));
    const computed = Math.min(680, Math.max(120, Math.round(wordsRead / elapsedMins)));
    setWpm(computed);
  }, [activeSentenceIndex, chapter, sessionWords]);

  // Only run translation when '{Target Language} Reader' (subTab === 'translated') is explicitly triggered
  useEffect(() => {
    transAbortRef.current?.abort();
    if (!book || !chapter) return;
    if (subTab !== 'translated') return;

    const cached = translatedCache[cacheKey];
    if (cached && cached.length > 0) {
      setTranslatedParas(cached);
      setTranslating(false);
      setTransPct(100);
      setTransError(null);
      return;
    }

    // When visual PDF layout mode is active, PdfPageCanvas drives extraction/OCR + translation and reports back via onPageTextExtracted
    if (book.rawPdfBlob && preservePdfLayout) {
      return;
    }

    if (activeSourceParagraphs.length === 0) {
      setTranslatedParas([]);
      setTranslating(false);
      setTransPct(100);
      return;
    }

    const controller = new AbortController();
    transAbortRef.current = controller;
    setTranslatedParas(new Array(activeSourceParagraphs.length).fill(''));
    setTranslating(true);
    setTransPct(0);
    setTransError(null);

    translateParagraphsAligned(
      activeSourceParagraphs,
      book.language || 'auto',
      targetLang,
      (partial, pct) => {
        if (controller.signal.aborted) return;
        setTranslatedParas(partial);
        setTransPct(pct);
      },
      controller.signal,
      { mode: translationMode, keepTechTerms, simple: Boolean(simpleOutput) }
    )
      .then((finalParas) => {
        if (controller.signal.aborted) return;
        onCacheChapterTranslation(cacheKey, finalParas);
        setTranslatedParas(finalParas);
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
    cacheKey,
    subTab,
    preservePdfLayout,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    onCacheChapterTranslation,
    transRetryTick,
  ]);

  const originalModel = useMemo(() => {
    if (!chapter || !book) return { flatSentences: [], paragraphSentences: [] };
    return buildChapterSentenceModel(activeSourceParagraphs, book.language);
  }, [chapter, book, activeSourceParagraphs]);

  const translatedModel = useMemo(() => {
    const built = buildSegmentedParagraphModel(translatedParas, targetLang);
    return { flatSentences: built.flatSentences, byParagraph: built.paragraphSentences };
  }, [translatedParas, targetLang]);

  useEffect(() => {
    if (!onSyncTranslatedView || autoAdvanceActiveRef.current) return;
    if (subTab === 'translated') {
      const hasTranslated = translatedModel.flatSentences.some((s) => s.trim().length > 0);
      if (hasTranslated) {
        onSyncTranslatedView(translatedModel.flatSentences, true);
      }
    } else if (subTab === 'original' && !isDualPane) {
      onSyncTranslatedView([], false);
    }
  }, [subTab, isDualPane, translatedModel.flatSentences, onSyncTranslatedView]);

  // Keep Original PDF page text tightly synced with the dock audio queue when not playing translated audio
  useEffect(() => {
    if (!onSyncOriginalView || autoAdvanceActiveRef.current || !book?.rawPdfBlob) return;
    if (subTab === 'translated' || isTranslatedAudio) return;
    if (!hasSpeakableSegments(originalModel.flatSentences)) return;
    onSyncOriginalView(originalModel.flatSentences, book.id, pdfPage);
  }, [
    book?.id,
    book?.rawPdfBlob,
    pdfPage,
    subTab,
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

          const ov = await prefetchTextLayerOverlay(
            book.rawPdfBlob,
            nextPage,
            zoomPercent,
            book.language || 'auto',
            targetLang,
            translationMode,
            keepTechTerms,
            controller.signal,
            Boolean(simpleOutput)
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
            const maxCand = Math.min(ctx.pdfTotalPages, ctx.pdfPage + 12);
            const ocrLang = resolveEffectiveOcrLang(
              ctx.scriptFilter,
              ctx.book.language,
              ctx.translationMode,
              findWorldLanguage(ctx.targetLang)?.ocrLang,
              true
            );
            let fallbackOriginal: { page: number; sourceParas: string[]; origFlat: string[] } | null =
              null;

            for (let candPage = ctx.pdfPage + 1; candPage <= maxCand; candPage++) {
              if (controller.signal.aborted) return false;
              setAutoAdvancingPage(candPage);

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
                  sourceParas = blocks
                    .map((b) => b.text.trim())
                    .filter((p) => p.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(p));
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
            const maxCand = Math.min(totalChaps - 1, ctx.chapterIndex + 10);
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
          const maxCand = Math.min(ctx.pdfTotalPages, ctx.pdfPage + 12);
          const ocrLang = resolveEffectiveOcrLang(
            ctx.scriptFilter,
            ctx.book.language,
            ctx.translationMode,
            findWorldLanguage(ctx.book.language || 'en')?.ocrLang,
            true
          );
          for (let candPage = ctx.pdfPage + 1; candPage <= maxCand; candPage++) {
            if (controller.signal.aborted) return false;
            setAutoAdvancingPage(candPage);
            let sourceParas = (ctx.book.pageParagraphs?.[candPage - 1] || []).filter(
              (p) => p.trim().length > 0
            );
            if (sourceParas.length === 0) {
              try {
                const pdfDoc = await getSharedPdfDocument(ctx.book.rawPdfBlob);
                if (controller.signal.aborted) return false;
                const page = await pdfDoc.getPage(candPage);
                const blocks = await extractPageLayoutBlocks(page, page.getViewport({ scale: 1 }));
                sourceParas = blocks
                  .map((b) => b.text.trim())
                  .filter((p) => p.length > 0 && !/^Page\s+\d+\s+of\s+\d+$/i.test(p));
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
          const maxChap = Math.min(ctx.book.chapters.length - 1, ctx.chapterIndex + 10);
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
          setTransError(err instanceof Error ? err.message : 'Unable to auto-advance playback.');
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
          if (extracted.length > 0) {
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
          targetMeta.ocrLang,
          true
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
      setTransError(err instanceof Error ? err.message : 'Unable to prepare audio translation.');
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

    if (chapterChanged) {
      const chapDir: 'next' | 'prev' = chapterIndex > prev.chapterIndex ? 'next' : 'prev';
      restartDirectionalCssAnimation(
        origPaperRef.current,
        'bb-chapter-slide-next',
        'bb-chapter-slide-prev',
        chapDir
      );
      restartDirectionalCssAnimation(
        transPaperRef.current,
        'bb-chapter-slide-next',
        'bb-chapter-slide-prev',
        chapDir
      );
      restartDirectionalCssAnimation(
        origSelectableRef.current,
        'bb-chapter-slide-next',
        'bb-chapter-slide-prev',
        chapDir
      );
      restartDirectionalCssAnimation(
        transSelectableRef.current,
        'bb-chapter-slide-next',
        'bb-chapter-slide-prev',
        chapDir
      );
      if (book?.rawPdfBlob) {
        restartDirectionalCssAnimation(
          origPdfStageRef.current,
          'bb-page-turn-next',
          'bb-page-turn-prev',
          chapDir
        );
        restartDirectionalCssAnimation(
          transPdfStageRef.current,
          'bb-page-turn-next',
          'bb-page-turn-prev',
          chapDir
        );
      }
    } else if (pageChanged) {
      const pageDir: 'next' | 'prev' = pdfPage > prev.pdfPage ? 'next' : 'prev';
      restartDirectionalCssAnimation(
        origPdfStageRef.current,
        'bb-page-turn-next',
        'bb-page-turn-prev',
        pageDir
      );
      restartDirectionalCssAnimation(
        transPdfStageRef.current,
        'bb-page-turn-next',
        'bb-page-turn-prev',
        pageDir
      );
      restartDirectionalCssAnimation(
        origSelectableRef.current,
        'bb-page-turn-next',
        'bb-page-turn-prev',
        pageDir
      );
      restartDirectionalCssAnimation(
        transSelectableRef.current,
        'bb-page-turn-next',
        'bb-page-turn-prev',
        pageDir
      );
    }

    prevNavStateRef.current = {
      bookId: currentBookId,
      chapterIndex,
      pdfPage,
      subTab,
    };
  }, [book?.id, book?.rawPdfBlob, chapterIndex, pdfPage, subTab]);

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
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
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
          navigateToPdfPage(Math.min(pdfTotalPages, pdfPage + pdfStepSize));
        } else {
          onSelectChapter(Math.min(totalChapters - 1, chapterIndex + 1));
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (book.rawPdfBlob) navigateToPdfPage(1);
        else onSelectChapter(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        if (book.rawPdfBlob) navigateToPdfPage(pdfTotalPages);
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

  const handleRunOcr = async (opts?: { transliterateUrduToDevanagari?: boolean }) => {
    if (!book) return;
    const isTransliterateFlow = Boolean(opts?.transliterateUrduToDevanagari);
    const effectiveMode: TranslationMode = isTransliterateFlow ? 'transliterate' : translationMode;
    const effectiveTargetLang = isTransliterateFlow ? 'hi' : targetLang;

    if (isTransliterateFlow) {
      if (translationMode !== 'transliterate') onChangeMode('transliterate');
      if (targetLang !== 'hi') onChangeTargetLang('hi');
      setScriptFilter('urd');
    }

    setOcrRunning(true);
    setOcrMessage(
      isTransliterateFlow
        ? `Running Urdu OCR & Devanagari transliteration on page ${pdfPage}…`
        : 'Loading OCR engine…'
    );

    try {
      if (book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
        const ocrLang = isTransliterateFlow
          ? 'urd'
          : resolveEffectiveOcrLang(
              scriptFilter,
              book.language,
              effectiveMode,
              targetMeta.ocrLang
            );
        const sourceHint = isTransliterateFlow
          ? 'ur'
          : scriptFilter === 'urd'
          ? 'ur'
          : scriptFilter === 'ara'
          ? 'ar'
          : book.language || 'auto';

        setOcrMessage(
          isTransliterateFlow
            ? `Extracting Urdu text & transliterating page ${pdfPage} to Devanagari…`
            : `Recognizing ${ocrLang.toUpperCase()} text on page ${pdfPage}…`
        );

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
          signal: ocrCtrl.signal,
        });

        let extractedParas = overlayResult?.sourceParagraphs.filter((p) => p.trim().length > 0) || [];
        let convertedParas = overlayResult?.translatedParagraphs.filter((p) => p.trim().length > 0) || [];

        // Direct Tesseract fallback if overlay helper returned empty
        if (extractedParas.length === 0) {
          let targetCanvas = pdfCanvasRef.current;
          if (!targetCanvas) {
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
            ) => Promise<{ data: { text: string } }>;
          };
          const result = await tesseractMod.recognize(targetCanvas, ocrLang, {
            logger: (m) => {
              if (m.status === 'recognizing text') {
                setOcrMessage(`OCR ${Math.round(m.progress * 100)}%…`);
              }
            },
          });
          const rawText = result?.data?.text?.trim() || '';
          if (rawText) {
            extractedParas = rawText
              .split(/\n{2,}/)
              .map((p) => p.replace(/\s+/g, ' ').trim())
              .filter(Boolean);
          }
        }

        if (extractedParas.length > 0) {
          setDynamicPageParas(extractedParas);
          setProbedNoEmbeddedText(false);
          appliedOcrPagesRef.current.add(`${book.id}::${pdfPage}`);
          await onApplyOcrText(pdfPage, extractedParas.join('\n\n'));

          if (convertedParas.length === 0 && (isTransliterateFlow || subTab === 'translated')) {
            convertedParas = await translateParagraphsAligned(
              extractedParas,
              sourceHint,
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
            setTranslatedParas(convertedParas);
          }

          const wordCount = extractedParas.join(' ').split(/\s+/).filter(Boolean).length;
          if (isTransliterateFlow) {
            if (!overlayResult || overlayResult.overlays.length === 0) {
              setPreservePdfLayout(false);
            }
            setShowTranslatedText(true);
            onChangeSubTab('translated');
            const msg = `OCR extracted ${wordCount} Urdu words & transliterated page ${pdfPage} into Devanagari.`;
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
        if (isTransliterateFlow && activeSourceParagraphs.length > 0) {
          setShowTranslatedText(true);
          onChangeSubTab('translated');
          const msg = 'Switched to Devanagari transliteration view.';
          setOcrMessage(msg);
          onNotify?.(msg, 'info');
        } else {
          setOcrMessage('Text layer already extracted cleanly for this chapter.');
        }
      }
    } catch {
      const msg = 'OCR unavailable — try checking network or switching script.';
      setOcrMessage(msg);
      onNotify?.(msg, 'error');
    } finally {
      setOcrRunning(false);
      window.setTimeout(() => setOcrMessage(null), 5000);
    }
  };

  if (!book || !chapter) {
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

  const totalPagesDisplay = book.rawPdfBlob
    ? Math.max(1, pdfTotalPages)
    : Math.max(totalChapters, book.totalPages || totalChapters || 1);
  const currentPageDisplay = book.rawPdfBlob ? pdfPage : chapterIndex + 1;
  const visibleOriginalPdfPages = book.rawPdfBlob
    ? getSinglePageViewportPages(pdfPage, pdfTotalPages)
    : [1];

  const pctRead = book.rawPdfBlob
    ? Math.min(
        100,
        Math.round(
          ((pdfPage -
            1 +
            (activeSentenceIndex + 1) / Math.max(1, originalModel.flatSentences.length)) /
            Math.max(1, pdfTotalPages)) *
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
  const formattedDate = new Date(book.createdAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const activeSentenceText = originalModel.flatSentences[activeSentenceIndex] || '';
  const segmentCount = Math.min(10, Math.max(4, totalChapters));
  const filledSegments = Math.round((pctRead / 100) * segmentCount);

  return (
    <div className="w-full">
      {/* Screenshot Toolbar Row A & Row B + Responsive Mobile More Tools Dropdown */}
      <div className="bg-[#FBF9F5] dark:bg-[#161412] border-b border-[#D6CEBE] dark:border-[#3A342E] px-3 sm:px-5 py-2 space-y-2 relative">
        {/* Row A */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <button
              type="button"
              onClick={onOpenDrawer}
              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#57534E] dark:text-[#B8B0A4]" />
              Chapters
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <Languages className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
              <select
                aria-label="Target world language"
                value={targetLang}
                onChange={(e) => onChangeTargetLang(e.target.value)}
                className="h-[34px] max-w-[140px] sm:max-w-[220px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                {activeLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Mobile Quick Translated Toggle */}
            <button
              type="button"
              onClick={() => {
                onChangeSubTab(subTab === 'translated' ? 'original' : 'translated');
              }}
              className={`md:hidden h-[34px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === 'translated'
                  ? 'bg-[#9A3412] text-[#FBF9F5]'
                  : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB]'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              {subTab === 'translated' ? targetMeta.name : 'Translate'}
            </button>

            {/* Desktop Translator Mode Segmented Switch: Free Open | AI Tutor | AI Literal | Transliterate */}
            <div className="hidden md:flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeMode('free')}
                title="Standard respectful phrasing with accurate terminology"
                className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  translationMode === 'free'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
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
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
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
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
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
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
                }`}
              >
                <Feather className="w-3 h-3" />
                Author Voice
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('transliterate')}
                title="Phonetic script transliteration (e.g. Urdu into Devanagari) without meaning translation"
                className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap flex items-center gap-1 cursor-pointer transition-colors ${
                  translationMode === 'transliterate'
                    ? 'bg-[#9A3412] text-[#FBF9F5]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
                }`}
              >
                <Languages className="w-3 h-3" />
                Transliterate
              </button>
            </div>

            {/* Desktop Keep Tech Terms & Simple Clear Toggles */}
            {onToggleSimpleOutput && (
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(simpleOutput)}
                onClick={onToggleSimpleOutput}
                title="Use simple, easy words suitable for children and older readers"
                className={`hidden md:flex h-[34px] px-2.5 rounded-md border text-xs font-medium items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  simpleOutput
                    ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                    : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Simple &amp; Clear
              </button>
            )}

            <button
              type="button"
              role="checkbox"
              aria-checked={keepTechTerms}
              onClick={onToggleKeepTechTerms}
              className={`hidden md:flex h-[34px] px-2.5 rounded-md border text-xs font-medium items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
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

          {/* Responsive Mobile/Tablet 'More Tools' Dropdown */}
          <div ref={moreToolsRef} className="relative md:hidden shrink-0">
            <button
              type="button"
              aria-expanded={moreToolsOpen}
              aria-haspopup="menu"
              onClick={() => setMoreToolsOpen((v) => !v)}
              className={`h-[34px] px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                moreToolsOpen
                  ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#EA580C]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>More Tools</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${moreToolsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {moreToolsOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 w-72 max-w-[calc(100vw-24px)] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] shadow-xl p-2.5 space-y-2.5 z-50 text-xs"
              >
                {/* Translation Mode */}
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A095] mb-1.5 px-0.5">
                    Translation Mode
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5">
                    <button
                      type="button"
                      onClick={() => onChangeMode('free')}
                      className={`h-[30px] px-1.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                        translationMode === 'free'
                          ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                          : 'text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      Free Open
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMode('tutor')}
                      className={`h-[30px] px-1.5 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        translationMode === 'tutor'
                          ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                          : 'text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      AI Tutor
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMode('literal')}
                      className={`h-[30px] px-1.5 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        translationMode === 'literal'
                          ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                          : 'text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      <Wand2 className="w-3 h-3" />
                      Literal
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMode('literary')}
                      className={`h-[30px] px-1.5 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        translationMode === 'literary'
                          ? 'bg-[#9A3412] text-[#FBF9F5]'
                          : 'text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      <Feather className="w-3 h-3" />
                      Author Voice
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMode('transliterate')}
                      className={`h-[30px] px-1.5 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        translationMode === 'transliterate'
                          ? 'bg-[#9A3412] text-[#FBF9F5]'
                          : 'text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      <Languages className="w-3 h-3" />
                      Transliterate
                    </button>
                  </div>
                </div>

                {/* Options */}
                <div className="space-y-1 border-t border-[#E5DEC9] dark:border-[#2E2924] pt-2">
                  {onToggleSimpleOutput && (
                    <button
                      type="button"
                      onClick={onToggleSimpleOutput}
                      className="w-full h-[34px] px-2 rounded-md hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] flex items-center justify-between text-left cursor-pointer"
                    >
                      <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                        Simple &amp; Clear (Kids / Elders)
                      </span>
                      <span
                        className={`w-4 h-4 rounded-xs border flex items-center justify-center ${
                          simpleOutput
                            ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                            : 'border-[#D6CEBE] dark:border-[#3A342E]'
                        }`}
                      >
                        {simpleOutput && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onToggleKeepTechTerms}
                    className="w-full h-[34px] px-2 rounded-md hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] flex items-center justify-between text-left cursor-pointer"
                  >
                    <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                      Keep Tech Terms
                    </span>
                    <span
                      className={`w-4 h-4 rounded-xs border flex items-center justify-center ${
                        keepTechTerms
                          ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                          : 'border-[#D6CEBE] dark:border-[#3A342E]'
                      }`}
                    >
                      {keepTechTerms && <Check className="w-3 h-3" />}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleDualPane}
                    className="w-full h-[34px] px-2 rounded-md hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] flex items-center justify-between text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                      <Columns2 className="w-3.5 h-3.5 text-[#57534E] dark:text-[#B8B0A4]" />
                      Dual-Pane Side by Side
                    </span>
                    <span
                      className={`w-4 h-4 rounded-xs border flex items-center justify-center ${
                        isDualPane
                          ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                          : 'border-[#D6CEBE] dark:border-[#3A342E]'
                      }`}
                    >
                      {isDualPane && <Check className="w-3 h-3" />}
                    </span>
                  </button>

                  {book.rawPdfBlob && subTab === 'translated' && (
                    <button
                      type="button"
                      onClick={() => setPreservePdfLayout((v) => !v)}
                      className="w-full h-[34px] px-2 rounded-md hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] flex items-center justify-between text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                        <Layers className="w-3.5 h-3.5 text-[#57534E] dark:text-[#B8B0A4]" />
                        Preserve PDF Layout
                      </span>
                      <span
                        className={`w-4 h-4 rounded-xs border flex items-center justify-center ${
                          preservePdfLayout
                            ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                            : 'border-[#D6CEBE] dark:border-[#3A342E]'
                        }`}
                      >
                        {preservePdfLayout && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  )}
                </div>

                {/* Quick Actions */}
                <div className="grid grid-cols-2 gap-1.5 border-t border-[#E5DEC9] dark:border-[#2E2924] pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      onSaveBookToDb();
                      setSavedFlag(true);
                      window.setTimeout(() => setSavedFlag(false), 1800);
                      setMoreToolsOpen(false);
                    }}
                    className="h-[34px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] flex items-center gap-1.5 font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    {savedFlag ? 'Saved' : 'Save Book'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onBookmarkPageOrSentence(
                        currentPageDisplay,
                        activeSentenceIndex,
                        activeSentenceText || chapter.title
                      );
                      setMoreToolsOpen(false);
                    }}
                    className="h-[34px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] flex items-center gap-1.5 font-medium font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5 text-[#9A3412]" />
                    Mark p.{currentPageDisplay}
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(fullBookProgress)}
                    onClick={() => {
                      onTranslateFullBook();
                      setMoreToolsOpen(false);
                    }}
                    className="h-[34px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] disabled:opacity-60 flex items-center gap-1.5 font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5 text-[#9A3412]" />
                    <span className="truncate">
                      {fullBookProgress
                        ? `${fullBookProgress.current}/${fullBookProgress.total}`
                        : 'Full PDF Fast'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={ocrRunning}
                    onClick={() => {
                      handleRunOcr();
                      setMoreToolsOpen(false);
                    }}
                    className="h-[34px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] disabled:opacity-60 flex items-center gap-1.5 font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {ocrRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412]" />
                    ) : (
                      <ScanText className="w-3.5 h-3.5" />
                    )}
                    OCR Page
                  </button>
                </div>

                {/* Script & Theme */}
                <div className="flex items-center gap-1.5 border-t border-[#E5DEC9] dark:border-[#2E2924] pt-2">
                  <select
                    aria-label="Script detection mode"
                    value={scriptFilter}
                    onChange={(e) => setScriptFilter(e.target.value)}
                    className="flex-1 h-[34px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {SCRIPT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={onToggleDarkMode}
                    aria-label="Toggle Light/Dark reading theme"
                    className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] flex items-center gap-1.5 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] shrink-0 cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    {darkMode ? 'Light' : 'Dark'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Desktop Row B (Secondary tools kept directly visible on desktop md+ without cluttering mobile) */}
        <div className="hidden md:flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              onSaveBookToDb();
              setSavedFlag(true);
              window.setTimeout(() => setSavedFlag(false), 1800);
            }}
            className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5" />
            {savedFlag ? 'Saved' : 'Save Book'}
          </button>

          <button
            type="button"
            onClick={() =>
              onBookmarkPageOrSentence(
                currentPageDisplay,
                activeSentenceIndex,
                activeSentenceText || chapter.title
              )
            }
            className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] text-xs font-medium font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5 text-[#9A3412]" />
            p. {currentPageDisplay}
          </button>

          <button
            type="button"
            onClick={() => {
              if (subTab === 'translated') {
                onChangeSubTab('original');
              } else {
                onChangeSubTab('translated');
              }
            }}
            className={`h-[34px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              subTab === 'translated'
                ? 'bg-[#9A3412] text-[#FBF9F5]'
                : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB]'
            }`}
          >
            <Languages className="w-3.5 h-3.5" />
            Translated
          </button>

          <button
            type="button"
            onClick={onToggleDualPane}
            className={`h-[34px] px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isDualPane
                ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#EA580C]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#F3EFE6]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            Dual Pane
          </button>

          <button
            type="button"
            disabled={Boolean(fullBookProgress)}
            onClick={onTranslateFullBook}
            className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] disabled:opacity-60 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-[#9A3412]" />
            {fullBookProgress
              ? `Translating ${fullBookProgress.current}/${fullBookProgress.total}…`
              : 'Full PDF Fast'}
          </button>

          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label="Toggle Light/Dark reading theme"
            className="h-[34px] w-[34px] rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] shrink-0 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Reader Sub-Tabs Row C: Original PDF | {Language} Reader | Chapters | Text Converter */}
      <div className="flex items-center overflow-x-auto no-scrollbar border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium">
        <button
          type="button"
          onClick={() => onChangeSubTab('original')}
          className={`flex-1 min-w-[92px] h-[40px] px-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'original'
              ? 'border-[#9A3412] text-[#1C1917] dark:text-[#F5F2EB]'
              : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
          }`}
        >
          Original PDF
        </button>

        <button
          type="button"
          onClick={() => onChangeSubTab('translated')}
          className={`flex-1 min-w-[100px] h-[40px] px-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'translated'
              ? 'border-[#9A3412] text-[#1C1917] dark:text-[#F5F2EB]'
              : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
          }`}
        >
          {targetMeta.name} Reader
        </button>

        <button
          type="button"
          onClick={() => onChangeSubTab('chapters')}
          className={`flex-1 min-w-[82px] h-[40px] px-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'chapters'
              ? 'border-[#9A3412] text-[#1C1917] dark:text-[#F5F2EB]'
              : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
          }`}
        >
          Chapters
        </button>

        <button
          type="button"
          onClick={() => onChangeSubTab('converter')}
          className={`flex-1 min-w-[104px] h-[40px] px-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'converter'
              ? 'border-[#9A3412] text-[#1C1917] dark:text-[#F5F2EB]'
              : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
          }`}
        >
          Text Converter
        </button>
      </div>

      {/* Telemetry & Segmented Progress Bar Row D */}
      <div className="px-3 sm:px-5 py-2.5 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#F8F5EE] dark:bg-[#1B1815] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
            <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 truncate max-w-[200px] sm:max-w-[280px]">
              <BookOpen className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
              {chapter.title}
            </span>
            <span className="font-mono tabular-nums">
              · {currentPageDisplay}/{totalPagesDisplay} pages
            </span>
            <span className="hidden sm:inline-flex items-center gap-1">
              · <User className="w-3 h-3" /> {book.author}
            </span>
            <span className="hidden md:inline-flex items-center gap-1 font-mono">
              · <Calendar className="w-3 h-3" /> {formattedDate}
            </span>
          </div>

          <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
            <span className="text-[#9A3412] dark:text-[#EA580C] font-semibold">
              {pctRead}% read
            </span>
            <span className="hidden sm:inline-flex items-center gap-1">
              <Clock className="w-3 h-3" /> ~{minsLeft} min left
            </span>
            <span className="hidden md:inline-flex items-center gap-1">
              <Gauge className="w-3 h-3" /> {wpm} WPM ({chapterIndex + 1}ch avg)
            </span>
            <button
              type="button"
              onClick={() => {
                sessionStartRef.current = Date.now();
                setSessionWords(0);
                setWpm(240);
              }}
              aria-label="Reset reading pace telemetry"
              className="p-1 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#2E2924] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Segmented Progress Bar */}
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${segmentCount}, minmax(0, 1fr))` }}>
          {Array.from({ length: segmentCount }).map((_, idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full transition-colors ${
                idx < filledSegments
                  ? 'bg-[#D97706]'
                  : 'bg-[#E5DEC9] dark:bg-[#2E2924]'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Sub-Toolbar Row E (Pagination, Layout Mode, Page Slider, Zoom, Auto Script, OCR) */}
      {(subTab === 'original' || subTab === 'translated') && (
        <div className="px-3 sm:px-5 py-2 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#FBF9F5] dark:bg-[#161412] space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] uppercase tracking-wider font-medium text-[#57534E] dark:text-[#B8B0A4]">
                {subTab === 'translated'
                  ? `${targetMeta.name.toUpperCase()} READER`
                  : 'ORIGINAL PDF'}
              </span>
              {ocrMessage && (
                <span className="text-[11px] text-[#9A3412] dark:text-[#EA580C]">
                  · {ocrMessage}
                </span>
              )}
            </div>

            {/* Center Page Navigator < [8] / 73 > */}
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
                className="p-1.5 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <input
                type="text"
                inputMode="numeric"
                aria-label="Current page number"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const n = Number(pageInput);
                    if (!Number.isNaN(n) && n >= 1) {
                      if (book.rawPdfBlob) {
                        navigateToPdfPage(n);
                      } else {
                        onSelectChapter(Math.min(totalChapters - 1, n - 1));
                      }
                    }
                  }
                }}
                className="w-11 h-[28px] text-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs"
              />
              <span className="text-[#57534E] dark:text-[#B8B0A4]">/ {totalPagesDisplay}</span>

              <button
                type="button"
                disabled={currentPageDisplay >= totalPagesDisplay}
                onClick={() => {
                  if (book.rawPdfBlob) {
                    navigateToPdfPage(Math.min(pdfTotalPages, pdfPage + pdfStepSize));
                  } else {
                    onSelectChapter(Math.min(totalChapters - 1, chapterIndex + 1));
                  }
                }}
                aria-label="Next page"
                className="p-1.5 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Right Layout Mode, Zoom, Auto Script, OCR */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">

              <div className="flex items-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5">
                {(
                  [
                    { id: 'normal', label: 'A', title: 'Standard comfortable reading size' },
                    { id: 'large', label: 'A+', title: 'Larger reading text for comfort' },
                    { id: 'xlarge', label: 'A++', title: 'Extra large easy-read text for kids & elders' },
                  ] as const
                ).map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    onClick={() => setTextScale(sz.id)}
                    title={sz.title}
                    className={`h-[24px] px-2 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                      textScale === sz.id
                        ? 'bg-[#9A3412] text-[#FBF9F5]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setZoomPercent((z) => Math.max(70, z - 10))}
                aria-label="Zoom out"
                title="Zoom out (-)"
                className="p-1.5 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent(115)}
                title="Reset zoom (0)"
                className="font-mono tabular-nums text-[11px] w-9 text-center hover:text-[#9A3412] cursor-pointer"
              >
                {zoomPercent}%
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent((z) => Math.min(200, z + 10))}
                aria-label="Zoom in"
                title="Zoom in (+)"
                className="p-1.5 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>

              <select
                aria-label="Script detection mode"
                value={scriptFilter}
                onChange={(e) => setScriptFilter(e.target.value)}
                className="hidden md:block h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] cursor-pointer"
              >
                {SCRIPT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {book.rawPdfBlob && subTab === 'translated' && (
                <button
                  type="button"
                  onClick={() => setPreservePdfLayout((v) => !v)}
                  title="Preserve original PDF layout, columns, figures & margins"
                  className={`hidden md:flex h-[28px] px-2 rounded border text-[11px] font-medium items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                    preservePdfLayout
                      ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#EA580C]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  Layout
                </button>
              )}

              <button
                type="button"
                disabled={ocrRunning}
                onClick={() => handleRunOcr()}
                className="hidden md:flex h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] text-[11px] font-medium items-center gap-1 cursor-pointer"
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

          {totalPagesDisplay > 1 && (
            <div className="flex items-center gap-3 pt-0.5">
              <input
                type="range"
                min={1}
                max={totalPagesDisplay}
                value={currentPageDisplay}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (book.rawPdfBlob) {
                    navigateToPdfPage(val);
                  } else {
                    onSelectChapter(Math.min(totalChapters - 1, Math.max(0, val - 1)));
                  }
                }}
                aria-label="Slide through all document pages"
                className="flex-1 h-1.5 accent-[#9A3412] cursor-pointer"
              />
              <span className="hidden sm:inline text-[10px] font-mono text-[#78716C] dark:text-[#A8A095] whitespace-nowrap">
                Keys: ←/→ Page · +/- Zoom
              </span>
            </div>
          )}
        </div>
      )}

      {/* Main Content Body per active Sub-Tab */}
      <div ref={tabStageRef} className="bb-chapter-stage">
      {subTab === 'converter' ? (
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
      ) : subTab === 'chapters' ? (
        <section className="px-4 sm:px-6 py-6 space-y-2.5 max-w-2xl mx-auto">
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
      ) : subTab === 'original' || isDualPane ? (
        /* Original PDF Document Area + Listen {Target Language} directly underneath */
        <section
          className="px-3 sm:px-6 py-4 sm:py-6"
          onTouchStart={handleStageTouchStart}
          onTouchEnd={handleStageTouchEnd}
        >
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#1E1B18] overflow-hidden min-w-0 flex flex-col">
              <div className="px-3.5 py-2.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F8F5EE] dark:bg-[#23201C] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-[#57534E] dark:text-[#B8B0A4] block">
                    {pageHasNoEmbeddedText
                      ? 'Scanned Document · No Embedded Text'
                      : 'Original PDF Document · Without OCR'}
                  </span>
                  <div className="text-xs font-serif font-semibold text-[#1C1917] dark:text-[#F5F2EB] truncate">
                    {book.title} · Page {currentPageDisplay} of {totalPagesDisplay}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {book.rawPdfBlob && (
                    <button
                      type="button"
                      onClick={() => setShowLeftOriginalText((v) => !v)}
                      className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] text-[11px] font-medium text-[#44403C] dark:text-[#D6CEBE] whitespace-nowrap cursor-pointer"
                    >
                      {showLeftOriginalText ? 'Hide Text' : 'Text View'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (editingOriginal) {
                        setEditingOriginal(false);
                      } else {
                        setOriginalDraft(activeSourceParagraphs.join('\n\n'));
                        setEditingOriginal(true);
                        if (book.rawPdfBlob && !showLeftOriginalText) {
                          setShowLeftOriginalText(true);
                        }
                      }
                    }}
                    className={`h-[32px] px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                      editingOriginal
                        ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] text-[#44403C] dark:text-[#D6CEBE]'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                    {editingOriginal ? 'Editing Source' : 'Edit Text'}
                  </button>
                  <button
                    type="button"
                    disabled={originalModel.flatSentences.length === 0}
                    onClick={() => {
                      unlockAudioPlayback();
                      onClickOriginalSentence(0, originalModel.flatSentences);
                    }}
                    className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] disabled:opacity-45 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <Headphones className="w-3 h-3 text-[#9A3412]" />
                    Listen Original
                  </button>
                </div>
              </div>

              {book.rawPdfBlob && pageHasNoEmbeddedText && (
                <div className="px-3.5 py-2.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF5EA] dark:bg-[#26211B] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#57534E] dark:text-[#D6CFC4]">
                    This page has no embedded text. Extract text via OCR or transliterate Urdu directly into Devanagari.
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={ocrRunning}
                      onClick={() => handleRunOcr()}
                      className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] disabled:opacity-50 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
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
                      onClick={() => handleRunOcr({ transliterateUrduToDevanagari: true })}
                      className="h-[28px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[11px] font-medium text-[#FBF9F5] flex items-center gap-1 cursor-pointer"
                    >
                      <Languages className="w-3 h-3" />
                      OCR &amp; Transliterate (Urdu → Devanagari)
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

              <div className="p-3 sm:p-4 space-y-4 bb-page-stage">
                {book.rawPdfBlob ? (
                  <div ref={origPdfStageRef} className="flex flex-col items-center gap-5">
                    {visibleOriginalPdfPages.map((pgNum) => (
                      <div key={`${book.id}-orig-slot`} className="w-full flex flex-col items-center gap-1.5">
                        <PdfPageCanvas
                          key={`${book.id}-orig-canvas`}
                          pdfBlob={book.rawPdfBlob!}
                          pageNumber={pgNum}
                          zoomPercent={zoomPercent}
                          prefetchStepSize={1}
                          enablePrefetch={pgNum === pdfPage}
                          onCanvasReady={
                            pgNum === pdfPage
                              ? (canvas) => {
                                  pdfCanvasRef.current = canvas;
                                }
                              : undefined
                          }
                          onTotalPages={pgNum === pdfPage ? handleReportPdfTotalPages : undefined}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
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
                          Edit or correct source text directly, then save to update reading and translation.
                        </p>
                        <textarea
                          rows={9}
                          value={originalDraft}
                          onChange={(e) => setOriginalDraft(e.target.value)}
                          style={{ fontSize: `${Math.round(16 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                          dir={
                            book.language === 'ur' ||
                            book.language === 'ar' ||
                            scriptFilter === 'ara' ||
                            scriptFilter === 'urd'
                              ? 'rtl'
                              : 'ltr'
                          }
                          className="w-full p-3.5 rounded-md border border-[#B45309]/50 bg-[#FBF9F5] dark:bg-[#161412] font-serif leading-[1.85] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              const clean = originalDraft.trim();
                              if (!clean) return;
                              await onApplyOcrText(currentPageDisplay, clean);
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
                            onClick={() => setEditingOriginal(false)}
                            className="h-[40px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        style={{ fontSize: `${Math.round(16 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                        dir={
                          book.language === 'ur' ||
                          book.language === 'ar' ||
                          scriptFilter === 'ara' ||
                          scriptFilter === 'urd'
                            ? 'rtl'
                            : 'ltr'
                        }
                        className={`font-serif ${textScale === 'normal' ? 'leading-[1.78]' : 'leading-[1.95]'} space-y-3.5 select-text`}
                      >
                        {originalModel.paragraphSentences.map((para) => (
                          <p key={para.paraIndex} className="whitespace-pre-wrap">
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
                        ))}
                      </div>
                    )}
                    <div className="pt-3 border-t border-[#E5DEC9] dark:border-[#2E2924] text-center font-mono text-[11px] text-[#78716C] tabular-nums">
                      Page {currentPageDisplay} of {totalPagesDisplay}
                    </div>
                  </div>
                )}

                {book.rawPdfBlob && showLeftOriginalText && (
                  <div
                    ref={origSelectableRef}
                    className="rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FDFBF7] dark:bg-[#191613] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider font-semibold text-[#78716C]">
                      <span>
                        Selectable Page {currentPageDisplay} Text (Select word to lookup, or Edit to correct OCR)
                      </span>
                    </div>
                    {editingOriginal ? (
                      <div className="space-y-3">
                        <textarea
                          rows={8}
                          value={originalDraft}
                          onChange={(e) => setOriginalDraft(e.target.value)}
                          style={{ fontSize: `${Math.round(15 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                          dir={
                            book.language === 'ur' ||
                            book.language === 'ar' ||
                            scriptFilter === 'ara' ||
                            scriptFilter === 'urd'
                              ? 'rtl'
                              : 'ltr'
                          }
                          className="w-full p-3.5 rounded-md border border-[#B45309]/50 bg-[#FBF9F5] dark:bg-[#161412] font-serif leading-[1.82] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              const clean = originalDraft.trim();
                              if (!clean) return;
                              const paras = clean
                                .split(/\n{2,}/)
                                .map((p) => p.replace(/\s+/g, ' ').trim())
                                .filter(Boolean);
                              setDynamicPageParas(paras);
                              setProbedNoEmbeddedText(false);
                              await onApplyOcrText(currentPageDisplay, clean);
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
                            onClick={() => setEditingOriginal(false)}
                            className="h-[40px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        style={{ fontSize: `${Math.round(15 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                        dir={
                          book.language === 'ur' ||
                          book.language === 'ar' ||
                          scriptFilter === 'ara' ||
                          scriptFilter === 'urd'
                            ? 'rtl'
                            : 'ltr'
                        }
                        className={`font-serif ${textScale === 'normal' ? 'leading-[1.72]' : 'leading-[1.9]'} space-y-2.5 select-text`}
                      >
                        {originalModel.paragraphSentences.map((para) => (
                          <p
                            key={para.paraIndex}
                            onMouseUp={(e) => {
                              const sel = window.getSelection()?.toString().trim() || '';
                              if (sel.length >= 2 && sel.length <= 80) {
                                const rawOrig = activeSourceParagraphs[para.paraIndex] || sel;
                                onWordLookup(sel, rawOrig, e.clientX, e.clientY, book.language);
                              }
                            }}
                            className="whitespace-pre-wrap"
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
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Listen {Target Language} directly below the Original PDF document area */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={
                  preparingTargetAudio ||
                  (!book.rawPdfBlob &&
                    activeSourceParagraphs.length === 0 &&
                    translatedModel.flatSentences.length === 0)
                }
                onClick={handleListenTargetLanguage}
                className="h-[40px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-xs font-semibold flex items-center gap-2 whitespace-nowrap shadow-sm cursor-pointer transition-colors"
              >
                {preparingTargetAudio ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Headphones className="w-4 h-4" />
                )}
                {preparingTargetAudio
                  ? `Preparing ${targetMeta.shortLabel}…`
                  : isTranslatedAudio && !isPlaying && activeSentenceIndex > 0
                  ? `Resume ${targetMeta.shortLabel}`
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
                      onChangeSubTab('translated');
                    }}
                    className="h-[30px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] text-xs font-medium cursor-pointer"
                  >
                    Resume Translation
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      ) : (
        /* Translated {Language} Reader Sub-Tab */
        <section
          className="px-3 sm:px-6 py-4 sm:py-6"
          onTouchStart={handleStageTouchStart}
          onTouchEnd={handleStageTouchEnd}
        >
          <div className={`${book.rawPdfBlob && preservePdfLayout ? 'max-w-4xl' : 'max-w-3xl'} mx-auto space-y-4`}>
            <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#1E1B18] overflow-hidden min-w-0 flex flex-col">
              <div className="px-3.5 py-2.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F8F5EE] dark:bg-[#23201C] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#EA580C] block">
                    {targetMeta.name} Reader Document
                  </span>
                  <div className="text-xs font-serif font-semibold text-[#1C1917] dark:text-[#F5F2EB] truncate">
                    {book.title} · Page {currentPageDisplay} of {totalPagesDisplay}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {book.rawPdfBlob && preservePdfLayout && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowTranslationOverlay((v) => !v)}
                        title="Toggle non-destructive OCR/transliteration overlay on or off to view the raw scan"
                        className={`h-[32px] px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                          showTranslationOverlay
                            ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                            : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#44403C] dark:text-[#D6CEBE]'
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        {showTranslationOverlay ? 'Overlay On' : 'Raw Scan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowTranslatedText((v) => !v)}
                        className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] text-[11px] font-medium text-[#44403C] dark:text-[#D6CEBE] whitespace-nowrap cursor-pointer"
                      >
                        {showTranslatedText ? 'Hide Text' : 'Text View'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={translatedParas.length === 0 && !editingTranslated}
                    onClick={() => {
                      if (editingTranslated) {
                        setEditingTranslated(false);
                      } else {
                        setTranslatedDraft(translatedParas.join('\n\n'));
                        setEditingTranslated(true);
                        if (book.rawPdfBlob && preservePdfLayout && !showTranslatedText) {
                          setShowTranslatedText(true);
                        }
                      }
                    }}
                    className={`h-[32px] px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-45 ${
                      editingTranslated
                        ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] text-[#44403C] dark:text-[#D6CEBE]'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                    {editingTranslated ? 'Editing' : 'Edit Text'}
                  </button>
                </div>
              </div>

              {editingTranslated && (
                <div className="px-4 py-3 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#FDFBF7] dark:bg-[#191613] space-y-3">
                  <div className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                    Edit translated or transliterated text directly. Saved changes apply to reading and Listen aloud.
                  </div>
                  <textarea
                    rows={8}
                    value={translatedDraft}
                    onChange={(e) => setTranslatedDraft(e.target.value)}
                    dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                    style={{ fontSize: `${Math.round(16 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                    className="w-full p-3.5 rounded-md border border-[#B45309]/50 bg-[#FBF9F5] dark:bg-[#161412] font-serif leading-[1.85] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const editedParas = translatedDraft
                          .split(/\n{2,}/)
                          .map((p) => p.trim())
                          .filter(Boolean);
                        if (editedParas.length === 0) return;
                        setTranslatedParas(editedParas);
                        onCacheChapterTranslation(cacheKey, editedParas);
                        const rebuilt = buildSegmentedParagraphModel(editedParas, targetLang).flatSentences;
                        if (rebuilt.length > 0) {
                          onSyncTranslatedView?.(rebuilt, true);
                        }
                        setEditingTranslated(false);
                      }}
                      className="h-[40px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save Changes
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTranslated(false)}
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
                    className="h-[30px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium cursor-pointer shrink-0"
                  >
                    Resume {targetMeta.shortLabel} Translation
                  </button>
                </div>
              )}

              {book.rawPdfBlob && pageHasNoEmbeddedText && translationMode !== 'transliterate' && (
                <div className="px-3.5 py-2.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF5EA] dark:bg-[#26211B] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#57534E] dark:text-[#D6CFC4]">
                    Scanned PDF detected (no embedded text). Switch to phonetic Urdu → Devanagari transliteration via OCR?
                  </span>
                  <button
                    type="button"
                    disabled={ocrRunning}
                    onClick={() => handleRunOcr({ transliterateUrduToDevanagari: true })}
                    className="h-[28px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[11px] font-medium text-[#FBF9F5] flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {ocrRunning ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Languages className="w-3 h-3" />
                    )}
                    OCR &amp; Transliterate (Urdu → Devanagari)
                  </button>
                </div>
              )}

              <div className="p-3 sm:p-4 space-y-4 bb-page-stage">
                {book.rawPdfBlob && preservePdfLayout ? (
                  <div ref={transPdfStageRef} className="w-full">
                    <PdfPageCanvas
                      key={`${book.id}-tr-${showTranslationOverlay ? targetLang : 'raw'}-${translationMode}-${keepTechTerms ? '1' : '0'}-${simpleOutput ? '1' : '0'}`}
                      pdfBlob={book.rawPdfBlob}
                      pageNumber={pdfPage}
                      zoomPercent={zoomPercent}
                      sourceLang={book.language}
                      ocrLang={resolveEffectiveOcrLang(
                        scriptFilter,
                        book.language,
                        translationMode,
                        targetMeta.ocrLang,
                        pageHasNoEmbeddedText
                      )}
                      translateToLang={showTranslationOverlay ? targetLang : undefined}
                      translationMode={translationMode}
                      keepTechTerms={keepTechTerms}
                      simpleOutput={Boolean(simpleOutput)}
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
                        if (sourceParas.length > 0) {
                          setDynamicPageParas(sourceParas);
                          const pageKey = `${book.id}::${pgNum}`;
                          const existingPre = (book.pageParagraphs?.[pgNum - 1] || []).filter(
                            (p) => p.trim().length > 0
                          );
                          if (existingPre.length === 0 && !appliedOcrPagesRef.current.has(pageKey)) {
                            appliedOcrPagesRef.current.add(pageKey);
                            onApplyOcrText(pgNum, sourceParas.join('\n\n'));
                            setProbedNoEmbeddedText(false);
                          }
                        }
                        if (transParas.length > 0) {
                          setTranslatedParas(transParas);
                          onCacheChapterTranslation(cacheKey, transParas);
                          if (translationMode === 'transliterate') {
                            setShowTranslatedText(true);
                          }
                        }
                      }}
                    />
                  </div>
                ) : (
                  <div
                    ref={transPaperRef}
                    className="rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FDFBF7] dark:bg-[#191613] shadow-sm px-5 sm:px-7 py-6 space-y-4"
                  >
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-[#78716C] border-b border-[#E5DEC9] dark:border-[#2E2924] pb-2">
                      <span className="truncate max-w-full">
                        {book.title} ({targetMeta.shortLabel})
                      </span>
                    </div>

                    <div
                      style={{ fontSize: `${Math.round(16 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                      dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                      className={`font-serif ${textScale === 'normal' ? 'leading-[1.82]' : 'leading-[1.98]'} space-y-4 select-text`}
                    >
                      {translatedModel.byParagraph.length === 0 && pageHasNoEmbeddedText && !translating ? (
                        <div className="py-6 text-center space-y-3" dir="ltr">
                          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                            This page has no embedded text layer. Extract text with OCR to read or transliterate Urdu into Devanagari.
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <button
                              type="button"
                              disabled={ocrRunning}
                              onClick={() => handleRunOcr()}
                              className="h-[32px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                            >
                              Extract OCR Text
                            </button>
                            <button
                              type="button"
                              disabled={ocrRunning}
                              onClick={() => handleRunOcr({ transliterateUrduToDevanagari: true })}
                              className="h-[32px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-xs font-medium text-[#FBF9F5] cursor-pointer"
                            >
                              OCR &amp; Transliterate (Urdu → Devanagari)
                            </button>
                          </div>
                        </div>
                      ) : null}
                      {translatedModel.byParagraph.map((para, pIdx) => (
                        <p key={pIdx} className="whitespace-pre-wrap">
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
                      ))}
                    </div>

                    <div className="pt-3 border-t border-[#E5DEC9] dark:border-[#2E2924] text-center font-mono text-[11px] text-[#78716C] tabular-nums">
                      Page {currentPageDisplay} of {totalPagesDisplay} · {targetMeta.label}
                    </div>
                  </div>
                )}

                {book.rawPdfBlob && preservePdfLayout && showTranslatedText && (
                  <div
                    ref={transSelectableRef}
                    className="rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FDFBF7] dark:bg-[#191613] p-4 space-y-2.5"
                  >
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-[#78716C]">
                      Selectable Page {currentPageDisplay} {targetMeta.shortLabel} Text (Click sentence to listen or select word to lookup)
                    </div>
                    <div
                      style={{ fontSize: `${Math.round(15 * (zoomPercent / 115) * comfortMultiplier)}px` }}
                      dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                      className={`font-serif ${textScale === 'normal' ? 'leading-[1.78]' : 'leading-[1.95]'} space-y-3 select-text`}
                    >
                      {translatedModel.byParagraph.map((para, pIdx) => (
                        <p key={pIdx} className="whitespace-pre-wrap">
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
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Listen {Target Language} directly below the Hindi reader document area */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={
                  preparingTargetAudio ||
                  (!book.rawPdfBlob &&
                    activeSourceParagraphs.length === 0 &&
                    translatedModel.flatSentences.length === 0)
                }
                onClick={handleListenTargetLanguage}
                className="h-[40px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-xs font-semibold flex items-center gap-2 whitespace-nowrap shadow-sm cursor-pointer transition-colors"
              >
                {preparingTargetAudio ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Headphones className="w-4 h-4" />
                )}
                {preparingTargetAudio
                  ? `Preparing ${targetMeta.shortLabel}…`
                  : isTranslatedAudio && !isPlaying && activeSentenceIndex > 0
                  ? `Resume ${targetMeta.shortLabel}`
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
                    }}
                    className="h-[30px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] text-xs font-medium cursor-pointer"
                  >
                    Resume Translation
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
      </div>

      {/* End-of-Page Auto-Saved Continuation Bar & Floating Re-center Speaking Sentence Button */}
      {(subTab === 'original' || subTab === 'translated') && (
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-6 pt-2">
          <div className="pt-4 border-t border-[#D6CEBE] dark:border-[#3A342E] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <Check className="w-4 h-4 text-[#15803D] dark:text-[#22C55E] shrink-0" />
              <span>
                Page {currentPageDisplay} auto-saved · ready for seamless reading
              </span>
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

          <div className="sticky bottom-3 flex justify-end mt-3 pointer-events-none">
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
              className="pointer-events-auto h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5]/95 dark:bg-[#201D1A]/95 hover:bg-[#F3EFE6] shadow-md text-xs font-medium text-[#57534E] dark:text-[#D6CEBE] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#B45309]" />
              Re-center speaking sentence
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
