import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AuthGuard } from './components/AuthGuard';
import { AudiobookDock } from './components/AudiobookDock';
import { useAuth } from './contexts/AuthContext';
import { DrawerPanel } from './components/DrawerPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LibraryView } from './components/LibraryView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { ProAdBanner } from './components/AdSlot';
import { recognizeAndCacheScannedPageOverlay } from './components/PdfPageCanvas';
import { buildChapterSentenceModel, ReaderView } from './components/ReaderView';
import type { SaveFileModalConfirmPayload } from './components/SaveFileLanguageModal';
import { TopNav } from './components/TopNav';
import { ToastViewport, type ToastItem, type ToastTone } from './components/ToastViewport';
import { WelcomeView } from './components/WelcomeView';
import { WordPopover } from './components/WordPopover';
import { WorldBooksView, type WorldBookActionMode } from './components/WorldBooksView';

const ExportPdfView = lazy(() =>
  import('./components/ExportPdfView').then((m) => ({ default: m.ExportPdfView }))
);
const QuranView = lazy(() =>
  import('./components/QuranView').then((m) => ({ default: m.QuranView }))
);
const StorefrontView = lazy(() =>
  import('./components/StorefrontView').then((m) => ({ default: m.StorefrontView }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const CustomizeManagerModal = lazy(() =>
  import('./components/CustomizeManagerModal').then((m) => ({ default: m.CustomizeManagerModal }))
);
const GlobalCommandPalette = lazy(() =>
  import('./components/GlobalCommandPalette').then((m) => ({ default: m.GlobalCommandPalette }))
);
const KeyboardShortcutsModal = lazy(() =>
  import('./components/KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal }))
);
const NeuralVoiceStudioModal = lazy(() =>
  import('./components/NeuralVoiceStudioModal').then((m) => ({ default: m.NeuralVoiceStudioModal }))
);
const ProSubscriptionModal = lazy(() =>
  import('./components/ProSubscriptionModal').then((m) => ({ default: m.ProSubscriptionModal }))
);
const SaveFileLanguageModal = lazy(() =>
  import('./components/SaveFileLanguageModal').then((m) => ({ default: m.SaveFileLanguageModal }))
);
const ScanCopyQuickModal = lazy(() =>
  import('./components/ScanCopyQuickModal').then((m) => ({ default: m.ScanCopyQuickModal }))
);
const VoiceTranslatorModal = lazy(() =>
  import('./components/VoiceTranslatorModal').then((m) => ({ default: m.VoiceTranslatorModal }))
);

const LazyViewFallback: React.FC<{ label?: string }> = ({ label = 'Loading view…' }) => (
  <div className="mx-auto max-w-5xl px-4 py-16 flex items-center justify-center text-sm text-[#78716C] dark:text-[#A8A29E]">
    <span className="inline-block h-4 w-4 rounded-full border-2 border-[#9A3412] border-t-transparent animate-spin mr-2.5" />
    <span>{label}</span>
  </div>
);
import { findWorldLanguage } from './data/languages';
import { useOnlineStatus } from './hooks/usePWA';
import { createSafeId } from './utils/id';
import {
  ambientSoundEngine,
  DEFAULT_AMBIENT_SETTINGS,
} from './services/ambientSoundEngine';
import { downloadChapterAudioMp3 } from './services/audioDownloader';
import {
  AudiobookEngine,
  cacheChapterAudioOffline,
  listBrowserVoices,
  resolveSpeechLang,
  unlockAudioPlayback,
  type BrowserVoiceInfo,
} from './services/audiobookEngine';
import {
  computeSeekTargetIndex,
  findSentenceIndexAtTime,
  registerMediaSessionHandlers,
  syncMediaSessionMetadata,
  syncMediaSessionPlaybackState,
  syncMediaSessionPosition,
} from './services/mediaSessionManager';
import {
  resolveVoiceProfileBinding,
  useAppCustomization,
} from './services/customizationStore';
import { generateTypographicCoverSvg } from './services/coverCropper';
import {
  isDirectPrintPlaceholderBook,
  isLegacySyntheticBookPdf,
  reconcilePageCountMonotonic,
} from './services/documentMetadata';
import {
  deleteBookmark,
  deleteBook,
  deleteVocabulary,
  exportBackupJson,
  getAllBookmarks,
  getAllBooks,
  getAllProgress,
  getAllTranslatedCache,
  getAllVocabulary,
  getOfflineAudioCacheCount,
  importBackupJson,
  loadPersistedVoiceProfilePrefs,
  reconcileAndUpgradeStoredBooksInBackground,
  saveBook,
  saveBookmark,
  savePersistedVoiceProfilePrefs,
  saveProgress,
  saveTranslatedCacheBatch,
  saveTranslatedCacheEntry,
  saveVocabulary,
  seedInitialBooksIfEmpty,
  toggleVocabularyMastered,
} from './services/db';
import {
  detectTextLanguage,
  ensureBookHasOriginalPdf,
  parseUploadedFile,
} from './services/parsers';
import {
  extractPdfSinglePageParagraphs,
  scheduleAdjacentPdfPrefetch,
} from './services/pdfPageCache';
import { hasReadablePdfParagraphs } from './services/pdfLayoutEngine';
import { detectPartialVolumeMarker } from './services/searchRelevance';
import {
  buildTranslationCacheKey,
  extractBookIdFromTranslationCacheKey,
  loadLibrarySnapshot,
  loadProgressSnapshot,
  loadSessionPrefs,
  resolveResumeBookTarget,
  saveLibrarySnapshot,
  saveProgressSnapshot,
  saveSessionPrefs,
  SESSION_PREFS_STORAGE_KEY,
} from './services/sessionStateStore';
import { recordReadingActivity, recordTranslatedPage } from './services/readingStats';
import { safeStorage } from './services/safeStorage';
import {
  MAX_SPEECH_RATE,
  MIN_SPEECH_RATE,
  SPEECH_RATE_STEP,
} from './services/speechProsody';
import {
  activateProPlan,
  loadAdBannerDismissed,
  loadProSubscriptionState,
  resetProPlanToFree,
  setAdBannerDismissed,
  trackRevenueEvent,
} from './services/monetization';
import {
  DEFAULT_CLOUD_TIMEOUT_MS,
  deriveFirebaseSyncStatus,
  ensureAndLoadUserProfile,
  isTimeoutError,
  isUserVerifiedForCloudSync,
  loadCloudLibraryBooks,
  loadCloudProgressList,
  loadCloudTranslations,
  syncLibraryBookToCloud,
  syncReadingProgressWithTimeout,
  syncTranslationToCloud,
  syncVerifiedProSubscriptionToCloud,
  toSafeFirestoreDocId,
  validateHttpUrl,
  withTimeout,
  type CloudProgressPayload,
} from './services/firebaseService';
import {
  enqueueSyncTask,
  flushSyncQueue,
  getPendingSyncCount,
  subscribeSyncQueue,
} from './services/offlineSyncQueue';
import { getOptimizationPolicy, useResourceOptimizer } from './services/resourceOptimizer';
import { translateParagraphsAligned, translateTextCascaded } from './services/translator';
import { KeyedActionLock } from './utils/actionLock';
import { triggerBlobDownload } from './utils/sandboxDownload';
import {
  cacheParsedWorldBookScanCopy,
  downloadFullPdfForWorldBook,
  downloadTranslatedWorldBookFile,
  fetchQuickViewPreview,
  getCachedScanCopy,
  importBookFromDirectUrl,
  importWorldBook,
  importWorldBookDirectPrint,
  loadScanCopyForWorldBook,
  type QuickViewPreviewData,
  type ScanCopyPayload,
} from './services/worldBooks';
import type {
  AmbientSoundSettings,
  AppTab,
  BookmarkRecord,
  BookRecord,
  ReaderSubTab,
  ReadingProgress,
  SleepTimerOption,
  StudioTone,
  StudioVoiceCategory,
  TranslationMode,
  VocabularyRecord,
  VoiceMode,
  VoicePersona,
  WordLookupState,
  WorldBookResult,
} from './types';

export default function App() {
  const initialSessionPrefs = useMemo(() => loadSessionPrefs(), []);
  const initialSnapshotBooks = useMemo(() => loadLibrarySnapshot(), []);
  const initialSnapshotProgress = useMemo(() => loadProgressSnapshot(), []);
  const initialBootResume = useMemo(
    () =>
      resolveResumeBookTarget(
        initialSnapshotBooks,
        initialSnapshotProgress,
        initialSessionPrefs,
        undefined,
        { initialBoot: true }
      ),
    [initialSnapshotBooks, initialSnapshotProgress, initialSessionPrefs]
  );
  const initialSessionPrefsRef = useRef(initialSessionPrefs);
  const hadSavedSessionPrefsRef = useRef<boolean>(
    typeof window !== 'undefined' && Boolean(safeStorage.getItem(SESSION_PREFS_STORAGE_KEY))
  );
  const userModifiedVoicePrefsRef = useRef<boolean>(false);
  const hasHydratedDbRef = useRef(false);
  const welcomeUploadInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<AppTab>(initialSessionPrefs.activeTab);
  const [readerSubTab, setReaderSubTab] = useState<ReaderSubTab>(
    initialBootResume.book ? initialBootResume.readerSubTab : initialSessionPrefs.readerSubTab
  );
  const [lastReadingSubTab, setLastReadingSubTab] = useState<'original' | 'translated'>(
    initialSessionPrefs.lastReadingSubTab
  );
  const [targetLang, setTargetLang] = useState<string>(initialSessionPrefs.targetLang);
  const [translationMode, setTranslationMode] = useState<TranslationMode>(
    initialSessionPrefs.translationMode
  );
  const [keepTechTerms, setKeepTechTerms] = useState<boolean>(initialSessionPrefs.keepTechTerms);
  const [simpleOutput, setSimpleOutput] = useState<boolean>(initialSessionPrefs.simpleOutput);
  const [isDualPane, setIsDualPane] = useState<boolean>(
    initialBootResume.book ? initialBootResume.isDualPane : initialSessionPrefs.isDualPane
  );
  const [darkMode, setDarkMode] = useState<boolean>(initialSessionPrefs.darkMode);

  const [books, setBooks] = useState<BookRecord[]>(() => initialSnapshotBooks);
  const [isBootHydrating, setIsBootHydrating] = useState<boolean>(true);
  const [activeBookId, setActiveBookId] = useState<string | null>(
    initialBootResume.book?.id ?? initialSessionPrefs.activeBookId
  );
  const [chapterIndex, setChapterIndex] = useState<number>(
    initialBootResume.book ? initialBootResume.chapterIndex : initialSessionPrefs.chapterIndex
  );
  const [sentenceIndex, setSentenceIndex] = useState<number>(
    initialBootResume.book ? initialBootResume.sentenceIndex : initialSessionPrefs.sentenceIndex
  );
  const [pdfPage, setPdfPage] = useState<number>(
    initialBootResume.book ? initialBootResume.pdfPage : initialSessionPrefs.pdfPage
  );
  const [activeWordTokenIndex, setActiveWordTokenIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isTranslatedAudio, setIsTranslatedAudio] = useState<boolean>(
    initialBootResume.book
      ? initialBootResume.isTranslatedAudio
      : initialSessionPrefs.isTranslatedAudio
  );
  const [pendingAutoListenTranslated, setPendingAutoListenTranslated] = useState<boolean>(false);
  const [customAudioTitle, setCustomAudioTitle] = useState<string | null>(null);

  // Modular extensible customization state (add/remove personas, languages, sleep presets, dock modules)
  const {
    state: customState,
    activePersonas,
    activeLanguages,
  } = useAppCustomization();
  const activePersonasRef = useRef(activePersonas);
  activePersonasRef.current = activePersonas;

  // Full Audio Dock controls
  const [rate, setRate] = useState<number>(initialSessionPrefs.rate);
  const pitch = 1.0;
  const [volume, setVolume] = useState<number>(initialSessionPrefs.volume);
  const [personaId, setPersonaId] = useState<string>(() => {
    const targetName = (initialSessionPrefs.personaName || '').trim().toLowerCase();
    return (
      activePersonas.find((p) => p.id === initialSessionPrefs.personaId)?.id ||
      (targetName
        ? activePersonas.find(
            (p) =>
              (p.name || '').trim().toLowerCase() === targetName ||
              p.label.split('·')[0].trim().toLowerCase() === targetName
          )?.id
        : undefined) ||
      activePersonas.find((p) => p.id === 'meera')?.id ||
      activePersonas[0]?.id ||
      'meera'
    );
  });
  const [studioCategory, setStudioCategory] = useState<StudioVoiceCategory>(
    initialSessionPrefs.studioCategory
  );
  const [studioTone, setStudioTone] = useState<StudioTone>(initialSessionPrefs.studioTone);
  const [autoTone, setAutoTone] = useState<boolean>(initialSessionPrefs.autoTone ?? true);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('neural');
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');
  const [availableVoices, setAvailableVoices] = useState<BrowserVoiceInfo[]>([]);
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>(initialSessionPrefs.sleepOption);
  const [sleepRemainingSeconds, setSleepRemainingSeconds] = useState<number | null>(null);
  const [downloadingAudioPct, setDownloadingAudioPct] = useState<number | null>(null);
  const [offlineCachePct, setOfflineCachePct] = useState<number | null>(null);
  const [cachedAudioClipsCount, setCachedAudioClipsCount] = useState<number>(0);
  const isOnline = useOnlineStatus();
  const { state: optimizerState, policy: optimizationPolicy } = useResourceOptimizer();
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => getPendingSyncCount());
  const [audioCheckpoint, setAudioCheckpoint] = useState<{
    bookId: string | null;
    chapterIndex: number;
    sentenceIndex: number;
    pdfPage: number;
    isTranslated: boolean;
    targetLang: string;
    updatedAt: number;
  }>(() => ({
    bookId: initialSessionPrefs.audioBookId,
    chapterIndex: initialSessionPrefs.audioChapterIndex,
    sentenceIndex: initialSessionPrefs.audioSentenceIndex,
    pdfPage: initialSessionPrefs.audioPdfPage,
    isTranslated: initialSessionPrefs.audioIsTranslated,
    targetLang: initialSessionPrefs.audioTargetLang,
    updatedAt: initialSessionPrefs.audioUpdatedAt,
  }));
  const [voiceStudioOpen, setVoiceStudioOpen] = useState<boolean>(false);
  const [voiceTranslatorOpen, setVoiceTranslatorOpen] = useState<boolean>(false);
  const [customizeOpen, setCustomizeOpen] = useState<boolean>(false);
  const [proState, setProState] = useState(() => loadProSubscriptionState());
  const [proModalOpen, setProModalOpen] = useState<boolean>(false);
  const {
    user: authUser,
    profileRevision,
    authReady,
    authModalOpen,
    openAuthModal,
    closeAuthModal,
    registerLogoutResetHandler,
  } = useAuth();
  const [isCloudSyncing, setIsCloudSyncing] = useState<boolean>(false);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<number | null>(null);
  const hasHydratedCloudForUidRef = useRef<string | null>(null);
  const wasOnlineRef = useRef<boolean>(isOnline);
  const [adBannerDismissed, setAdBannerDismissedState] = useState<boolean>(() =>
    loadAdBannerDismissed()
  );
  const [storeInitialQuery, setStoreInitialQuery] = useState<string>('');
  const [worldInitialQuery, setWorldInitialQuery] = useState<string>('');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [isTransitioningAudio, setIsTransitioningAudio] = useState<boolean>(false);
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(() => {
    try {
      return safeStorage.getItem('bhashabook_keep_awake_v1') === 'true';
    } catch {
      return false;
    }
  });
  const lastNonZeroVolumeRef = useRef<number>(volume > 0 ? volume : 1.0);
  if (volume > 0) {
    lastNonZeroVolumeRef.current = volume;
  }
  const [quranInitialWorkspaceTab, setQuranInitialWorkspaceTab] = useState<
    'reader' | 'tafsir' | 'hadith' | 'books' | 'study_hub' | null
  >(null);
  const [ambientSettings, setAmbientSettings] = useState<AmbientSoundSettings>(() => {
    if (typeof window === 'undefined') return { ...DEFAULT_AMBIENT_SETTINGS };
    try {
      const raw = safeStorage.getItem('bhashabook_ambient_v1');
      if (!raw) return { ...DEFAULT_AMBIENT_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<AmbientSoundSettings>;
      return {
        enabled: Boolean(parsed.enabled),
        onlyDuringNarration:
          typeof parsed.onlyDuringNarration === 'boolean'
            ? parsed.onlyDuringNarration
            : DEFAULT_AMBIENT_SETTINGS.onlyDuringNarration,
        rain:
          typeof parsed.rain === 'number' ? parsed.rain : DEFAULT_AMBIENT_SETTINGS.rain,
        library:
          typeof parsed.library === 'number'
            ? parsed.library
            : DEFAULT_AMBIENT_SETTINGS.library,
        fireplace:
          typeof parsed.fireplace === 'number'
            ? parsed.fireplace
            : DEFAULT_AMBIENT_SETTINGS.fireplace,
      };
    } catch {
      return { ...DEFAULT_AMBIENT_SETTINGS };
    }
  });

  const [progressMap, setProgressMap] = useState<Record<string, ReadingProgress>>(
    () => initialSnapshotProgress
  );
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [vocabulary, setVocabulary] = useState<VocabularyRecord[]>([]);
  const [translatedCache, setTranslatedCache] = useState<Record<string, string[]>>({});
  const [fullBookProgress, setFullBookProgress] = useState<{ current: number; total: number } | null>(null);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [importProgress, setImportProgress] = useState<{ stage: string; percent: number } | null>(null);
  const [importingWorldId, setImportingWorldId] = useState<string | null>(null);
  const [importingActionMode, setImportingActionMode] = useState<WorldBookActionMode | null>(null);
  const [downloadingWorldFileId, setDownloadingWorldFileId] = useState<string | null>(null);
  const [downloadingOriginalId, setDownloadingOriginalId] = useState<string | null>(null);
  const [saveModalTarget, setSaveModalTarget] = useState<{
    item: WorldBookResult;
    category: string;
  } | null>(null);
  const [scanModalState, setScanModalState] = useState<{
    book: WorldBookResult;
    category: string;
    preview: QuickViewPreviewData | null;
    previewLoading: boolean;
    payload: ScanCopyPayload | null;
    loading: boolean;
    progress: { stage: string; percent: number } | null;
    error: string | null;
  } | null>(null);
  const [wordLookup, setWordLookup] = useState<WordLookupState | null>(null);
  const [savedVocabKey, setSavedVocabKey] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [statsRevision, setStatsRevision] = useState<number>(0);
  const [isDocumentVisible, setIsDocumentVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const lookupAbortRef = useRef<AbortController | null>(null);
  const fullBookAbortRef = useRef<AbortController | null>(null);
  const saveModalAbortRef = useRef<AbortController | null>(null);
  const scanCopyAbortRef = useRef<AbortController | null>(null);
  const offlineCacheAbortRef = useRef<AbortController | null>(null);
  const worldActionLockRef = useRef<boolean>(false);
  const actionLockRef = useRef<KeyedActionLock>(new KeyedActionLock());

  const savedBookUrls = useMemo(() => {
    const keys = new Set<string>();
    const bookmarkedIds = new Set(bookmarks.map((bm) => bm.bookId));
    for (const b of books) {
      if (!bookmarkedIds.has(b.id)) continue;
      if (b.id) keys.add(b.id);
      if (b.sourceUrl) keys.add(b.sourceUrl);
      if (b.title && b.author) {
        keys.add(`${b.title.trim().toLowerCase()}::${b.author.trim().toLowerCase()}`);
      }
    }
    return keys;
  }, [books, bookmarks]);

  const targetLangName = useMemo(
    () => findWorldLanguage(targetLang)?.name || 'Hindi',
    [targetLang]
  );

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) || null,
    [books, activeBookId]
  );

  const activeChapter = activeBook?.chapters[chapterIndex] || null;

  const originalSentenceModel = useMemo(() => {
    if (!activeBook || !activeChapter) return { flatSentences: [], paragraphSentences: [] };
    return buildChapterSentenceModel(activeChapter.paragraphs, activeBook.language);
  }, [activeBook, activeChapter]);

  const [translatedQueueSentences, setTranslatedQueueSentences] = useState<string[]>([]);
  const [customOriginalSentences, setCustomOriginalSentences] = useState<string[] | null>(null);

  const activeSentences = isTranslatedAudio
    ? translatedQueueSentences
    : customOriginalSentences || originalSentenceModel.flatSentences;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', darkMode);
    }
  }, [darkMode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => setIsDocumentVisible(!document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  useEffect(() => {
    if (activeTab !== 'reader') {
      lookupAbortRef.current?.abort();
    }
  }, [activeTab]);

  useEffect(() => {
    const isReadingVisibleBook = isDocumentVisible && activeTab === 'reader' && Boolean(activeBook);
    if (!isPlaying && !isReadingVisibleBook) return;

    let lastTickMs = Date.now();
    const flushActivity = () => {
      const now = Date.now();
      const elapsedSec = (now - lastTickMs) / 1000;
      if (elapsedSec < 1) return;
      lastTickMs = now;
      recordReadingActivity(elapsedSec, {
        isListening: isPlaying,
        playbackRate: rate,
      });
      setStatsRevision((rev) => rev + 1);
    };

    const intervalMs = optimizationPolicy.activityFlushMs;
    const timer = window.setInterval(flushActivity, intervalMs);
    return () => {
      window.clearInterval(timer);
      flushActivity();
    };
  }, [isPlaying, rate, isDocumentVisible, activeTab, activeBook, optimizationPolicy.activityFlushMs]);

  useEffect(() => {
    if (readerSubTab === 'original' || readerSubTab === 'translated') {
      setLastReadingSubTab(readerSubTab);
    }
  }, [readerSubTab]);

  const activePersonaName = useMemo(() => {
    const matched =
      activePersonas.find((p) => p.id === personaId) ||
      activePersonas.find((p) => p.id === 'meera') ||
      activePersonas[0];
    if (!matched) return 'Meera';
    return (matched.name || matched.label.split('·')[0] || 'Meera').trim();
  }, [activePersonas, personaId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!getOptimizationPolicy().allowOverlayPrefetch) return;
    const warmSecondaryViews = () => {
      void import('./components/QuranView').catch(() => {});
      void import('./components/StorefrontView').catch(() => {});
      void import('./components/ExportPdfView').catch(() => {});
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const idleId = w.requestIdleCallback(warmSecondaryViews, { timeout: 2500 });
      return () => w.cancelIdleCallback?.(idleId);
    }
    const timerId = window.setTimeout(warmSecondaryViews, 1500);
    return () => window.clearTimeout(timerId);
  }, []);

  useEffect(() => {
    const globalPatch = {
      activeTab,
      readerSubTab,
      lastReadingSubTab,
      isDualPane,
      darkMode,
      targetLang,
      translationMode,
      keepTechTerms,
      simpleOutput,
      isTranslatedAudio,
      rate,
      pitch,
      volume,
      personaId,
      personaName: activePersonaName,
      studioCategory,
      studioTone,
      autoTone,
      voiceMode,
      selectedVoiceURI,
      sleepOption,
      audioBookId: audioCheckpoint.bookId,
      audioChapterIndex: audioCheckpoint.chapterIndex,
      audioSentenceIndex: audioCheckpoint.sentenceIndex,
      audioPdfPage: audioCheckpoint.pdfPage,
      audioIsTranslated: audioCheckpoint.isTranslated,
      audioTargetLang: audioCheckpoint.targetLang,
      audioUpdatedAt: audioCheckpoint.updatedAt,
    };
    if (hasHydratedDbRef.current) {
      saveSessionPrefs({
        ...globalPatch,
        activeBookId,
        chapterIndex,
        sentenceIndex,
        pdfPage,
      });
    } else {
      saveSessionPrefs(globalPatch);
    }
    if (hasHydratedDbRef.current || userModifiedVoicePrefsRef.current) {
      void savePersistedVoiceProfilePrefs({
        personaId,
        personaName: activePersonaName,
        pitch,
        rate,
        volume,
        studioCategory,
        studioTone,
        voiceMode,
        selectedVoiceURI,
      });
    }
  }, [
    activeTab,
    readerSubTab,
    lastReadingSubTab,
    isDualPane,
    darkMode,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    activeBookId,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    isTranslatedAudio,
    rate,
    pitch,
    volume,
    personaId,
    activePersonaName,
    studioCategory,
    studioTone,
    autoTone,
    voiceMode,
    selectedVoiceURI,
    sleepOption,
    audioCheckpoint,
  ]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showNotice = useCallback(
    (
      msg: string,
      explicitTone?: ToastTone,
      options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
    ) => {
      const trimmed = msg.trim();
      if (!trimmed) return;

      const resolvedTone: ToastTone =
        explicitTone ||
        (/\b(fail(ed)?|unable|error|unavailable|timed?\s*out)\b/i.test(trimmed)
          ? 'error'
          : /\b(saved|restored|exported|downloaded|pinned|applied|cached|completed|synced)\b/i.test(trimmed)
          ? 'success'
          : 'info');

      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => {
        if (prev.length > 0 && prev[prev.length - 1].message === trimmed && !options?.actionLabel) {
          return prev;
        }
        const next: ToastItem[] = [
          ...prev,
          {
            id,
            message: trimmed,
            tone: resolvedTone,
            actionLabel: options?.actionLabel,
            onAction: options?.onAction,
          },
        ];
        if (next.length > 3) {
          const evicted = next.slice(0, next.length - 3);
          evicted.forEach((item) => {
            const t = toastTimersRef.current.get(item.id);
            if (t !== undefined) {
              window.clearTimeout(t);
              toastTimersRef.current.delete(item.id);
            }
          });
          return next.slice(-3);
        }
        return next;
      });

      const timerId = window.setTimeout(() => {
        dismissToast(id);
      }, options?.durationMs ?? (options?.actionLabel ? 7500 : 3800));
      toastTimersRef.current.set(id, timerId);
    },
    [dismissToast]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSwUpdate = () => {
      showNotice('A newer app update is cached and will activate automatically on reload.', 'info');
    };
    window.addEventListener('bhasha-sw-update', handleSwUpdate);
    return () => {
      window.removeEventListener('bhasha-sw-update', handleSwUpdate);
    };
  }, [showNotice]);

  // Load browser speech synthesis voices dynamically
  useEffect(() => {
    const langHint = isTranslatedAudio ? targetLang : activeBook?.language || 'en';
    const refreshVoices = () => {
      setAvailableVoices(listBrowserVoices(langHint, voiceMode));
    };
    refreshVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = refreshVoices;
    }
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, [isTranslatedAudio, targetLang, activeBook?.language, voiceMode]);

  const continuePlaybackHandlerRef = useRef<(() => Promise<boolean> | boolean | void) | null>(null);
  const cancelContinuationRef = useRef<(() => void) | null>(null);
  const preserveOriginalPageQueueRef = useRef<boolean>(false);
  const preserveQueueOnNextBookChangeRef = useRef<string | null>(null);

  const stateRef = useRef({
    activeBook,
    activeBookId,
    activeTab,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    activeSentences,
    customAudioTitle,
    rate,
    isPlaying,
    isTranslatedAudio,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    sleepOption,
  });
  stateRef.current = {
    activeBook,
    activeBookId,
    activeTab,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    activeSentences,
    customAudioTitle,
    rate,
    isPlaying,
    isTranslatedAudio,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    sleepOption,
  };

  useEffect(() => {
    if (!hasHydratedDbRef.current || !isPlaying || !activeBookId || customAudioTitle) return;
    setAudioCheckpoint({
      bookId: activeBookId,
      chapterIndex,
      sentenceIndex,
      pdfPage,
      isTranslated: isTranslatedAudio,
      targetLang,
      updatedAt: Date.now(),
    });
  }, [
    isPlaying,
    activeBookId,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    isTranslatedAudio,
    targetLang,
    customAudioTitle,
  ]);

  const lastFallbackToastAtRef = useRef<number>(0);

  const engineRef = useRef<AudiobookEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AudiobookEngine({
      onSentenceChange: (idx) => {
        setSentenceIndex(idx);
      },
      onWordChange: (tokIdx) => {
        setActiveWordTokenIndex(tokIdx);
      },
      onPlayStateChange: (playing, reason) => {
        setIsPlaying(playing);
        const cur = stateRef.current;
        if (
          (playing || reason === 'manual' || reason === 'system') &&
          cur.activeBookId &&
          !cur.customAudioTitle
        ) {
          setAudioCheckpoint({
            bookId: cur.activeBookId,
            chapterIndex: cur.chapterIndex,
            sentenceIndex: cur.sentenceIndex,
            pdfPage: cur.pdfPage,
            isTranslated: cur.isTranslatedAudio,
            targetLang: cur.targetLang,
            updatedAt: Date.now(),
          });
        }
      },
      onFallbackNotice: (mode) => {
        const now = Date.now();
        if (now - lastFallbackToastAtRef.current < 15000) return;
        lastFallbackToastAtRef.current = now;
        if (mode === 'offline-local') {
          showNotice('Network unavailable — continuing playback seamlessly with offline voice.');
        } else if (mode === 'neural-restored') {
          showNotice('Connection restored — Natural Voice playback resumed.');
        }
      },
      onChapterComplete: async (): Promise<boolean> => {
        const cur = stateRef.current;
        if (cur.sleepOption === 'chapter') {
          setSleepOption('off');
          setSleepRemainingSeconds(null);
          return false;
        }
        setIsTransitioningAudio(true);
        try {
          if (cur.activeTab === 'reader' && continuePlaybackHandlerRef.current) {
            const handled = await continuePlaybackHandlerRef.current();
            return handled !== false;
          }
          if (!cur.activeBook) return false;

          // Cross-tab PDF page-by-page auto-advance when user is minimized or on Library/World tab
          if (cur.activeBook.rawPdfBlob && cur.activeBook.rawPdfBlob.size >= 64) {
            const totalPages = Math.max(
              1,
              cur.activeBook.totalPages || cur.activeBook.chapters.length || 1
            );
            for (let candPage = cur.pdfPage + 1; candPage <= totalPages; candPage++) {
              if (candPage > cur.pdfPage + 1) {
                await new Promise((r) => window.setTimeout(r, 0));
              }
              let sourceParas = (cur.activeBook.pageParagraphs?.[candPage - 1] || []).filter(
                (p) => p.trim().length > 0
              );
              if (sourceParas.length > 0 && !hasReadablePdfParagraphs(sourceParas)) {
                sourceParas = [];
              }
              if (sourceParas.length === 0) {
                try {
                  sourceParas = await extractPdfSinglePageParagraphs(cur.activeBook.rawPdfBlob, candPage);
                } catch {
                  sourceParas = [];
                }
              }
              if (sourceParas.length === 0) continue;

            const matchedChap = cur.activeBook.chapters.findIndex(
              (c) =>
                typeof c.startPage === 'number' &&
                candPage >= c.startPage &&
                (typeof c.endPage !== 'number' || candPage <= c.endPage)
            );
            const targetChap = matchedChap !== -1 ? matchedChap : cur.chapterIndex;

            if (cur.isTranslatedAudio) {
              const candKey = buildTranslationCacheKey(
                cur.activeBook.id,
                `page-${candPage}`,
                cur.targetLang,
                cur.translationMode,
                cur.keepTechTerms,
                cur.simpleOutput
              );
              const fallbackKey = `${cur.activeBook.id}::page-${candPage}::${cur.targetLang}`;
              let transParas = cur.translatedCache[candKey] || cur.translatedCache[fallbackKey] || [];
              if (
                transParas.length === 0 &&
                (typeof navigator === 'undefined' || navigator.onLine !== false)
              ) {
                try {
                  transParas = await translateParagraphsAligned(
                    sourceParas,
                    cur.activeBook.language || 'auto',
                    cur.targetLang,
                    () => {},
                    undefined,
                    {
                      mode: cur.translationMode,
                      keepTechTerms: cur.keepTechTerms,
                      simple: cur.simpleOutput,
                    }
                  );
                  if (transParas.length > 0) {
                    setTranslatedCache((prev) => ({
                      ...prev,
                      [candKey]: transParas,
                      [fallbackKey]: transParas,
                    }));
                    void saveTranslatedCacheBatch([
                      { key: candKey, bookId: cur.activeBook!.id, paragraphs: transParas },
                      { key: fallbackKey, bookId: cur.activeBook!.id, paragraphs: transParas },
                    ]);
                  }
                } catch {
                  transParas = [];
                }
              }
              const transSents = buildChapterSentenceModel(transParas, cur.targetLang).flatSentences;
              if (transSents.length > 0) {
                setChapterIndex(targetChap);
                setPdfPage(candPage);
                setSentenceIndex(0);
                setTranslatedQueueSentences(transSents);
                engineRef.current?.setQueue(transSents, resolveSpeechLang(cur.targetLang), 0);
                engineRef.current?.play(0);
                return true;
              }
            }

            const origSents = buildChapterSentenceModel(
              sourceParas,
              cur.activeBook.language || 'en'
            ).flatSentences;
            if (origSents.length > 0) {
              preserveOriginalPageQueueRef.current = true;
              setIsTranslatedAudio(false);
              setCustomOriginalSentences(origSents);
              setChapterIndex(targetChap);
              setPdfPage(candPage);
              setSentenceIndex(0);
              engineRef.current?.setQueue(
                origSents,
                resolveSpeechLang(cur.activeBook.language || 'en'),
                0
              );
              engineRef.current?.play(0);
              return true;
            }
          }
          return false;
        }

        const nextChap = cur.chapterIndex + 1;
        if (nextChap >= cur.activeBook.chapters.length) return false;

        const nextChapObj = cur.activeBook.chapters[nextChap];
        const nextPdfPage = Math.max(1, nextChapObj?.startPage || nextChap + 1);

        if (cur.isTranslatedAudio) {
          const candKey = buildTranslationCacheKey(
            cur.activeBook.id,
            nextChap,
            cur.targetLang,
            cur.translationMode,
            cur.keepTechTerms,
            cur.simpleOutput
          );
          const fallbackKey = `${cur.activeBook.id}::${nextChap}::${cur.targetLang}`;
          const cachedParas = cur.translatedCache[candKey] || cur.translatedCache[fallbackKey];
          if (cachedParas && cachedParas.length > 0) {
            const transSents = buildChapterSentenceModel(cachedParas, cur.targetLang).flatSentences;
            if (transSents.length > 0) {
              setChapterIndex(nextChap);
              setPdfPage(nextPdfPage);
              setSentenceIndex(0);
              setTranslatedQueueSentences(transSents);
              engineRef.current?.setQueue(transSents, resolveSpeechLang(cur.targetLang), 0);
              engineRef.current?.play(0);
              return true;
            }
          }

          const chapParas = nextChapObj?.paragraphs || [];
          if (chapParas.length > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
            try {
              const translated = await translateParagraphsAligned(
                chapParas,
                cur.activeBook.language || 'auto',
                cur.targetLang,
                () => {},
                undefined,
                {
                  mode: cur.translationMode,
                  keepTechTerms: cur.keepTechTerms,
                  simple: cur.simpleOutput,
                }
              );
              const transSents = buildChapterSentenceModel(translated, cur.targetLang).flatSentences;
              if (transSents.length > 0) {
                setTranslatedCache((prev) => ({
                  ...prev,
                  [candKey]: translated,
                  [fallbackKey]: translated,
                }));
                void saveTranslatedCacheBatch([
                  { key: candKey, bookId: cur.activeBook.id, paragraphs: translated },
                  { key: fallbackKey, bookId: cur.activeBook.id, paragraphs: translated },
                ]);
                setChapterIndex(nextChap);
                setPdfPage(nextPdfPage);
                setSentenceIndex(0);
                setTranslatedQueueSentences(transSents);
                engineRef.current?.setQueue(transSents, resolveSpeechLang(cur.targetLang), 0);
                engineRef.current?.play(0);
                return true;
              }
            } catch {
              // fall back seamlessly to original text below
            }
          }

          const origSents = buildChapterSentenceModel(
            chapParas,
            cur.activeBook.language
          ).flatSentences;
          if (origSents.length > 0) {
            setIsTranslatedAudio(false);
            setChapterIndex(nextChap);
            setPdfPage(nextPdfPage);
            setSentenceIndex(0);
            engineRef.current?.setQueue(
              origSents,
              resolveSpeechLang(cur.activeBook.language),
              0
            );
            engineRef.current?.play(0);
            return true;
          }
          return false;
        }

        const nextSentences = buildChapterSentenceModel(
          nextChapObj.paragraphs,
          cur.activeBook.language
        ).flatSentences;
        if (nextSentences.length === 0) return false;
        setChapterIndex(nextChap);
        setPdfPage(nextPdfPage);
        setSentenceIndex(0);
        engineRef.current?.setQueue(
          nextSentences,
          resolveSpeechLang(cur.activeBook.language),
          0
        );
        engineRef.current?.play(0);
        return true;
        } finally {
          setIsTransitioningAudio(false);
        }
      },
    });
  }

  // Sleep timer countdown management
  const handleChangeSleepOption = useCallback(
    (opt: SleepTimerOption) => {
      setSleepOption(opt);
      if (opt === 'off') {
        setSleepRemainingSeconds(null);
        showNotice('Sleep timer turned off.', 'info');
      } else if (opt === 'chapter') {
        setSleepRemainingSeconds(null);
        showNotice('Sleep timer set: pause at end of chapter.', 'info');
      } else {
        setSleepRemainingSeconds(Number(opt) * 60);
        showNotice(`Sleep timer set for ${opt} minutes.`, 'info');
      }
    },
    [showNotice]
  );

  useEffect(() => {
    if (sleepRemainingSeconds === null || !isPlaying) return;
    if (sleepRemainingSeconds <= 0) {
      engineRef.current?.pause();
      setSleepOption('off');
      setSleepRemainingSeconds(null);
      showNotice('Sleep timer paused audiobook playback.');
      return;
    }
    const timer = window.setInterval(() => {
      setSleepRemainingSeconds((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sleepRemainingSeconds, isPlaying, showNotice]);

  useEffect(() => {
    let mounted = true;
    let backgroundReconcileTimer: number | null = null;
    (async () => {
      try {
        let [
          loadedBooks,
          loadedProg,
          loadedBms,
          loadedVocab,
          loadedTranslatedCache,
          persistedVoicePrefs,
        ] = await Promise.all([
          getAllBooks(),
          getAllProgress(),
          getAllBookmarks(),
          getAllVocabulary(),
          getAllTranslatedCache(),
          loadPersistedVoiceProfilePrefs(),
        ]);
        if (!mounted) return;
        if (
          persistedVoicePrefs &&
          !userModifiedVoicePrefsRef.current &&
          !hadSavedSessionPrefsRef.current
        ) {
          const targetName = (persistedVoicePrefs.personaName || '').trim().toLowerCase();
          const pool = activePersonasRef.current;
          const matchedPersona =
            pool.find((p) => p.id === persistedVoicePrefs.personaId) ||
            (targetName
              ? pool.find(
                  (p) =>
                    (p.name || '').trim().toLowerCase() === targetName ||
                    p.label.split('·')[0].trim().toLowerCase() === targetName
                )
              : undefined);
          if (matchedPersona) {
            setPersonaId(matchedPersona.id);
          }
          setRate(persistedVoicePrefs.rate);
          setVolume(persistedVoicePrefs.volume);
          setStudioCategory(persistedVoicePrefs.studioCategory);
          setStudioTone(persistedVoicePrefs.studioTone);
          setVoiceMode('neural');
          setSelectedVoiceURI('');
        }
        if (loadedBooks.length === 0) {
          await seedInitialBooksIfEmpty();
          if (!mounted) return;
          loadedBooks = await getAllBooks();
        }
        if (!mounted) return;
        setBooks(loadedBooks);
        setProgressMap(loadedProg);
        setBookmarks(loadedBms);
        setVocabulary(loadedVocab);
        setTranslatedCache(loadedTranslatedCache);
        saveLibrarySnapshot(loadedBooks);
        saveProgressSnapshot(loadedProg);

        const bootRes = resolveResumeBookTarget(
          loadedBooks,
          loadedProg,
          initialSessionPrefsRef.current,
          undefined,
          { initialBoot: true }
        );
        if (bootRes.book) {
          setActiveBookId(bootRes.book.id);
          setChapterIndex(bootRes.chapterIndex);
          setPdfPage(bootRes.pdfPage);
          setReaderSubTab(bootRes.readerSubTab);
          setIsDualPane(bootRes.isDualPane);
          setIsTranslatedAudio(bootRes.isTranslatedAudio);

          let hydratedSentenceIdx = bootRes.sentenceIndex;
          if (bootRes.isTranslatedAudio) {
            const unit = bootRes.book.rawPdfBlob
              ? `page-${bootRes.pdfPage}`
              : bootRes.chapterIndex;
            const specificKey = buildTranslationCacheKey(
              bootRes.book.id,
              unit,
              bootRes.targetLang,
              bootRes.translationMode,
              bootRes.keepTechTerms,
              bootRes.simpleOutput
            );
            const fallbackKey = `${bootRes.book.id}::${bootRes.chapterIndex}::${bootRes.targetLang}`;
            const cachedParas =
              loadedTranslatedCache[specificKey] || loadedTranslatedCache[fallbackKey];
            if (cachedParas && cachedParas.length > 0) {
              const transSents = buildChapterSentenceModel(
                cachedParas,
                bootRes.targetLang
              ).flatSentences;
              if (transSents.length > 0) {
                hydratedSentenceIdx = Math.max(
                  0,
                  Math.min(bootRes.sentenceIndex, transSents.length - 1)
                );
                setTranslatedQueueSentences(transSents);
                engineRef.current?.setQueue(
                  transSents,
                  resolveSpeechLang(bootRes.targetLang),
                  hydratedSentenceIdx
                );
              }
            }
          } else if (
            bootRes.book.rawPdfBlob &&
            bootRes.book.pageParagraphs?.[bootRes.pdfPage - 1]?.length
          ) {
            const pageSents = buildChapterSentenceModel(
              bootRes.book.pageParagraphs[bootRes.pdfPage - 1],
              bootRes.book.language
            ).flatSentences;
            if (pageSents.length > 0) {
              hydratedSentenceIdx = Math.max(
                0,
                Math.min(bootRes.sentenceIndex, pageSents.length - 1)
              );
              setCustomOriginalSentences(pageSents);
              engineRef.current?.setQueue(
                pageSents,
                resolveSpeechLang(bootRes.book.language),
                hydratedSentenceIdx
              );
            }
          }
          setSentenceIndex(hydratedSentenceIdx);

          if (bootRes.book.rawPdfBlob && bootRes.book.rawPdfBlob.size >= 64) {
            scheduleAdjacentPdfPrefetch({
              pdfBlob: bootRes.book.rawPdfBlob,
              anchorPage: bootRes.pdfPage,
              zoomPercent: initialSessionPrefsRef.current.zoomPercent || 115,
              stepSize: 1,
              includeAnchor: true,
            });
          }
        }
        hasHydratedDbRef.current = true;
        if (mounted) setIsBootHydrating(false);

        void getOfflineAudioCacheCount()
          .then((cnt) => {
            if (mounted) setCachedAudioClipsCount(cnt);
          })
          .catch(() => {});

        if (!optimizationPolicy.powerSaverActive) {
          backgroundReconcileTimer = window.setTimeout(() => {
            void reconcileAndUpgradeStoredBooksInBackground()
              .then(async (changed) => {
                if (!mounted || !changed) return;
                const refreshedBooks = await getAllBooks();
                if (!mounted) return;
                setBooks(refreshedBooks);
                saveLibrarySnapshot(refreshedBooks);
              })
              .catch(() => {});
          }, 180);
        }
      } catch (err) {
        hasHydratedDbRef.current = true;
        if (mounted) {
          setIsBootHydrating(false);
          showNotice(err instanceof Error ? err.message : 'Failed to initialize offline storage.');
        }
      }
    })();
    return () => {
      mounted = false;
      if (backgroundReconcileTimer !== null) {
        window.clearTimeout(backgroundReconcileTimer);
      }
      fullBookAbortRef.current?.abort();
      offlineCacheAbortRef.current?.abort();
      engineRef.current?.destroy();
      ambientSoundEngine.dispose();
    };
  }, [showNotice]);

  useEffect(() => {
    if (!hasHydratedDbRef.current) return;
    const timer = window.setTimeout(() => {
      saveLibrarySnapshot(books);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [books]);

  useEffect(() => {
    if (!hasHydratedDbRef.current) return;
    const timer = window.setTimeout(() => {
      saveProgressSnapshot(progressMap);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [progressMap]);

  useEffect(() => {
    safeStorage.setJson('bhashabook_ambient_v1', ambientSettings);
    ambientSoundEngine.sync(ambientSettings, isPlaying);
  }, [ambientSettings, isPlaying]);

  const [mediaArtworkUrl, setMediaArtworkUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (activeBook?.coverBlob) {
      const objUrl = URL.createObjectURL(activeBook.coverBlob);
      setMediaArtworkUrl(objUrl);
      return () => {
        URL.revokeObjectURL(objUrl);
      };
    }
    setMediaArtworkUrl(activeBook?.coverSvgDataUrl || undefined);
  }, [activeBook?.id, activeBook?.coverBlob, activeBook?.coverSvgDataUrl]);

  useEffect(() => {
    if (!activeBook && !customAudioTitle) {
      syncMediaSessionMetadata(null);
      return;
    }
    const activePersona =
      activePersonas.find((p) => p.id === personaId) || activePersonas[0];
    const personaTitle = activePersona ? activePersona.label.split(' · ')[0] : '';
    const artistParts = [activeBook?.author, personaTitle].filter(Boolean);
    syncMediaSessionMetadata({
      title:
        customAudioTitle ||
        (activeChapter?.title
          ? `${activeChapter.title}${isTranslatedAudio ? ' (Translated)' : ''}`
          : activeBook?.title || 'Bhasha Library'),
      artist: artistParts.join(' · ') || 'Bhasha Library Narrator',
      album: activeBook?.title || 'Bhasha Library',
      artworkUrl: mediaArtworkUrl,
    });
  }, [
    activeBook,
    activeChapter?.title,
    customAudioTitle,
    isTranslatedAudio,
    activePersonas,
    personaId,
    mediaArtworkUrl,
  ]);

  useEffect(() => {
    const keepPlayingLockState =
      isPlaying || isTransitioningAudio || Boolean(engineRef.current?.isAwaitingContinuation());
    const state = keepPlayingLockState
      ? 'playing'
      : activeSentences.length > 0
      ? 'paused'
      : 'none';
    syncMediaSessionPlaybackState(state);
  }, [isPlaying, isTransitioningAudio, activeSentences.length]);

  useEffect(() => {
    syncMediaSessionPosition(activeSentences, sentenceIndex, rate);
  }, [activeSentences, sentenceIndex, rate]);

  useEffect(() => {
    return registerMediaSessionHandlers({
      onPlay: () => {
        unlockAudioPlayback();
        ambientSoundEngine.unlock();
        if (hasSeparateAudioResumeRef.current) {
          handleResumeAudioRef.current?.();
          return;
        }
        if (stateRef.current.activeSentences.length > 0) {
          engineRef.current?.play();
        } else {
          handleResumeAudioRef.current?.();
        }
      },
      onPause: () => {
        cancelContinuationRef.current?.();
        engineRef.current?.pause();
      },
      onStop: () => {
        cancelContinuationRef.current?.();
        engineRef.current?.stop();
      },
      onPrevTrack: () => {
        const cur = stateRef.current;
        unlockAudioPlayback();
        if (cur.sentenceIndex > 0) {
          engineRef.current?.prevSentence();
          return;
        }
        if (!cur.activeBook) return;
        if (cur.activeBook.rawPdfBlob && cur.pdfPage > 1) {
          const prevPg = cur.pdfPage - 1;
          const prevPageParas = (cur.activeBook.pageParagraphs?.[prevPg - 1] || []).filter((p) =>
            p.trim()
          );
          if (cur.isTranslatedAudio) {
            const k1 = buildTranslationCacheKey(
              cur.activeBook.id,
              `page-${prevPg}`,
              cur.targetLang,
              cur.translationMode,
              cur.keepTechTerms,
              cur.simpleOutput
            );
            const k2 = `${cur.activeBook.id}::page-${prevPg}::${cur.targetLang}`;
            const cachedT = cur.translatedCache[k1] || cur.translatedCache[k2];
            if (cachedT?.length) {
              const sents = buildChapterSentenceModel(cachedT, cur.targetLang).flatSentences;
              if (sents.length > 0) {
                setPdfPage(prevPg);
                setSentenceIndex(0);
                setTranslatedQueueSentences(sents);
                engineRef.current?.setQueue(sents, resolveSpeechLang(cur.targetLang), 0);
                if (cur.isPlaying) engineRef.current?.play(0);
                return;
              }
            }
          }
          if (prevPageParas.length > 0) {
            const sents = buildChapterSentenceModel(
              prevPageParas,
              cur.activeBook.language
            ).flatSentences;
            if (sents.length > 0) {
              preserveOriginalPageQueueRef.current = true;
              setIsTranslatedAudio(false);
              setCustomOriginalSentences(sents);
              setPdfPage(prevPg);
              setSentenceIndex(0);
              engineRef.current?.setQueue(sents, resolveSpeechLang(cur.activeBook.language), 0);
              if (cur.isPlaying) engineRef.current?.play(0);
              return;
            }
          }
        }
        if (cur.chapterIndex > 0) {
          const prevChap = cur.chapterIndex - 1;
          if (cur.isTranslatedAudio) {
            const k1 = buildTranslationCacheKey(
              cur.activeBook.id,
              prevChap,
              cur.targetLang,
              cur.translationMode,
              cur.keepTechTerms,
              cur.simpleOutput
            );
            const k2 = `${cur.activeBook.id}::${prevChap}::${cur.targetLang}`;
            const cachedT = cur.translatedCache[k1] || cur.translatedCache[k2];
            if (cachedT?.length) {
              const prevSents = buildChapterSentenceModel(cachedT, cur.targetLang).flatSentences;
              if (prevSents.length > 0) {
                setChapterIndex(prevChap);
                setSentenceIndex(0);
                setTranslatedQueueSentences(prevSents);
                engineRef.current?.setQueue(prevSents, resolveSpeechLang(cur.targetLang), 0);
                if (cur.isPlaying) engineRef.current?.play(0);
                return;
              }
            }
          }
          const prevSents = buildChapterSentenceModel(
            cur.activeBook.chapters[prevChap].paragraphs,
            cur.activeBook.language
          ).flatSentences;
          setIsTranslatedAudio(false);
          setChapterIndex(prevChap);
          setSentenceIndex(0);
          engineRef.current?.setQueue(prevSents, resolveSpeechLang(cur.activeBook.language), 0);
          if (cur.isPlaying) {
            engineRef.current?.play(0);
          }
        }
      },
      onNextTrack: () => {
        const cur = stateRef.current;
        unlockAudioPlayback();
        if (cur.sentenceIndex < cur.activeSentences.length - 1) {
          engineRef.current?.nextSentence();
          return;
        }
        if (cur.activeTab === 'reader' && continuePlaybackHandlerRef.current) {
          void continuePlaybackHandlerRef.current();
          return;
        }
        if (cur.activeBook && cur.chapterIndex < cur.activeBook.chapters.length - 1) {
          const nextChap = cur.chapterIndex + 1;
          if (cur.isTranslatedAudio) {
            const k1 = buildTranslationCacheKey(
              cur.activeBook.id,
              nextChap,
              cur.targetLang,
              cur.translationMode,
              cur.keepTechTerms,
              cur.simpleOutput
            );
            const k2 = `${cur.activeBook.id}::${nextChap}::${cur.targetLang}`;
            const cachedT = cur.translatedCache[k1] || cur.translatedCache[k2];
            if (cachedT?.length) {
              const nextSents = buildChapterSentenceModel(cachedT, cur.targetLang).flatSentences;
              if (nextSents.length > 0) {
                setChapterIndex(nextChap);
                setSentenceIndex(0);
                setTranslatedQueueSentences(nextSents);
                engineRef.current?.setQueue(nextSents, resolveSpeechLang(cur.targetLang), 0);
                if (cur.isPlaying) engineRef.current?.play(0);
                return;
              }
            }
          }
          const nextSents = buildChapterSentenceModel(
            cur.activeBook.chapters[nextChap].paragraphs,
            cur.activeBook.language
          ).flatSentences;
          setIsTranslatedAudio(false);
          setChapterIndex(nextChap);
          setSentenceIndex(0);
          engineRef.current?.setQueue(nextSents, resolveSpeechLang(cur.activeBook.language), 0);
          if (cur.isPlaying) {
            engineRef.current?.play(0);
          }
        }
      },
      onSeekBackward: (offsetSec) => {
        const cur = stateRef.current;
        unlockAudioPlayback();
        const targetIdx = computeSeekTargetIndex(
          cur.activeSentences,
          cur.sentenceIndex,
          offsetSec,
          'backward'
        );
        engineRef.current?.seekSentence(targetIdx);
      },
      onSeekForward: (offsetSec) => {
        const cur = stateRef.current;
        unlockAudioPlayback();
        const targetIdx = computeSeekTargetIndex(
          cur.activeSentences,
          cur.sentenceIndex,
          offsetSec,
          'forward'
        );
        engineRef.current?.seekSentence(targetIdx);
      },
      onSeekTo: (targetSec) => {
        const cur = stateRef.current;
        unlockAudioPlayback();
        const targetIdx = findSentenceIndexAtTime(cur.activeSentences, targetSec);
        engineRef.current?.seekSentence(targetIdx);
      },
    });
  }, []);

  useEffect(() => {
    if (preserveQueueOnNextBookChangeRef.current && preserveQueueOnNextBookChangeRef.current === activeBook?.id) {
      preserveQueueOnNextBookChangeRef.current = null;
      preserveOriginalPageQueueRef.current = true;
    } else {
      preserveOriginalPageQueueRef.current = false;
    }
  }, [activeBook?.id]);

  useEffect(() => {
    if (isTranslatedAudio) return;
    setCustomAudioTitle(null);
    if (preserveOriginalPageQueueRef.current) {
      return;
    }
    if (!activeBook || !activeChapter) {
      setCustomOriginalSentences(null);
      engineRef.current?.setQueue([], 'en-US', 0);
      return;
    }
    const pageParas =
      activeBook.rawPdfBlob && activeBook.pageParagraphs?.[pdfPage - 1]?.length
        ? activeBook.pageParagraphs[pdfPage - 1]
        : null;
    if (pageParas) {
      const pageSents = buildChapterSentenceModel(pageParas, activeBook.language).flatSentences;
      if (pageSents.length > 0) {
        setCustomOriginalSentences(pageSents);
        if (!stateRef.current.isPlaying) {
          engineRef.current?.setQueue(
            pageSents,
            resolveSpeechLang(activeBook.language),
            stateRef.current.sentenceIndex
          );
        }
        return;
      }
    }
    setCustomOriginalSentences(null);
    if (!stateRef.current.isPlaying) {
      engineRef.current?.setQueue(
        originalSentenceModel.flatSentences,
        resolveSpeechLang(activeBook.language),
        stateRef.current.sentenceIndex
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.id, chapterIndex, isTranslatedAudio, originalSentenceModel.flatSentences]);

  useEffect(() => {
    if (!activePersonas.some((p) => p.id === personaId) && activePersonas[0]) {
      setPersonaId(activePersonas[0].id);
    }
  }, [activePersonas, personaId]);

  useEffect(() => {
    const rawLang = isTranslatedAudio
      ? targetLang
      : activeBook?.language && activeBook.language !== 'auto'
      ? activeBook.language
      : 'en';
    const lang = resolveSpeechLang(rawLang);
    const persona =
      activePersonas.find((p) => p.id === personaId) ||
      activePersonas.find((p) => p.id === 'meera') ||
      activePersonas[0];
    const binding = resolveVoiceProfileBinding(persona, studioCategory, studioTone);
    engineRef.current?.setSettings({
      rate,
      pitch,
      volume,
      speechLang: lang,
      voiceMode: 'neural',
      voiceURI: null,
      persona,
      studioCategory,
      studioTone,
      autoTone,
      lockedVoiceId: binding.neuralVoiceName,
      keepScreenAwake,
    });
  }, [
    rate,
    pitch,
    volume,
    isTranslatedAudio,
    targetLang,
    activeBook?.language,
    voiceMode,
    selectedVoiceURI,
    personaId,
    activePersonas,
    studioCategory,
    studioTone,
    autoTone,
    keepScreenAwake,
  ]);

  const applyStudioVoiceSelection = useCallback(
    (
      payload: {
        persona: VoicePersona;
        category: StudioVoiceCategory;
        tone: StudioTone;
        autoTone: boolean;
        paceOverride?: number;
        pitch?: number;
      },
      suppressAutoRestart = false
    ) => {
      const binding = resolveVoiceProfileBinding(
        payload.persona,
        payload.category,
        payload.tone
      );
      const nextPitch = 1.0;
      const nextVol = binding.volume;
      const nextRate = typeof payload.paceOverride === 'number' ? payload.paceOverride : rate;
      const rawLang = isTranslatedAudio
        ? targetLang
        : activeBook?.language && activeBook.language !== 'auto'
        ? activeBook.language
        : 'en';
      const resolvedLang = resolveSpeechLang(rawLang);
      userModifiedVoicePrefsRef.current = true;

      setPersonaId(payload.persona.id);
      setStudioCategory(binding.category);
      setStudioTone(binding.tone);
      setAutoTone(payload.autoTone);
      setVoiceMode('neural');
      setSelectedVoiceURI('');
      setRate(nextRate);
      setVolume(nextVol);

      engineRef.current?.setSettings({
        rate: nextRate,
        pitch: nextPitch,
        volume: nextVol,
        speechLang: resolvedLang,
        voiceMode: 'neural',
        voiceURI: null,
        persona: payload.persona,
        studioCategory: binding.category,
        studioTone: binding.tone,
        autoTone: payload.autoTone,
        lockedVoiceId: binding.neuralVoiceName,
        suppressAutoRestart,
      });
    },
    [rate, isTranslatedAudio, targetLang, activeBook?.language]
  );

  const handleListenWithStudioPersona = useCallback(
    async (payload: {
      persona: VoicePersona;
      category: StudioVoiceCategory;
      tone: StudioTone;
      autoTone: boolean;
      paceOverride?: number;
      pitch?: number;
    }) => {
      unlockAudioPlayback();
      ambientSoundEngine.unlock();
      applyStudioVoiceSelection(payload, true);
      setVoiceStudioOpen(false);
      const voiceLabel = payload.persona.name || payload.persona.label.split('·')[0].trim() || 'Voice';

      if (activeSentences.length > 0) {
        if (activeTab !== 'reader') {
          setActiveTab('reader');
        }
        engineRef.current?.play(sentenceIndex);
        showNotice(`Listening with ${voiceLabel}.`, 'info');
        return;
      }

      if (activeBook) {
        if (activeBook.rawPdfBlob && activeBook.rawPdfBlob.size >= 64) {
          let pageParas = (activeBook.pageParagraphs?.[pdfPage - 1] || []).filter(
            (p) => p.trim().length > 0
          );
          if (pageParas.length > 0 && !hasReadablePdfParagraphs(pageParas)) {
            pageParas = [];
          }
          if (pageParas.length === 0) {
            try {
              pageParas = await extractPdfSinglePageParagraphs(activeBook.rawPdfBlob, pdfPage);
            } catch {
              pageParas = [];
            }
          }
          const pageSents = buildChapterSentenceModel(
            pageParas,
            activeBook.language || 'en'
          ).flatSentences;
          if (pageSents.length > 0) {
            preserveOriginalPageQueueRef.current = true;
            setIsTranslatedAudio(false);
            setCustomOriginalSentences(pageSents);
            setSentenceIndex(0);
            setActiveTab('reader');
            engineRef.current?.setQueue(
              pageSents,
              resolveSpeechLang(activeBook.language || 'en'),
              0
            );
            engineRef.current?.play(0);
            showNotice(`Listening with ${voiceLabel}.`, 'info');
            return;
          }
        }

        const chap = activeBook.chapters[chapterIndex] || activeBook.chapters[0];
        if (chap && !isDirectPrintPlaceholderBook(activeBook)) {
          const sents = buildChapterSentenceModel(chap.paragraphs, activeBook.language).flatSentences;
          if (sents.length > 0) {
            setIsTranslatedAudio(false);
            setSentenceIndex(0);
            setActiveTab('reader');
            engineRef.current?.setQueue(sents, resolveSpeechLang(activeBook.language), 0);
            engineRef.current?.play(0);
            showNotice(`Listening with ${voiceLabel}.`, 'info');
            return;
          }
        }

        showNotice(
          'This page has no embedded text yet — open Translated view to scan & listen, or use Text Converter.',
          'info'
        );
        return;
      }

      showNotice(
        `Selected ${voiceLabel}. Open a book or use Voice Studio Text Converter to listen.`,
        'info'
      );
    },
    [
      applyStudioVoiceSelection,
      activeSentences.length,
      sentenceIndex,
      activeTab,
      activeBook,
      chapterIndex,
      pdfPage,
      showNotice,
    ]
  );

  useEffect(() => {
    if (!activeBook) return;
    const totalChaps = Math.max(1, activeBook.chapters.length);
    const totalSents = Math.max(1, originalSentenceModel.flatSentences.length);
    const pct = Math.min(
      100,
      Math.round(((chapterIndex + (sentenceIndex + 1) / totalSents) / totalChaps) * 100)
    );
    const resolvedSubTab: 'original' | 'translated' =
      readerSubTab === 'translated' || isDualPane ? 'translated' : lastReadingSubTab;
    const prog: ReadingProgress = {
      bookId: activeBook.id,
      chapterIndex,
      sentenceIndex,
      pageNumber: pdfPage,
      percentage: pct,
      updatedAt: Date.now(),
      targetLang,
      translationMode,
      keepTechTerms,
      simpleOutput,
      readerSubTab: resolvedSubTab,
      isDualPane,
      isTranslatedAudio,
    };
    setProgressMap((prev) => ({ ...prev, [activeBook.id]: prog }));
    saveProgress(prog).catch(() => {});
  }, [
    activeBook,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    originalSentenceModel.flatSentences.length,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    readerSubTab,
    lastReadingSubTab,
    isDualPane,
    isTranslatedAudio,
  ]);

  // Sync AuthContext logout cleanup & reset cloud hydration flags when signed out
  useEffect(() => {
    if (!authUser) {
      hasHydratedCloudForUidRef.current = null;
    }
  }, [authUser]);

  useEffect(() => {
    registerLogoutResetHandler(() => {
      hasHydratedCloudForUidRef.current = null;
      setProState(loadProSubscriptionState());
      setProgressMap({});
      setLastCloudSyncAt(null);
      setCloudSyncError(null);
      setChapterIndex(0);
      setSentenceIndex(0);
      setPdfPage(1);
    });
    return () => registerLogoutResetHandler(null);
  }, [registerLogoutResetHandler]);

  const flushQueuedCloudChanges = useCallback(
    async (user: User): Promise<{ synced: number; failed: number; remaining: number }> => {
      if (!isUserVerifiedForCloudSync(user) || !isOnline) {
        return { synced: 0, failed: 0, remaining: getPendingSyncCount(user?.uid) };
      }
      const res = await flushSyncQueue({
        userId: user.uid,
        isOnline,
        handlers: {
          progress: async (_uid, payload) => {
            await syncReadingProgressWithTimeout(user, payload as CloudProgressPayload);
          },
          library: async (_uid, payload) => {
            await withTimeout(
              syncLibraryBookToCloud(user, payload as BookRecord),
              DEFAULT_CLOUD_TIMEOUT_MS,
              'Library upload timed out.'
            );
          },
          translation: async (_uid, payload) => {
            const p = payload as {
              cacheKey: string;
              bookId: string;
              targetLang: string;
              translationMode?: string;
              paragraphs: string[];
            };
            await withTimeout(
              syncTranslationToCloud(user, p),
              DEFAULT_CLOUD_TIMEOUT_MS,
              'Translation sync timed out.'
            );
          },
          pro: async (_uid, payload) => {
            await syncVerifiedProSubscriptionToCloud(
              user,
              payload as Parameters<typeof syncVerifiedProSubscriptionToCloud>[1]
            );
          },
        },
      });
      if (res.synced > 0) {
        setLastCloudSyncAt(Date.now());
        setCloudSyncError(null);
      }
      return res;
    },
    [isOnline]
  );

  useEffect(() => {
    const uid = authUser?.uid;
    setPendingSyncCount(getPendingSyncCount(uid));
    return subscribeSyncQueue(() => {
      setPendingSyncCount(getPendingSyncCount(uid));
    });
  }, [authUser?.uid]);

  useEffect(() => {
    const cameOnline = !wasOnlineRef.current && isOnline;
    wasOnlineRef.current = isOnline;
    if (cameOnline && authReady && isUserVerifiedForCloudSync(authUser)) {
      const pending = getPendingSyncCount(authUser.uid);
      if (pending > 0) {
        void flushQueuedCloudChanges(authUser);
      }
    }
  }, [isOnline, authReady, authUser, flushQueuedCloudChanges]);

  const syncBookToCloudIfSignedIn = useCallback(
    (book: BookRecord) => {
      if (!isUserVerifiedForCloudSync(authUser)) return;
      const entityKey = `${authUser.uid}::library::${toSafeFirestoreDocId(book.id)}`;
      if (!isOnline) {
        enqueueSyncTask({
          entityKey,
          kind: 'library',
          userId: authUser.uid,
          payload: {
            id: book.id,
            title: book.title,
            author: book.author,
            language: book.language,
            category: book.category,
            format: book.format,
            sourceUrl: book.sourceUrl,
            totalPages: book.totalPages,
            totalWords: book.totalWords,
            createdAt: book.createdAt,
            chapters: [],
          } satisfies BookRecord,
        });
        return;
      }
      void syncLibraryBookToCloud(authUser, book).catch(() => {
        enqueueSyncTask({
          entityKey,
          kind: 'library',
          userId: authUser.uid,
          payload: {
            id: book.id,
            title: book.title,
            author: book.author,
            language: book.language,
            category: book.category,
            format: book.format,
            sourceUrl: book.sourceUrl,
            totalPages: book.totalPages,
            totalWords: book.totalWords,
            createdAt: book.createdAt,
            chapters: [],
          } satisfies BookRecord,
        });
      });
    },
    [authUser, isOnline]
  );

  const runCloudHydrationAndSync = useCallback(
    async (user: User, opts?: { notifyOnTimeout?: boolean }) => {
      if (!isUserVerifiedForCloudSync(user)) return;
      if (!isOnline) {
        setCloudSyncError('Offline — changes queued locally and will sync automatically.');
        return;
      }
      setIsCloudSyncing(true);
      setCloudSyncError(null);
      try {
        await flushQueuedCloudChanges(user);
        const [profile, cloudProgress, cloudTranslations, cloudLibrary] = await withTimeout(
          Promise.all([
            ensureAndLoadUserProfile(user),
            loadCloudProgressList(user),
            loadCloudTranslations(user),
            loadCloudLibraryBooks(user),
          ]),
          DEFAULT_CLOUD_TIMEOUT_MS,
          'Cloud sync timed out after 6 seconds.'
        );

        if (profile && profile.isProUser && profile.proPlan !== 'free') {
          setProState(activateProPlan(profile.proPlan, profile.proPaymentRef));
        }

        const transEntries = Object.entries(cloudTranslations);
        if (transEntries.length > 0) {
          setTranslatedCache((prev) => ({ ...cloudTranslations, ...prev }));
          const batch = transEntries.map(([key, paragraphs]) => ({
            key,
            bookId: extractBookIdFromTranslationCacheKey(key) || 'cloud',
            paragraphs,
          }));
          void saveTranslatedCacheBatch(batch).catch(() => {});
        }

        if (cloudProgress.length > 0 && activeBook) {
          const safeActiveId = toSafeFirestoreDocId(activeBook.id);
          const matchedCloudProg = cloudProgress.find(
            (cp) => cp.bookId === safeActiveId || cp.bookId === activeBook.id
          );
          if (matchedCloudProg) {
            if (
              typeof matchedCloudProg.voiceRate === 'number' &&
              !userModifiedVoicePrefsRef.current
            ) {
              setRate(matchedCloudProg.voiceRate);
            }
            if (
              matchedCloudProg.voiceProfileId &&
              !userModifiedVoicePrefsRef.current &&
              activePersonasRef.current.some((p) => p.id === matchedCloudProg.voiceProfileId)
            ) {
              setPersonaId(matchedCloudProg.voiceProfileId);
            }
          }
        }

        // Push local library books missing in cloud
        const cloudIds = new Set(cloudLibrary.map((c) => c.id));
        const localMissing = books
          .filter((b) => !cloudIds.has(toSafeFirestoreDocId(b.id)))
          .slice(0, 12);
        if (localMissing.length > 0) {
          await withTimeout(
            Promise.allSettled(localMissing.map((b) => syncLibraryBookToCloud(user, b))),
            DEFAULT_CLOUD_TIMEOUT_MS,
            'Library metadata upload timed out after 6 seconds.'
          );
        }

        setCloudSyncError(null);
        setLastCloudSyncAt(Date.now());
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cloud sync unavailable.';
        setCloudSyncError(msg);
        if (opts?.notifyOnTimeout || isTimeoutError(err)) {
          showNotice('Cloud sync timed out (6s limit). Local library stays saved.', 'error', {
            actionLabel: 'Retry',
            onAction: () => {
              void runCloudHydrationAndSync(user, { notifyOnTimeout: true });
            },
            durationMs: 8000,
          });
        }
      } finally {
        setIsCloudSyncing(false);
      }
    },
    [activeBook, books, showNotice, isOnline, flushQueuedCloudChanges]
  );

  // Hydrate cloud state automatically upon verified sign-in (only when online)
  useEffect(() => {
    if (!authReady || !isUserVerifiedForCloudSync(authUser) || !isOnline) return;
    if (hasHydratedCloudForUidRef.current === authUser.uid) return;
    hasHydratedCloudForUidRef.current = authUser.uid;
    void runCloudHydrationAndSync(authUser);
  }, [authReady, authUser, isOnline, runCloudHydrationAndSync]);

  // Optimistic local IndexedDB save already ran immediately; sync reading position, bookmarks & voice pitch in background or queue offline
  useEffect(() => {
    if (!authReady || !isUserVerifiedForCloudSync(authUser) || !activeBook || !hasHydratedDbRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      const totalChaps = Math.max(1, activeBook.chapters.length);
      const totalSents = Math.max(1, originalSentenceModel.flatSentences.length);
      const pct = Math.min(
        100,
        Math.round(((chapterIndex + (sentenceIndex + 1) / totalSents) / totalChaps) * 100)
      );
      const activeBookBookmarks = bookmarks
        .filter((bm) => bm.bookId === activeBook.id)
        .map((bm) => `p.${bm.pageNumber || bm.chapterIndex + 1}: ${bm.excerpt.slice(0, 80)}`);

      const payload: CloudProgressPayload = {
        bookId: activeBook.id,
        title: activeBook.title,
        chapterIndex,
        sentenceIndex,
        pageNumber: pdfPage,
        percentage: pct,
        targetLang,
        translationMode,
        voiceProfileId: personaId,
        voicePitch: pitch,
        voiceRate: rate,
        bookmarks: activeBookBookmarks,
      };
      const entityKey = `${authUser.uid}::progress::${toSafeFirestoreDocId(activeBook.id)}`;

      if (!isOnline) {
        enqueueSyncTask({
          entityKey,
          kind: 'progress',
          userId: authUser.uid,
          payload,
        });
        return;
      }

      void syncReadingProgressWithTimeout(authUser, payload)
        .then(() => {
          setCloudSyncError(null);
          setLastCloudSyncAt(Date.now());
        })
        .catch((err) => {
          enqueueSyncTask({
            entityKey,
            kind: 'progress',
            userId: authUser.uid,
            payload,
          });
          setCloudSyncError(err instanceof Error ? err.message : 'Background sync failed');
        });
    }, optimizationPolicy.cloudSyncDebounceMs);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    authUser,
    activeBook,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    originalSentenceModel.flatSentences.length,
    targetLang,
    translationMode,
    personaId,
    pitch,
    rate,
    bookmarks,
    isOnline,
    optimizationPolicy.cloudSyncDebounceMs,
  ]);

  const handleResumeBook = useCallback(
    (requestedBookId?: string) => {
      const latestPrefs = loadSessionPrefs();
      const res = resolveResumeBookTarget(
        books,
        progressMap,
        {
          ...latestPrefs,
          targetLang,
          translationMode,
          keepTechTerms,
          simpleOutput,
          activeBookId,
          chapterIndex,
          sentenceIndex,
          pdfPage,
          readerSubTab,
          lastReadingSubTab,
          isDualPane,
          isTranslatedAudio,
        },
        requestedBookId
      );
      if (!res.book) return;

      cancelContinuationRef.current?.();
      engineRef.current?.pause();
      setActiveBookId(res.book.id);
      setChapterIndex(res.chapterIndex);
      setSentenceIndex(res.sentenceIndex);
      setPdfPage(res.pdfPage);
      setIsDualPane(res.isDualPane);
      setReaderSubTab(res.readerSubTab);
      setIsTranslatedAudio(res.isTranslatedAudio);
      setActiveTab('reader');

      if (res.book.rawPdfBlob && res.book.rawPdfBlob.size >= 64) {
        scheduleAdjacentPdfPrefetch({
          pdfBlob: res.book.rawPdfBlob,
          anchorPage: res.pdfPage,
          zoomPercent: latestPrefs.zoomPercent || 115,
          stepSize: 1,
          includeAnchor: true,
        });
      }

      const resumingTranslated = res.readerSubTab === 'translated' || res.isDualPane;
      showNotice(
        resumingTranslated
          ? `Resumed “${res.book.title}” — continuing ${targetLangName} translation at Ch ${res.chapterIndex + 1} · p. ${res.pdfPage}.`
          : `Resumed “${res.book.title}” at Ch ${res.chapterIndex + 1} · p. ${res.pdfPage} (${targetLangName} selected).`
      );
    },
    [
      books,
      progressMap,
      targetLang,
      translationMode,
      keepTechTerms,
      simpleOutput,
      activeBookId,
      chapterIndex,
      sentenceIndex,
      pdfPage,
      readerSubTab,
      lastReadingSubTab,
      isDualPane,
      isTranslatedAudio,
      targetLangName,
      showNotice,
    ]
  );

  const handleOpenBook = useCallback(
    (bookId: string, mode: 'reader' | 'dual') => {
      const target = books.find((b) => b.id === bookId);
      if (!target) return;
      const saved = progressMap[bookId];
      if (mode === 'reader' && saved) {
        handleResumeBook(bookId);
        return;
      }

      cancelContinuationRef.current?.();
      engineRef.current?.pause();
      const nextChap = saved
        ? Math.min(saved.chapterIndex, Math.max(0, target.chapters.length - 1))
        : 0;
      const nextPage = saved?.pageNumber || target.chapters[nextChap]?.startPage || nextChap + 1;
      const isCurrentBook = bookId === activeBookId;
      const nextDual = mode === 'dual' ? true : isCurrentBook ? isDualPane : Boolean(saved?.isDualPane);
      const nextSubTab: ReaderSubTab =
        mode === 'dual'
          ? 'translated'
          : isCurrentBook
          ? lastReadingSubTab
          : saved?.readerSubTab || 'original';

      setIsTranslatedAudio(nextSubTab === 'translated' ? isTranslatedAudio : false);
      setActiveBookId(bookId);
      setChapterIndex(nextChap);
      setSentenceIndex(saved?.sentenceIndex || 0);
      setPdfPage(nextPage);
      setIsDualPane(nextDual);
      setReaderSubTab(nextSubTab);
      setActiveTab('reader');

      if (target.rawPdfBlob && target.rawPdfBlob.size >= 64) {
        scheduleAdjacentPdfPrefetch({
          pdfBlob: target.rawPdfBlob,
          anchorPage: nextPage,
          zoomPercent: loadSessionPrefs().zoomPercent || 115,
          stepSize: 1,
          includeAnchor: true,
        });
      }
    },
    [
      books,
      progressMap,
      handleResumeBook,
      activeBookId,
      isDualPane,
      lastReadingSubTab,
      isTranslatedAudio,
    ]
  );

  const handleListenBook = useCallback(
    (bookId: string) => {
      unlockAudioPlayback();
      const target = books.find((b) => b.id === bookId);
      if (!target) return;
      cancelContinuationRef.current?.();
      const saved = progressMap[bookId];
      const isSameBook = bookId === activeBookId;
      const chIdx = isSameBook
        ? Math.min(chapterIndex, Math.max(0, target.chapters.length - 1))
        : saved
        ? Math.min(saved.chapterIndex, Math.max(0, target.chapters.length - 1))
        : 0;
      const sIdx = isSameBook ? sentenceIndex : saved?.sentenceIndex || 0;
      const pgNum = isSameBook
        ? pdfPage
        : saved?.pageNumber || target.chapters[chIdx]?.startPage || chIdx + 1;

      const wantsTranslatedAudio = Boolean(
        saved?.isTranslatedAudio ||
          saved?.readerSubTab === 'translated' ||
          (isSameBook && (isTranslatedAudio || lastReadingSubTab === 'translated' || isDualPane))
      );

      setActiveBookId(bookId);
      setChapterIndex(chIdx);
      setSentenceIndex(sIdx);
      setPdfPage(pgNum);
      setActiveTab('reader');

      if (wantsTranslatedAudio) {
        setReaderSubTab('translated');
        setIsTranslatedAudio(true);

        const unit = target.rawPdfBlob ? `page-${pgNum}` : chIdx;
        const specificKey = buildTranslationCacheKey(
          target.id,
          unit,
          targetLang,
          translationMode,
          keepTechTerms,
          simpleOutput
        );
        const cachedParas =
          translatedCache[specificKey] || translatedCache[`${target.id}::${chIdx}::${targetLang}`];
        if (cachedParas && cachedParas.length > 0) {
          const transSents = buildChapterSentenceModel(cachedParas, targetLang).flatSentences;
          if (transSents.length > 0) {
            const safeIdx = Math.max(0, Math.min(sIdx, transSents.length - 1));
            setTranslatedQueueSentences(transSents);
            setCustomAudioTitle(null);
            setSentenceIndex(safeIdx);
            engineRef.current?.setQueue(transSents, resolveSpeechLang(targetLang), safeIdx);
            engineRef.current?.play(safeIdx);
            return;
          }
        }
        setPendingAutoListenTranslated(true);
        return;
      }

      setIsTranslatedAudio(false);
      setReaderSubTab('original');
      const sents = buildChapterSentenceModel(
        target.chapters[chIdx].paragraphs,
        target.language
      ).flatSentences;
      const safeIdx = Math.max(0, Math.min(sIdx, Math.max(0, sents.length - 1)));
      engineRef.current?.setQueue(sents, resolveSpeechLang(target.language), safeIdx);
      engineRef.current?.play(safeIdx);
    },
    [
      books,
      progressMap,
      activeBookId,
      chapterIndex,
      sentenceIndex,
      pdfPage,
      isTranslatedAudio,
      lastReadingSubTab,
      isDualPane,
      targetLang,
      translationMode,
      keepTechTerms,
      simpleOutput,
      translatedCache,
    ]
  );

  const handleSelectChapter = useCallback(
    (nextChapter: number, preserveAudio = false, keepCurrentPage = false) => {
      if (!activeBook) return;
      const clamped = Math.max(0, Math.min(nextChapter, activeBook.chapters.length - 1));
      if (!preserveAudio) {
        cancelContinuationRef.current?.();
        preserveOriginalPageQueueRef.current = false;
        engineRef.current?.pause();
        if (readerSubTab !== 'translated' && lastReadingSubTab !== 'translated') {
          setIsTranslatedAudio(false);
        }
      }
      setChapterIndex(clamped);
      if (!keepCurrentPage) {
        const chapStart = activeBook.chapters[clamped]?.startPage || clamped + 1;
        setPdfPage(Math.max(1, chapStart));
      }
      if (!preserveAudio) {
        setSentenceIndex(0);
      }
    },
    [activeBook, readerSubTab, lastReadingSubTab]
  );

  const handleListenChapter = useCallback(
    (targetChapterIdx: number) => {
      unlockAudioPlayback();
      if (!activeBook) return;
      cancelContinuationRef.current?.();
      preserveOriginalPageQueueRef.current = false;
      setCustomOriginalSentences(null);
      const clamped = Math.max(0, Math.min(targetChapterIdx, activeBook.chapters.length - 1));
      setIsTranslatedAudio(false);
      setChapterIndex(clamped);
      setPdfPage(Math.max(1, activeBook.chapters[clamped]?.startPage || clamped + 1));
      setSentenceIndex(0);
      setActiveTab('reader');
      const sents = buildChapterSentenceModel(
        activeBook.chapters[clamped].paragraphs,
        activeBook.language
      ).flatSentences;
      engineRef.current?.setQueue(sents, resolveSpeechLang(activeBook.language), 0);
      engineRef.current?.play(0);
    },
    [activeBook]
  );

  const handleListenTranslated = useCallback(
    (translatedSentences: string[], startIndex = 0, customLang?: string, customTitle?: string) => {
      unlockAudioPlayback();
      if (translatedSentences.length === 0) return;
      const safeStart = Math.max(0, Math.min(startIndex, translatedSentences.length - 1));
      setIsTranslatedAudio(true);
      setTranslatedQueueSentences(translatedSentences);
      setCustomAudioTitle(customTitle || null);
      setSentenceIndex(safeStart);
      engineRef.current?.setQueue(
        translatedSentences,
        resolveSpeechLang(customLang || targetLang),
        safeStart
      );
      engineRef.current?.play(safeStart);
    },
    [targetLang]
  );

  const handleSyncTranslatedView = useCallback(
    (translatedSentences: string[], isTranslatedTab: boolean, forceSync = false) => {
      if (!forceSync && (isPlaying || customAudioTitle)) return;
      if (isTranslatedTab && translatedSentences.length > 0) {
        const preservedIdx = Math.max(
          0,
          Math.min(stateRef.current.sentenceIndex, translatedSentences.length - 1)
        );
        setIsTranslatedAudio(true);
        setTranslatedQueueSentences(translatedSentences);
        setSentenceIndex(preservedIdx);
        engineRef.current?.setQueue(
          translatedSentences,
          resolveSpeechLang(targetLang),
          preservedIdx
        );
      } else if (!isTranslatedTab && isTranslatedAudio) {
        setIsTranslatedAudio(false);
      }
    },
    [isPlaying, customAudioTitle, targetLang, isTranslatedAudio]
  );

  const handleSyncOriginalView = useCallback(
    (pageSentences: string[], syncBookId: string, _pageNumber: number, forceSync = false) => {
      if (!forceSync && (isPlaying || isTranslatedAudio || customAudioTitle)) return;
      if (!activeBook || activeBook.id !== syncBookId) return;
      if (pageSentences.length === 0) return;
      if (activeBook.rawPdfBlob) {
        preserveOriginalPageQueueRef.current = true;
      }
      setCustomOriginalSentences(pageSentences);
      if (isTranslatedAudio && !forceSync) return;
      const origLang =
        !activeBook.language || activeBook.language === 'auto'
          ? 'en'
          : activeBook.language;
      const preservedIdx = Math.max(
        0,
        Math.min(stateRef.current.sentenceIndex, pageSentences.length - 1)
      );
      setSentenceIndex(preservedIdx);
      if (!isTranslatedAudio) {
        engineRef.current?.setQueue(
          pageSentences,
          resolveSpeechLang(origLang),
          preservedIdx
        );
      }
    },
    [isPlaying, isTranslatedAudio, customAudioTitle, activeBook]
  );

  const handleDownloadAudio = useCallback(async () => {
    if (activeSentences.length === 0) return;
    await actionLockRef.current.runLocked('download-audio', async () => {
      const langCode = isTranslatedAudio ? targetLang : activeBook?.language || 'en';
      const title = customAudioTitle || activeChapter?.title || activeBook?.title || 'bhashabook';
      const persona =
        activePersonas.find((p) => p.id === personaId) ||
        activePersonas.find((p) => p.id === 'meera') ||
        activePersonas[0];
      const binding = resolveVoiceProfileBinding(persona, studioCategory, studioTone);
      setDownloadingAudioPct(5);
      try {
        const ext = await downloadChapterAudioMp3(
          activeSentences,
          langCode,
          title,
          (pct) => {
            setDownloadingAudioPct(pct);
          },
          {
            personaId: binding.personaId,
            voice: binding.neuralVoiceName,
            gender: persona?.gender || 'female',
            category: binding.category,
            tone: binding.tone,
            pitch,
            autoTone,
          }
        );
        showNotice(`Downloaded ${ext.toUpperCase()} audio for “${title}”.`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to export audio.');
      } finally {
        setDownloadingAudioPct(null);
      }
    });
  }, [
    activeSentences,
    isTranslatedAudio,
    targetLang,
    activeBook,
    activeChapter,
    customAudioTitle,
    activePersonas,
    personaId,
    studioCategory,
    studioTone,
    pitch,
    autoTone,
    showNotice,
  ]);

  const handleCacheChapterOffline = useCallback(async () => {
    if (activeSentences.length === 0) return;
    await actionLockRef.current.runLocked('cache-audio-offline', async () => {
      offlineCacheAbortRef.current?.abort();
      const controller = new AbortController();
      offlineCacheAbortRef.current = controller;

      const langCode = isTranslatedAudio ? targetLang : activeBook?.language || 'en';
      const title = customAudioTitle || activeChapter?.title || activeBook?.title || 'chapter';
      const persona =
        activePersonas.find((p) => p.id === personaId) ||
        activePersonas.find((p) => p.id === 'meera') ||
        activePersonas[0];

      setOfflineCachePct(1);
      try {
        const res = await cacheChapterAudioOffline(activeSentences, langCode, {
          persona,
          studioCategory,
          studioTone,
          autoTone,
          signal: controller.signal,
          onProgress: (pct) => setOfflineCachePct(pct),
        });
        const count = await getOfflineAudioCacheCount().catch(() => cachedAudioClipsCount);
        setCachedAudioClipsCount(count);
        if (!controller.signal.aborted) {
          showNotice(
            `Cached ${res.cachedSegments}/${res.totalSegments} voice segments offline for “${title}”.`
          );
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          showNotice(err instanceof Error ? err.message : 'Unable to cache audio offline.');
        }
      } finally {
        setOfflineCachePct(null);
      }
    });
  }, [
    activeSentences,
    isTranslatedAudio,
    targetLang,
    activeBook?.language,
    activeBook?.title,
    activeChapter?.title,
    customAudioTitle,
    activePersonas,
    personaId,
    studioCategory,
    studioTone,
    autoTone,
    cachedAudioClipsCount,
    showNotice,
  ]);

  const handleResumeAudio = useCallback(() => {
    unlockAudioPlayback();
    ambientSoundEngine.unlock();
    const cp = audioCheckpoint;
    const target = books.find((b) => b.id === cp.bookId) || activeBook;
    if (!target) return;

    cancelContinuationRef.current?.();
    const maxChap = Math.max(0, target.chapters.length - 1);
    const chIdx = Math.max(0, Math.min(cp.chapterIndex, maxChap));
    const maxPage = Math.max(1, target.totalPages || target.chapters.length || 1);
    const pgNum = Math.max(1, Math.min(cp.pdfPage || target.chapters[chIdx]?.startPage || chIdx + 1, maxPage));
    const resumeLang = cp.targetLang || targetLang;

    setActiveBookId(target.id);
    setChapterIndex(chIdx);
    setPdfPage(pgNum);
    setActiveTab('reader');

    if (cp.isTranslated) {
      setTargetLang(resumeLang);
      setReaderSubTab('translated');
      setIsTranslatedAudio(true);

      const unit = target.rawPdfBlob ? `page-${pgNum}` : chIdx;
      const specificKey = buildTranslationCacheKey(
        target.id,
        unit,
        resumeLang,
        translationMode,
        keepTechTerms,
        simpleOutput
      );
      const fallbackKey = `${target.id}::${chIdx}::${resumeLang}`;
      const cachedParas = translatedCache[specificKey] || translatedCache[fallbackKey];
      if (cachedParas && cachedParas.length > 0) {
        const transSents = buildChapterSentenceModel(cachedParas, resumeLang).flatSentences;
        if (transSents.length > 0) {
          const safeIdx = Math.max(0, Math.min(cp.sentenceIndex, transSents.length - 1));
          setTranslatedQueueSentences(transSents);
          setCustomAudioTitle(null);
          setSentenceIndex(safeIdx);
          engineRef.current?.setQueue(transSents, resolveSpeechLang(resumeLang), safeIdx);
          engineRef.current?.play(safeIdx);
          showNotice(
            `Resumed audio “${target.title}” · Ch ${chIdx + 1}, sentence ${safeIdx + 1}.`
          );
          return;
        }
      }
      setSentenceIndex(Math.max(0, cp.sentenceIndex));
      setPendingAutoListenTranslated(true);
      showNotice(`Preparing translated audio for “${target.title}” at Ch ${chIdx + 1}…`);
      return;
    }

    setIsTranslatedAudio(false);
    setReaderSubTab('original');
    const paras =
      target.rawPdfBlob && target.pageParagraphs?.[pgNum - 1]?.length
        ? target.pageParagraphs[pgNum - 1]
        : target.chapters[chIdx]?.paragraphs || [];
    const sents = buildChapterSentenceModel(paras, target.language).flatSentences;
    if (sents.length > 0) {
      const safeIdx = Math.max(0, Math.min(cp.sentenceIndex, sents.length - 1));
      setCustomAudioTitle(null);
      if (target.rawPdfBlob && target.pageParagraphs?.[pgNum - 1]?.length) {
        setCustomOriginalSentences(sents);
      } else {
        setCustomOriginalSentences(null);
      }
      setSentenceIndex(safeIdx);
      engineRef.current?.setQueue(sents, resolveSpeechLang(target.language), safeIdx);
      engineRef.current?.play(safeIdx);
      showNotice(`Resumed audio “${target.title}” · Ch ${chIdx + 1}, sentence ${safeIdx + 1}.`);
    }
  }, [
    audioCheckpoint,
    books,
    activeBook,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
    showNotice,
  ]);

  const handleImportFiles = useCallback(
    async (files: FileList) => {
      await actionLockRef.current.runLocked('import-files', async () => {
        const fileArray = Array.from(files);
        for (const file of fileArray) {
          try {
            setImportProgress({ stage: `Starting ${file.name}…`, percent: 5 });
            const parsedBook = await parseUploadedFile(file, (stage, percent) => {
              setImportProgress({ stage, percent });
            });
            await saveBook(parsedBook);
            syncBookToCloudIfSignedIn(parsedBook);
            setBooks((prev) => [parsedBook, ...prev]);
            setActiveBookId(parsedBook.id);
            setChapterIndex(0);
            setSentenceIndex(0);
            setPdfPage(1);
            setIsDualPane(false);
            setCustomOriginalSentences(null);
            setIsTranslatedAudio(false);
            setActiveTab('reader');
            setReaderSubTab('original');
            if (parsedBook.rawPdfBlob) {
              scheduleAdjacentPdfPrefetch({
                pdfBlob: parsedBook.rawPdfBlob,
                anchorPage: 1,
                zoomPercent: 115,
                stepSize: 1,
                includeAnchor: true,
              });
            }
            showNotice(
              parsedBook.directPrintNoOcr
                ? `Opened “${parsedBook.title}” as original scanned PDF (${parsedBook.totalPages || parsedBook.chapters.length} pages).`
                : `Imported “${parsedBook.title}” (${parsedBook.chapters.length} chapters).`
            );
          } catch (err) {
            showNotice(err instanceof Error ? err.message : `Failed to parse ${file.name}.`);
          } finally {
            setImportProgress(null);
          }
        }
      });
    },
    [showNotice, syncBookToCloudIfSignedIn]
  );

  const findValidCachedBookForWorldItem = useCallback(
    async (item: WorldBookResult, requireExactPdfSource = false): Promise<BookRecord | undefined> => {
      const effectivePdfUrl = item.formats?.pdf || item.normalized?.pdfUrl || undefined;
      const effectiveEpubUrl = item.formats?.epub || item.normalized?.epubUrl || undefined;
      const effectiveTxtUrl = item.formats?.txt || item.normalized?.textUrl || undefined;
      const candidateUrls = [
        effectivePdfUrl,
        effectiveEpubUrl,
        effectiveTxtUrl,
        item.previewUrl,
        item.id,
      ].filter((u): u is string => Boolean(u));

      const candidates = books.filter((b) => {
        if (!b.rawPdfBlob || b.rawPdfBlob.size < 64 || !b.sourceUrl) return false;
        const urlMatch =
          candidateUrls.includes(b.sourceUrl) ||
          (item.iaIdentifier && b.sourceUrl.includes(item.iaIdentifier));
        if (!urlMatch) return false;
        if (requireExactPdfSource && effectivePdfUrl && !b.directPrintNoOcr && b.sourceUrl !== effectivePdfUrl) {
          return false;
        }
        // Reject partial/bwb_ cached PDF if current item resolves to a complete non-partial edition
        if (
          item.formats.pdf &&
          !item.isPartialVolume &&
          (!item.iaIdentifier || !/^bwb_/i.test(item.iaIdentifier)) &&
          (/bwb_/i.test(b.sourceUrl) ||
            detectPartialVolumeMarker(undefined, undefined, b.sourceUrl).isPartial)
        ) {
          return false;
        }
        return true;
      });

      for (const cand of candidates) {
        if (cand.rawPdfBlob && isDirectPrintPlaceholderBook(cand) && (await isLegacySyntheticBookPdf(cand.rawPdfBlob))) {
          continue;
        }
        return cand;
      }
      return undefined;
    },
    [books]
  );

  const handleImportWorldPrintBook = useCallback(
    async (item: WorldBookResult, category: string) => {
      if (worldActionLockRef.current) return;
      worldActionLockRef.current = true;
      setImportingWorldId(item.id);
      setImportingActionMode('read');
      setImportProgress({ stage: `Resolving ${item.title} (no OCR)…`, percent: 8 });
      try {
        let parsedBook = await findValidCachedBookForWorldItem(item, false);
        if (!parsedBook) {
          parsedBook = await importWorldBookDirectPrint(item, category, (stage, percent) => {
            setImportProgress({ stage, percent });
          });
          await saveBook(parsedBook);
          syncBookToCloudIfSignedIn(parsedBook);
          setBooks((prev) => [parsedBook!, ...prev]);
        }
        if (parsedBook.rawPdfBlob && parsedBook.rawPdfBlob.size >= 64) {
          scheduleAdjacentPdfPrefetch({
            pdfBlob: parsedBook.rawPdfBlob,
            anchorPage: 1,
            zoomPercent: 115,
            stepSize: 1,
            includeAnchor: true,
          });
        }
        setActiveBookId(parsedBook.id);
        setChapterIndex(0);
        setSentenceIndex(0);
        setPdfPage(1);
        setIsDualPane(false);
        setCustomOriginalSentences(null);
        setIsTranslatedAudio(false);
        setActiveTab('reader');
        setReaderSubTab('original');
        showNotice(`Opened “${parsedBook.title}” in Original PDF (No OCR).`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to open this original print record.');
      } finally {
        worldActionLockRef.current = false;
        setImportingWorldId(null);
        setImportingActionMode(null);
        setImportProgress(null);
      }
    },
    [findValidCachedBookForWorldItem, showNotice, syncBookToCloudIfSignedIn]
  );

  const handleImportWorldBook = useCallback(
    async (item: WorldBookResult, category: string, mode: WorldBookActionMode = 'read') => {
      if (worldActionLockRef.current) return;
      worldActionLockRef.current = true;

      if (mode === 'listen') {
        // Unlock browser speech & audio immediately within the user click gesture
        unlockAudioPlayback();
        ambientSoundEngine.unlock();
      }

      setImportingWorldId(item.id);
      setImportingActionMode(mode);
      setImportProgress({ stage: `Connecting to ${item.title}…`, percent: 12 });
      try {
        let parsedBook = await findValidCachedBookForWorldItem(item, true);
        if (parsedBook) {
          cacheParsedWorldBookScanCopy(item.id, parsedBook, item);
        } else {
          parsedBook = await importWorldBook(
            item,
            category,
            (stage, percent) => {
              setImportProgress({ stage, percent });
            },
            { fastOpen: true }
          );
          setBooks((prev) => [parsedBook!, ...prev]);
          // Persist heavy PDF blob + cloud sync asynchronously AFTER opening so Reader never stalls on disk I/O
          void saveBook(parsedBook)
            .then(() => syncBookToCloudIfSignedIn(parsedBook!))
            .catch(() => {});
        }

        if (parsedBook.rawPdfBlob && parsedBook.rawPdfBlob.size >= 64) {
          scheduleAdjacentPdfPrefetch({
            pdfBlob: parsedBook.rawPdfBlob,
            anchorPage: 1,
            zoomPercent: 115,
            stepSize: 1,
            includeAnchor: true,
            translateOverlayOptions:
              mode === 'translate'
                ? {
                    sourceLang: parsedBook.language || 'auto',
                    translateToLang: targetLang,
                    translationMode,
                    keepTechTerms,
                    simpleOutput,
                  }
                : undefined,
          });
        }

        if (mode === 'translate') {
          setActiveBookId(parsedBook.id);
          setChapterIndex(0);
          setSentenceIndex(0);
          setPdfPage(1);
          setCustomOriginalSentences(null);
          setIsTranslatedAudio(false);
          setActiveTab('reader');
          setReaderSubTab('translated');
          const useWideDualView = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
          setIsDualPane(useWideDualView);
          showNotice(
            useWideDualView
              ? `Opened “${parsedBook.title}” in Synchronized Dual View (${targetLangName}).`
              : `Opened “${parsedBook.title}” — translating to ${targetLangName}.`
          );
        } else if (mode === 'listen') {
          let listenPage = 1;
          let listenParagraphs = parsedBook.chapters[0]?.paragraphs || [];
          let resolvedBook = parsedBook;

          if (parsedBook.rawPdfBlob && parsedBook.rawPdfBlob.size >= 64) {
            const maxProbePages = Math.min(3, Math.max(1, parsedBook.totalPages || 3));
            let foundParas: string[] = [];
            for (let probePg = 1; probePg <= maxProbePages; probePg++) {
              const cachedPg = parsedBook.pageParagraphs?.[probePg - 1];
              if (cachedPg && cachedPg.length > 0 && hasReadablePdfParagraphs(cachedPg)) {
                foundParas = cachedPg;
                listenPage = probePg;
                break;
              }
              const extracted = await extractPdfSinglePageParagraphs(parsedBook.rawPdfBlob, probePg);
              if (extracted.length > 0) {
                foundParas = extracted;
                listenPage = probePg;
                break;
              }
            }

            if (foundParas.length === 0) {
              // Scanned or garbled-font PDF: automatically run OCR on first readable page (1..3)
              setImportProgress({
                stage: 'Scanned PDF detected — running automatic OCR for voice reading…',
                percent: 82,
              });
              const ocrCtrl = new AbortController();
              const ocrLangHint = findWorldLanguage(parsedBook.language || 'en')?.ocrLang || 'eng';
              for (let ocrPg = 1; ocrPg <= maxProbePages; ocrPg++) {
                try {
                  const overlay = await recognizeAndCacheScannedPageOverlay({
                    pdfBlob: parsedBook.rawPdfBlob,
                    pageNumber: ocrPg,
                    zoomPercent: 115,
                    sourceLang: parsedBook.language || 'auto',
                    ocrLang: ocrLangHint,
                    translateToLang: parsedBook.language && parsedBook.language !== 'auto' ? parsedBook.language : 'en',
                    translationMode: 'free',
                    keepTechTerms: true,
                    signal: ocrCtrl.signal,
                  });
                  if (overlay && overlay.sourceParagraphs.length > 0) {
                    foundParas = overlay.sourceParagraphs;
                    listenPage = ocrPg;
                    const ocrText = foundParas.join('\n\n');
                    const detectedOcrLang = detectTextLanguage(ocrText);
                    const nextPageParas = Array.from(
                      { length: Math.max(parsedBook.totalPages || 1, ocrPg) },
                      (_, i) => (parsedBook!.pageParagraphs?.[i] ? [...parsedBook!.pageParagraphs[i]] : [])
                    );
                    nextPageParas[ocrPg - 1] = foundParas;
                    const nextChapters = parsedBook.chapters.map((ch, idx) =>
                      idx === 0
                        ? {
                            ...ch,
                            paragraphs: foundParas,
                            wordCount: ocrText.split(/\s+/).filter(Boolean).length,
                          }
                        : ch
                    );
                    resolvedBook = {
                      ...parsedBook,
                      language:
                        (parsedBook.language === 'auto' || parsedBook.language === 'en') &&
                        detectedOcrLang &&
                        detectedOcrLang !== 'en'
                          ? detectedOcrLang
                          : parsedBook.language,
                      chapters: nextChapters,
                      pageParagraphs: nextPageParas,
                      totalWords: nextChapters.reduce((s, c) => s + c.wordCount, 0),
                    };
                    await saveBook(resolvedBook);
                    setBooks((prev) =>
                      prev.map((b) => (b.id === resolvedBook.id ? resolvedBook : b))
                    );
                    break;
                  }
                } catch {
                  // Try next page
                }
              }
            }

            if (foundParas.length > 0) {
              listenParagraphs = foundParas;
            }
          }

          const rawLang = resolvedBook.language || 'en';
          const spokenLang = rawLang === 'auto' ? 'en' : rawLang;
          const sents =
            listenParagraphs.length > 0
              ? buildChapterSentenceModel(listenParagraphs, spokenLang).flatSentences
              : [];

          preserveQueueOnNextBookChangeRef.current = sents.length > 0 ? resolvedBook.id : null;
          preserveOriginalPageQueueRef.current = sents.length > 0;
          setActiveBookId(resolvedBook.id);
          setChapterIndex(0);
          setSentenceIndex(0);
          setPdfPage(listenPage);
          setIsDualPane(false);
          setIsTranslatedAudio(false);
          setActiveTab('reader');
          setReaderSubTab('original');

          if (sents.length > 0) {
            setCustomOriginalSentences(sents);
            engineRef.current?.setQueue(sents, resolveSpeechLang(spokenLang), 0);
            engineRef.current?.play(0);
            showNotice(
              listenPage > 1
                ? `Narrating “${resolvedBook.title}” (Page ${listenPage}).`
                : `Narrating “${resolvedBook.title}”.`
            );
          } else {
            setCustomOriginalSentences(null);
            showNotice(
              `Opened “${resolvedBook.title}” — no readable text found on opening pages; tap OCR Page to extract.`,
              'info'
            );
          }
        } else {
          setActiveBookId(parsedBook.id);
          setChapterIndex(0);
          setSentenceIndex(0);
          setPdfPage(1);
          setIsDualPane(false);
          setCustomOriginalSentences(null);
          setIsTranslatedAudio(false);
          setActiveTab('reader');
          setReaderSubTab('original');
          const pageNote = parsedBook.totalPages
            ? `${parsedBook.totalPages} pages`
            : `${parsedBook.chapters.length} chapters`;
          showNotice(`Opened “${parsedBook.title}” in Original PDF (${pageNote}).`);
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to open this edition.');
      } finally {
        worldActionLockRef.current = false;
        setImportingWorldId(null);
        setImportingActionMode(null);
        setImportProgress(null);
      }
    },
    [
      findValidCachedBookForWorldItem,
      keepTechTerms,
      showNotice,
      simpleOutput,
      targetLang,
      targetLangName,
      translationMode,
    ]
  );

  const handleBookmarkWorldBook = useCallback(
    async (item: WorldBookResult, category: string) => {
      if (worldActionLockRef.current) return;
      worldActionLockRef.current = true;

      try {
        const existingBook = await findValidCachedBookForWorldItem(item, false);
        if (existingBook) {
          const existingBookmarks = bookmarks.filter((bm) => bm.bookId === existingBook.id);
          if (existingBookmarks.length > 0) {
            await Promise.all(existingBookmarks.map((bm) => deleteBookmark(bm.id)));
            setBookmarks((prev) => prev.filter((bm) => bm.bookId !== existingBook.id));
            showNotice(`Removed bookmark for “${existingBook.title}”.`, 'info');
            return;
          }

          const firstChap = existingBook.chapters[0];
          const bmRecord: BookmarkRecord = {
            id: createSafeId('bm'),
            bookId: existingBook.id,
            bookTitle: existingBook.title,
            chapterIndex: 0,
            chapterTitle: firstChap?.title || existingBook.title,
            sentenceIndex: 0,
            pageNumber: 1,
            excerpt:
              firstChap?.paragraphs[0]?.slice(0, 140) || existingBook.title,
            createdAt: Date.now(),
          };
          await saveBookmark(bmRecord);
          setBookmarks((prev) => [bmRecord, ...prev]);
          showNotice(`Bookmarked “${existingBook.title}”.`);
          return;
        }

        setImportingWorldId(item.id);
        setImportingActionMode('read');
        setImportProgress({ stage: `Saving ${item.title} to Library…`, percent: 10 });

        const parsedBook = await importWorldBook(item, category, (stage, percent) => {
          setImportProgress({ stage, percent });
        });
        await saveBook(parsedBook);
        syncBookToCloudIfSignedIn(parsedBook);
        setBooks((prev) => [parsedBook, ...prev]);

        const firstChap = parsedBook.chapters[0];
        const bmRecord: BookmarkRecord = {
          id: createSafeId('bm'),
          bookId: parsedBook.id,
          bookTitle: parsedBook.title,
          chapterIndex: 0,
          chapterTitle: firstChap?.title || parsedBook.title,
          sentenceIndex: 0,
          pageNumber: 1,
          excerpt:
            firstChap?.paragraphs[0]?.slice(0, 140) || parsedBook.title,
          createdAt: Date.now(),
        };
        await saveBookmark(bmRecord);
        setBookmarks((prev) => [bmRecord, ...prev]);
        showNotice(`Bookmarked & saved “${parsedBook.title}” to offline Library.`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to bookmark this book.');
      } finally {
        worldActionLockRef.current = false;
        setImportingWorldId(null);
        setImportingActionMode(null);
        setImportProgress(null);
      }
    },
    [bookmarks, findValidCachedBookForWorldItem, showNotice]
  );

  const handleOpenScanCopy = useCallback(
    async (item: WorldBookResult, category: string) => {
      await actionLockRef.current.runLocked(
        `open-scan:${item.id}`,
        async () => {
          scanCopyAbortRef.current?.abort();
          const controller = new AbortController();
          scanCopyAbortRef.current = controller;

          const cachedPayload = getCachedScanCopy(item.id);

          setScanModalState({
            book: item,
            category,
            preview: null,
            previewLoading: true,
            payload: cachedPayload,
            loading: false,
            progress: null,
            error: null,
          });

          try {
            const preview = await fetchQuickViewPreview(item, controller.signal);
            if (controller.signal.aborted) return;
            setScanModalState((prev) => {
              if (!prev || prev.book.id !== item.id) return prev;
              const mergedFormats = preview.resolvedFormats
                ? {
                    pdf: preview.resolvedFormats.pdf || prev.book.formats.pdf,
                    epub: preview.resolvedFormats.epub || prev.book.formats.epub,
                    txt: preview.resolvedFormats.txt || prev.book.formats.txt,
                  }
                : prev.book.formats;
              return {
                ...prev,
                book: {
                  ...prev.book,
                  iaIdentifier: preview.iaIdentifier || prev.book.iaIdentifier,
                  pageCount: preview.pageCount ?? prev.book.pageCount,
                  formats: mergedFormats,
                },
                preview,
                previewLoading: false,
              };
            });
          } catch (err) {
            if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
              return;
            }
            setScanModalState((prev) =>
              prev && prev.book.id === item.id
                ? { ...prev, previewLoading: false }
                : prev
            );
          }
        },
        { cooldownMs: 300 }
      );
    },
    []
  );

  const handleStartFullScanFromModal = useCallback(async () => {
    if (!scanModalState || scanModalState.loading) return;
    await actionLockRef.current.runLocked('full-scan-modal', async () => {
      const { book: item, category } = scanModalState;

      scanCopyAbortRef.current?.abort();
      const controller = new AbortController();
      scanCopyAbortRef.current = controller;

      setScanModalState((prev) =>
        prev && prev.book.id === item.id
          ? {
              ...prev,
              loading: true,
              progress: { stage: `Preparing full scan for ${item.title}…`, percent: 10 },
              error: null,
            }
          : prev
      );

      try {
        const payload = await loadScanCopyForWorldBook(
          item,
          category,
          (stage, percent) => {
            if (!controller.signal.aborted) {
              setScanModalState((prev) =>
                prev && prev.book.id === item.id
                  ? { ...prev, progress: { stage, percent } }
                  : prev
              );
            }
          },
          controller.signal
        );
        if (controller.signal.aborted) return;
        setScanModalState((prev) =>
          prev && prev.book.id === item.id
            ? {
                ...prev,
                book: payload.totalPages ? { ...prev.book, pageCount: payload.totalPages } : prev.book,
                payload,
                loading: false,
                progress: null,
                error: null,
              }
            : prev
        );
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setScanModalState((prev) =>
          prev && prev.book.id === item.id
            ? {
                ...prev,
                loading: false,
                progress: null,
                error: err instanceof Error ? err.message : 'Unable to open scan copy.',
              }
            : prev
        );
      }
    });
  }, [scanModalState]);

  const handleDownloadWorldBookFile = useCallback(
    async (item: WorldBookResult) => {
      if (worldActionLockRef.current) return;
      worldActionLockRef.current = true;
      setDownloadingWorldFileId(item.id);
      setImportProgress({ stage: `Downloading “${item.title}”…`, percent: 5 });
      showNotice(`Downloading “${item.title}”...`, 'info');
      try {
        const cachedBook = await findValidCachedBookForWorldItem(item, true);
        const ext = await downloadFullPdfForWorldBook(
          item,
          (stage, percent) => {
            setImportProgress({ stage, percent });
          },
          undefined,
          cachedBook
        );
        showNotice(`Downloaded full ${ext} for “${item.title}”.`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to download PDF.');
      } finally {
        worldActionLockRef.current = false;
        setDownloadingWorldFileId(null);
        setImportProgress(null);
      }
    },
    [findValidCachedBookForWorldItem, showNotice]
  );

  const handleConfirmSaveModal = useCallback(
    async (payload: SaveFileModalConfirmPayload) => {
      if (!saveModalTarget || worldActionLockRef.current) return;
      worldActionLockRef.current = true;
      const { item, category } = saveModalTarget;

      saveModalAbortRef.current?.abort();
      const controller = new AbortController();
      saveModalAbortRef.current = controller;

      setDownloadingOriginalId(item.id);
      setImportProgress({ stage: `Starting ${item.title}…`, percent: 5 });

      try {
        const existingBook = await findValidCachedBookForWorldItem(item, false);

        const result = await downloadTranslatedWorldBookFile({
          item,
          category,
          existingBook,
          targetLang: payload.targetLang,
          outputFormat: payload.outputFormat,
          translationMode: payload.translationMode,
          keepTechTerms: payload.keepTechTerms,
          simpleOutput: payload.simpleOutput,
          preserveVisualLayout: payload.preserveVisualLayout,
          onProgress: (stage, percent) => setImportProgress({ stage, percent }),
          signal: controller.signal,
        });

        if (result.parsedBook && !existingBook) {
          await saveBook(result.parsedBook);
          syncBookToCloudIfSignedIn(result.parsedBook);
          setBooks((prev) =>
            prev.some((b) => b.id === result.parsedBook!.id)
              ? prev
              : [result.parsedBook!, ...prev]
          );
        }

        if (result.parsedBook && result.translatedChapters) {
          const bookId = result.parsedBook.id;
          const entriesToPersist: Array<{ key: string; bookId: string; paragraphs: string[] }> = [];
          setTranslatedCache((prev) => {
            const next = { ...prev };
            result.translatedChapters!.forEach((paras, idx) => {
              if (!paras || paras.length === 0) return;
              const specificKey = buildTranslationCacheKey(
                bookId,
                idx,
                payload.targetLang,
                payload.translationMode,
                payload.keepTechTerms,
                payload.simpleOutput
              );
              const fallbackKey = `${bookId}::${idx}::${payload.targetLang}`;
              next[specificKey] = paras;
              next[fallbackKey] = paras;
              entriesToPersist.push({ key: specificKey, bookId, paragraphs: paras });
              entriesToPersist.push({ key: fallbackKey, bookId, paragraphs: paras });
            });
            return next;
          });
          if (entriesToPersist.length > 0) {
            void saveTranslatedCacheBatch(entriesToPersist);
          }
          if (payload.targetLang !== 'original') {
            let recordedAny = false;
            result.translatedChapters.forEach((paras, idx) => {
              if (!paras || paras.length === 0) return;
              const ch = result.parsedBook!.chapters[idx];
              const pageUnits =
                ch?.startPage && ch?.endPage && ch.endPage >= ch.startPage
                  ? ch.endPage - ch.startPage + 1
                  : Math.max(1, Math.ceil((ch?.wordCount || 250) / 280));
              const unitKey = `${bookId}::save-${idx}::${payload.targetLang}`;
              if (recordTranslatedPage(unitKey, pageUnits).recorded) {
                recordedAny = true;
              }
            });
            if (recordedAny) {
              setStatsRevision((rev) => rev + 1);
            }
          }
        }

        const langName =
          payload.targetLang === 'original'
            ? 'Original Language'
            : findWorldLanguage(payload.targetLang)?.name || payload.targetLang.toUpperCase();
        showNotice(`Saved & downloaded “${item.title}” (${langName} · ${result.ext}).`);
        setSaveModalTarget(null);
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          showNotice(err instanceof Error ? err.message : 'Unable to translate and save file.');
        }
      } finally {
        worldActionLockRef.current = false;
        setDownloadingOriginalId(null);
        setImportProgress(null);
      }
    },
    [saveModalTarget, findValidCachedBookForWorldItem, showNotice]
  );

  const handleImportFromUrl = useCallback(
    async (url: string) => {
      if (worldActionLockRef.current) return;
      let validatedUrl: string;
      try {
        validatedUrl = validateHttpUrl(url);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Please enter a valid HTTP or HTTPS URL.', 'error');
        return;
      }
      worldActionLockRef.current = true;
      setImportingWorldId('direct-url');
      setImportProgress({ stage: 'Connecting to book website…', percent: 5 });
      try {
        const parsedBook = await importBookFromDirectUrl(validatedUrl, (stage, percent) => {
          setImportProgress({ stage, percent });
        });
        await saveBook(parsedBook);
        syncBookToCloudIfSignedIn(parsedBook);
        setBooks((prev) => [parsedBook, ...prev]);
        setActiveBookId(parsedBook.id);
        setChapterIndex(0);
        setSentenceIndex(0);
        setPdfPage(1);
        setIsDualPane(false);
        setCustomOriginalSentences(null);
        setIsTranslatedAudio(false);
        setActiveTab('reader');
        setReaderSubTab('original');
        showNotice(
          parsedBook.directPrintNoOcr
            ? `Opened “${parsedBook.title}” — complete website original PDF (${parsedBook.totalPages || parsedBook.chapters.length} pages, without OCR).`
            : `Downloaded “${parsedBook.title}” (${parsedBook.chapters.length} chapters) in 1 click.`
        );
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to fetch book from this URL.');
      } finally {
        worldActionLockRef.current = false;
        setImportingWorldId(null);
        setImportProgress(null);
      }
    },
    [showNotice]
  );

  const handleTranslateFullBook = useCallback(async () => {
    if (!activeBook) return;
    await actionLockRef.current.runLocked('translate-full-book', async () => {
      fullBookAbortRef.current?.abort();
      const controller = new AbortController();
      fullBookAbortRef.current = controller;

      const isPdf = Boolean(activeBook.rawPdfBlob && activeBook.rawPdfBlob.size >= 64);
      const totalPages = isPdf
        ? Math.max(1, activeBook.totalPages || activeBook.chapters.length || 1)
        : activeBook.chapters.length;
      setFullBookProgress({ current: 0, total: totalPages });
      setReaderSubTab('translated');

    const batchPersist: Array<{ key: string; bookId: string; paragraphs: string[] }> = [];
    const targetOcr = findWorldLanguage(targetLang)?.ocrLang || 'eng';
    const bookOcr =
      activeBook.language && activeBook.language !== 'auto'
        ? findWorldLanguage(activeBook.language)?.ocrLang || targetOcr
        : targetOcr !== 'eng'
        ? `eng+${targetOcr}`
        : 'eng';

    try {
      let completedCount = 0;
      const concurrency = 3;

      if (isPdf && activeBook.rawPdfBlob) {
        const pageIndices = Array.from({ length: totalPages }, (_, idx) => idx + 1);
        let cursor = 0;
        const worker = async () => {
          while (!controller.signal.aborted) {
            const idx = cursor++;
            if (idx >= pageIndices.length) return;
            const pgNum = pageIndices[idx];
            const key = `${activeBook.id}::page-${pgNum}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`;
            const fallbackKey = `${activeBook.id}::page-${pgNum}::${targetLang}`;

            if (!translatedCache[key]) {
              let sourceParas = await extractPdfSinglePageParagraphs(
                activeBook.rawPdfBlob!,
                pgNum
              ).catch(() => []);
              if (sourceParas.length === 0) {
                sourceParas = (activeBook.pageParagraphs?.[pgNum - 1] || []).filter(
                  (p) => p.trim().length > 0
                );
              }
              if (sourceParas.length > 0 && !hasReadablePdfParagraphs(sourceParas)) {
                sourceParas = [];
              }
              let translated: string[] = [];
              if (sourceParas.length > 0) {
                translated = await translateParagraphsAligned(
                  sourceParas,
                  activeBook.language || 'auto',
                  targetLang,
                  () => {},
                  controller.signal,
                  { mode: translationMode, keepTechTerms, simple: simpleOutput }
                );
              } else {
                const ov = await recognizeAndCacheScannedPageOverlay({
                  pdfBlob: activeBook.rawPdfBlob!,
                  pageNumber: pgNum,
                  zoomPercent: 115,
                  sourceLang: activeBook.language || 'auto',
                  ocrLang: bookOcr,
                  translateToLang: targetLang,
                  translationMode,
                  keepTechTerms,
                  simpleOutput: Boolean(simpleOutput),
                  signal: controller.signal,
                }).catch(() => null);
                if (ov && ov.translatedParagraphs.length > 0) {
                  translated = ov.translatedParagraphs;
                }
              }

              if (!controller.signal.aborted && translated.length > 0) {
                setTranslatedCache((prev) => ({
                  ...prev,
                  [key]: translated,
                  [fallbackKey]: translated,
                }));
                batchPersist.push(
                  { key, bookId: activeBook.id, paragraphs: translated },
                  { key: fallbackKey, bookId: activeBook.id, paragraphs: translated }
                );
                if (
                  recordTranslatedPage(`${activeBook.id}::page-${pgNum}::${targetLang}`, 1).recorded
                ) {
                  setStatsRevision((rev) => rev + 1);
                }
              }
            }
            completedCount++;
            if (!controller.signal.aborted) {
              setFullBookProgress({ current: completedCount, total: totalPages });
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(concurrency, pageIndices.length) }, () => worker())
        );
      } else {
        const chapIndices = Array.from({ length: totalPages }, (_, idx) => idx);
        let cursor = 0;
        const worker = async () => {
          while (!controller.signal.aborted) {
            const idx = cursor++;
            if (idx >= chapIndices.length) return;
            const i = chapIndices[idx];
            const ch = activeBook.chapters[i];
            const key = `${activeBook.id}::${i}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`;
            const fallbackKey = `${activeBook.id}::${i}::${targetLang}`;

            if (!translatedCache[key] && ch?.paragraphs?.length) {
              const translated = await translateParagraphsAligned(
                ch.paragraphs,
                activeBook.language || 'auto',
                targetLang,
                () => {},
                controller.signal,
                { mode: translationMode, keepTechTerms, simple: simpleOutput }
              );
              if (!controller.signal.aborted && translated.length > 0) {
                setTranslatedCache((prev) => ({
                  ...prev,
                  [key]: translated,
                  [fallbackKey]: translated,
                }));
                batchPersist.push(
                  { key, bookId: activeBook.id, paragraphs: translated },
                  { key: fallbackKey, bookId: activeBook.id, paragraphs: translated }
                );
                const pageUnits =
                  ch.startPage && ch.endPage && ch.endPage >= ch.startPage
                    ? ch.endPage - ch.startPage + 1
                    : Math.max(1, Math.ceil((ch.wordCount || 250) / 280));
                if (recordTranslatedPage(`${activeBook.id}::ch-${i}::${targetLang}`, pageUnits).recorded) {
                  setStatsRevision((rev) => rev + 1);
                }
              }
            }
            completedCount++;
            if (!controller.signal.aborted) {
              setFullBookProgress({ current: completedCount, total: totalPages });
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(concurrency, chapIndices.length) }, () => worker())
        );
      }

      if (batchPersist.length > 0) {
        void saveTranslatedCacheBatch(batchPersist);
      }
      if (!controller.signal.aborted) {
        showNotice(
          `Full book converted (${totalPages} ${isPdf ? 'pages' : 'chapters'}) and cached for reading & PDF export.`
        );
      }
    } catch (err) {
      if (batchPersist.length > 0) {
        void saveTranslatedCacheBatch(batchPersist);
      }
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        showNotice(err instanceof Error ? err.message : 'Full book translation paused.');
      }
    } finally {
      setFullBookProgress(null);
    }
    });
  }, [activeBook, targetLang, translationMode, keepTechTerms, simpleOutput, translatedCache, showNotice]);

  const handleCacheChapterTranslation = useCallback(
    (cacheKey: string, paragraphs: string[]) => {
      const ownerBookId = extractBookIdFromTranslationCacheKey(cacheKey) || activeBook?.id || '';
      const fallbackKey =
        activeBook && !cacheKey.includes('::page-')
          ? `${activeBook.id}::${chapterIndex}::${targetLang}`
          : null;
      setTranslatedCache((prev) => ({
        ...prev,
        [cacheKey]: paragraphs,
        ...(fallbackKey ? { [fallbackKey]: paragraphs } : {}),
      }));
      if (ownerBookId) {
        void saveTranslatedCacheEntry(cacheKey, ownerBookId, paragraphs);
        if (fallbackKey && activeBook) {
          void saveTranslatedCacheEntry(fallbackKey, activeBook.id, paragraphs);
        }
        if (isUserVerifiedForCloudSync(authUser) && paragraphs.length > 0) {
          const transPayload = {
            cacheKey,
            bookId: ownerBookId,
            targetLang,
            translationMode,
            paragraphs,
          };
          const entityKey = `${authUser.uid}::translation::${toSafeFirestoreDocId(cacheKey)}`;
          if (!isOnline) {
            enqueueSyncTask({
              entityKey,
              kind: 'translation',
              userId: authUser.uid,
              payload: transPayload,
            });
          } else {
            void syncTranslationToCloud(authUser, transPayload).catch(() => {
              enqueueSyncTask({
                entityKey,
                kind: 'translation',
                userId: authUser.uid,
                payload: transPayload,
              });
            });
          }
        }
        if (paragraphs.length > 0 && !translatedCache[cacheKey]) {
          const isPageKey = cacheKey.includes('::page-');
          const ch = !isPageKey ? activeBook?.chapters[chapterIndex] : undefined;
          const pageUnits = isPageKey
            ? 1
            : ch?.startPage && ch?.endPage && ch.endPage >= ch.startPage
            ? ch.endPage - ch.startPage + 1
            : Math.max(1, Math.ceil((ch?.wordCount || 250) / 280));
          const statsUnitId = isPageKey
            ? `${ownerBookId}::${cacheKey.match(/page-\d+/)?.[0] || 'page'}::${targetLang}`
            : `${ownerBookId}::ch-${chapterIndex}::${targetLang}`;
          if (recordTranslatedPage(statsUnitId, pageUnits).recorded) {
            setStatsRevision((rev) => rev + 1);
          }
        }
      }
    },
    [activeBook, authUser, chapterIndex, isOnline, targetLang, translationMode, translatedCache]
  );

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      await actionLockRef.current.runLocked(`delete:${bookId}`, async () => {
        await deleteBook(bookId);
        setBooks((prev) => {
          const next = prev.filter((b) => b.id !== bookId);
          if (activeBookId === bookId) {
            engineRef.current?.pause();
            setActiveBookId(next[0]?.id || null);
            setChapterIndex(0);
            setSentenceIndex(0);
            setPdfPage(1);
          }
          return next;
        });
        setBookmarks((prev) => prev.filter((bm) => bm.bookId !== bookId));
        setTranslatedCache((prev) => {
          const next: Record<string, string[]> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (extractBookIdFromTranslationCacheKey(k) !== bookId) {
              next[k] = v;
            }
          }
          return next;
        });
        showNotice('Removed book from local library.');
      });
    },
    [activeBookId, showNotice]
  );

  const handleBookmarkPageOrSentence = useCallback(
    async (pageNumber: number, sentIdx: number, excerpt: string) => {
      if (!activeBook || !activeChapter) return;
      await actionLockRef.current.runLocked(
        `bookmark-page:${activeBook.id}:${pageNumber}:${sentIdx}`,
        async () => {
          const existingMatch = bookmarks.find(
            (bm) =>
              bm.bookId === activeBook.id &&
              (bm.pageNumber
                ? bm.pageNumber === pageNumber
                : bm.chapterIndex === chapterIndex)
          );
          if (existingMatch) {
            await deleteBookmark(existingMatch.id);
            setBookmarks((prev) => prev.filter((bm) => bm.id !== existingMatch.id));
            showNotice(`Removed bookmark at p. ${pageNumber}.`, 'info');
            return;
          }

          const record: BookmarkRecord = {
            id: createSafeId('bm'),
            bookId: activeBook.id,
            bookTitle: activeBook.title,
            chapterIndex,
            chapterTitle: activeChapter.title,
            sentenceIndex: sentIdx,
            pageNumber,
            excerpt: excerpt.slice(0, 160),
            createdAt: Date.now(),
          };
          await saveBookmark(record);
          setBookmarks((prev) => [record, ...prev]);
          showNotice(`Pinned bookmark at p. ${pageNumber}.`);
        },
        { cooldownMs: 400 }
      );
    },
    [activeBook, activeChapter, bookmarks, chapterIndex, showNotice]
  );

  const handleApplyOcrText = useCallback(
    async (pageNumber: number, ocrText: string, options?: { silent?: boolean }) => {
      if (!activeBook) return;
      const paragraphs = ocrText
        .split(/\n{2,}/)
        .map((p) => p.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (paragraphs.length === 0) return;

      const updatedChapters = activeBook.chapters.map((ch, idx) =>
        idx === chapterIndex
          ? {
              ...ch,
              paragraphs,
              wordCount: paragraphs.join(' ').split(/\s+/).filter(Boolean).length,
            }
          : ch
      );
      const nextPageParagraphs = activeBook.rawPdfBlob
        ? (() => {
            const total = Math.max(activeBook.totalPages || 1, pageNumber);
            const arr = Array.from({ length: total }, (_, idx) =>
              activeBook.pageParagraphs?.[idx] ? [...activeBook.pageParagraphs[idx]] : []
            );
            arr[pageNumber - 1] = paragraphs;
            return arr;
          })()
        : activeBook.pageParagraphs;
      const detectedLang = detectTextLanguage(ocrText);
      const shouldUpdateLang =
        (activeBook.language === 'en' || activeBook.language === 'auto') &&
        detectedLang &&
        detectedLang !== 'en';
      const nextLang = shouldUpdateLang ? detectedLang : activeBook.language;

      const updatedBook: BookRecord = {
        ...activeBook,
        language: nextLang,
        chapters: updatedChapters,
        pageParagraphs: nextPageParagraphs,
        totalWords: updatedChapters.reduce((sum, c) => sum + c.wordCount, 0),
      };
      await saveBook(updatedBook);
      setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));

      if (!stateRef.current.isTranslatedAudio) {
        const rebuilt = buildChapterSentenceModel(paragraphs, nextLang || 'en').flatSentences;
        if (rebuilt.length > 0) {
          preserveOriginalPageQueueRef.current = Boolean(updatedBook.rawPdfBlob);
          setCustomOriginalSentences(rebuilt);
          const safeIdx = Math.max(
            0,
            Math.min(stateRef.current.sentenceIndex, rebuilt.length - 1)
          );
          engineRef.current?.setQueue(rebuilt, resolveSpeechLang(nextLang || 'en'), safeIdx);
        }
      }

      if (!options?.silent) {
        showNotice(`Saved page ${pageNumber} text to offline library & audio queue.`);
      }
    },
    [activeBook, chapterIndex, showNotice]
  );

  const handleSyncBookTotalPages = useCallback(async (bookId: string, discoveredTotal: number) => {
    if (!discoveredTotal || discoveredTotal < 1) return;
    let updatedToPersist: BookRecord | null = null;
    setBooks((prev) =>
      prev.map((b) => {
        if (b.id !== bookId) return b;
        const reconciled = reconcilePageCountMonotonic(b.totalPages, discoveredTotal, 'pdfjs');
        if (!reconciled.upgraded || !reconciled.pageCount) return b;
        updatedToPersist = {
          ...b,
          totalPages: reconciled.pageCount,
          metadataStatus: 'complete',
          pageCountSource: reconciled.source,
        };
        return updatedToPersist;
      })
    );
    if (updatedToPersist) {
      await saveBook(updatedToPersist).catch(() => {});
    }
  }, []);

  const handleSaveConvertedAsBook = useCallback(
    async (
      title: string,
      sourceText: string,
      translatedText: string,
      sourceLang: string,
      tLang: string
    ) => {
      await actionLockRef.current.runLocked(
        'save-converted-book',
        async () => {
          const origParas = sourceText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
          const transParas = translatedText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
          const bookId = createSafeId('book');
          const newBook: BookRecord = ensureBookHasOriginalPdf({
            id: bookId,
            title,
            author: 'Manual Conversion',
            language: sourceLang,
            category: 'Converted Text',
            format: 'txt',
            coverSvgDataUrl: generateTypographicCoverSvg(title, 'Manual Conversion', tLang.toUpperCase()),
            chapters: [
              {
                index: 0,
                title: 'Original Text',
                paragraphs: origParas,
                wordCount: origParas.join(' ').split(/\s+/).filter(Boolean).length,
              },
              {
                index: 1,
                title: `Converted (${tLang.toUpperCase()})`,
                paragraphs: transParas,
                wordCount: transParas.join(' ').split(/\s+/).filter(Boolean).length,
              },
            ],
            totalWords:
              origParas.join(' ').split(/\s+/).filter(Boolean).length +
              transParas.join(' ').split(/\s+/).filter(Boolean).length,
            createdAt: Date.now(),
          });
          await saveBook(newBook);
          syncBookToCloudIfSignedIn(newBook);
          setBooks((prev) => [newBook, ...prev]);
          setActiveBookId(newBook.id);
          setChapterIndex(0);
          setSentenceIndex(0);
          setPdfPage(1);
          setReaderSubTab('original');
          showNotice(`Saved “${title}” to your offline Library.`);
        },
        { cooldownMs: 400 }
      );
    },
    [showNotice]
  );

  const handleWordLookup = useCallback(
    async (
      word: string,
      contextSentence: string,
      x: number,
      y: number,
      sourceLangOverride?: string
    ) => {
      const clean = word.trim();
      if (!clean) return;
      lookupAbortRef.current?.abort();
      const controller = new AbortController();
      lookupAbortRef.current = controller;

      const srcLang = sourceLangOverride || activeBook?.language || 'en';
      setSavedVocabKey(null);
      setWordLookup({
        word: clean,
        contextSentence,
        sourceLang: srcLang,
        targetLang,
        translation: '',
        loading: true,
        x,
        y,
      });

      try {
        const translated = await translateTextCascaded(
          clean,
          srcLang,
          targetLang,
          controller.signal,
          { mode: translationMode, keepTechTerms, simple: simpleOutput }
        );
        if (controller.signal.aborted) return;
        setWordLookup((prev) =>
          prev ? { ...prev, translation: translated, loading: false } : null
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setWordLookup((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                error: err instanceof Error ? err.message : 'Lookup failed',
              }
            : null
        );
      }
    },
    [activeBook?.language, targetLang, translationMode, keepTechTerms, simpleOutput]
  );

  const handleSaveToVocabulary = useCallback(
    async (lookup: WordLookupState) => {
      await actionLockRef.current.runLocked(
        `vocab:${lookup.word}:${lookup.targetLang}`,
        async () => {
          const record: VocabularyRecord = {
            id: createSafeId('vocab'),
            bookId: activeBook?.id || 'general',
            bookTitle: activeBook?.title || 'BhashaBook',
            word: lookup.word,
            translation: lookup.translation,
            sourceLang: lookup.sourceLang,
            targetLang: lookup.targetLang,
            contextSentence: lookup.contextSentence,
            mastered: false,
            createdAt: Date.now(),
          };
          await saveVocabulary(record);
          setVocabulary((prev) => [record, ...prev]);
          setSavedVocabKey(`${lookup.word}::${lookup.targetLang}`);
          showNotice(`Saved “${lookup.word}” to Vocabulary flashcards.`, 'success');
        },
        { cooldownMs: 400 }
      );
    },
    [activeBook, showNotice]
  );

  const handleToggleKeepScreenAwake = useCallback(() => {
    setKeepScreenAwake((prev) => {
      const next = !prev;
      try {
        safeStorage.setItem('bhashabook_keep_awake_v1', next ? 'true' : 'false');
      } catch {
        // ignore storage errors
      }
      showNotice(
        next
          ? 'Screen Wake Lock enabled — screen stays awake while reading.'
          : 'Screen Lock allowed — background playback continues with screen off.',
        'info'
      );
      return next;
    });
  }, [showNotice]);

  // Proactive lookahead pre-extraction / pre-translation near page or chapter boundaries so narration transitions have zero break
  const prefetchedBoundaryRef = useRef<string>('');
  useEffect(() => {
    if (!isPlaying || !activeBook || activeSentences.length === 0) return;
    if (sentenceIndex < Math.max(0, activeSentences.length - 2)) return;

    const boundarySig = `${activeBook.id}::${pdfPage}::${chapterIndex}::${isTranslatedAudio ? targetLang : 'orig'}`;
    if (prefetchedBoundaryRef.current === boundarySig) return;
    prefetchedBoundaryRef.current = boundarySig;

    if (activeBook.rawPdfBlob && activeBook.rawPdfBlob.size >= 64) {
      const totalPages = Math.max(1, activeBook.totalPages || activeBook.chapters.length || 1);
      if (pdfPage >= totalPages) return;
      const nextPg = pdfPage + 1;
      scheduleAdjacentPdfPrefetch({
        pdfBlob: activeBook.rawPdfBlob,
        anchorPage: pdfPage,
        zoomPercent: 115,
        stepSize: 1,
        includeAnchor: false,
      });
      if (isTranslatedAudio && isOnline) {
        const candKey = buildTranslationCacheKey(
          activeBook.id,
          `page-${nextPg}`,
          targetLang,
          translationMode,
          keepTechTerms,
          simpleOutput
        );
        if (!translatedCache[candKey]) {
          void (async () => {
            try {
              let paras = (activeBook.pageParagraphs?.[nextPg - 1] || []).filter((p) => p.trim());
              if (paras.length === 0 || !hasReadablePdfParagraphs(paras)) {
                paras = await extractPdfSinglePageParagraphs(activeBook.rawPdfBlob!, nextPg);
              }
              if (paras.length > 0) {
                const translated = await translateParagraphsAligned(
                  paras,
                  activeBook.language || 'auto',
                  targetLang,
                  () => {},
                  undefined,
                  { mode: translationMode, keepTechTerms, simple: simpleOutput }
                );
                if (translated.length > 0) {
                  setTranslatedCache((prev) => ({
                    ...prev,
                    [candKey]: translated,
                    [`${activeBook.id}::page-${nextPg}::${targetLang}`]: translated,
                  }));
                }
              }
            } catch {
              // Silent background prefetch
            }
          })();
        }
      }
    } else if (isTranslatedAudio && isOnline && chapterIndex + 1 < activeBook.chapters.length) {
      const nextChap = chapterIndex + 1;
      const nextParas = activeBook.chapters[nextChap]?.paragraphs || [];
      const candKey = buildTranslationCacheKey(
        activeBook.id,
        nextChap,
        targetLang,
        translationMode,
        keepTechTerms,
        simpleOutput
      );
      if (nextParas.length > 0 && !translatedCache[candKey]) {
        void translateParagraphsAligned(
          nextParas,
          activeBook.language || 'auto',
          targetLang,
          () => {},
          undefined,
          { mode: translationMode, keepTechTerms, simple: simpleOutput }
        )
          .then((translated) => {
            if (translated.length > 0) {
              setTranslatedCache((prev) => ({
                ...prev,
                [candKey]: translated,
                [`${activeBook.id}::${nextChap}::${targetLang}`]: translated,
              }));
            }
          })
          .catch(() => {});
      }
    }
  }, [
    isPlaying,
    activeBook,
    activeSentences.length,
    sentenceIndex,
    pdfPage,
    chapterIndex,
    isTranslatedAudio,
    isOnline,
    targetLang,
    translationMode,
    keepTechTerms,
    simpleOutput,
    translatedCache,
  ]);

  // Comprehensive global & reader-aware keyboard shortcuts
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isEditableElement = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
      if (el.getAttribute('role') === 'textbox') return true;
      if (tag === 'INPUT') {
        const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
        return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range'].includes(type);
      }
      return false;
    };

    const isNativeActionControl = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || tag === 'SELECT' || tag === 'INPUT') {
        return true;
      }
      return el.getAttribute('role') === 'button';
    };

    const toggleGlobalPlayback = () => {
      unlockAudioPlayback();
      ambientSoundEngine.unlock();
      if (engineRef.current && isPlaying) {
        cancelContinuationRef.current?.();
        engineRef.current.togglePlay();
        return;
      }
      if (
        hasSeparateAudioResumeRef.current ||
        (activeSentences.length === 0 && audioCheckpoint.bookId)
      ) {
        handleResumeAudio();
        return;
      }
      if (activeSentences.length > 0) {
        engineRef.current?.togglePlay();
      }
    };

    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          return;
        }
      }

      if (commandPaletteOpen) return;

      const target = e.target as HTMLElement | null;
      if (isEditableElement(target)) return;

      if (e.key === 'F1' || (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (shortcutsOpen) return;

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const numTabs: AppTab[] = ['welcome', 'world', 'reader', 'library', 'quran', 'store'];
        const digit = Number(e.key);
        if (digit >= 1 && digit <= 6) {
          e.preventDefault();
          setActiveTab(numTabs[digit - 1]);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          unlockAudioPlayback();
          engineRef.current?.prevSentence();
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          unlockAudioPlayback();
          engineRef.current?.nextSentence();
          return;
        }
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const lower = e.key.toLowerCase();

      if (e.key === ' ' || e.code === 'Space') {
        if (isNativeActionControl(target)) return;
        e.preventDefault();
        toggleGlobalPlayback();
        return;
      }

      if (lower === 'k' && !e.shiftKey) {
        e.preventDefault();
        toggleGlobalPlayback();
        return;
      }

      if (lower === 'j' && !e.shiftKey) {
        e.preventDefault();
        unlockAudioPlayback();
        engineRef.current?.prevSentence();
        return;
      }

      if (lower === 'l' && !e.shiftKey) {
        e.preventDefault();
        unlockAudioPlayback();
        engineRef.current?.nextSentence();
        return;
      }

      if (lower === 's' && !e.shiftKey) {
        e.preventDefault();
        cancelContinuationRef.current?.();
        engineRef.current?.stop();
        showNotice('Audiobook playback stopped.', 'info');
        return;
      }

      if (lower === 'm' && !e.shiftKey) {
        e.preventDefault();
        userModifiedVoicePrefsRef.current = true;
        setVolume((prevVol) => {
          if (prevVol > 0) {
            lastNonZeroVolumeRef.current = prevVol;
            showNotice('Audio muted (M to unmute).', 'info');
            return 0;
          }
          const restored = lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 1.0;
          showNotice(`Audio unmuted (${Math.round(restored * 100)}%).`, 'info');
          return restored;
        });
        return;
      }

      if (e.key === ',' || (e.shiftKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        userModifiedVoicePrefsRef.current = true;
        setRate((r) => {
          const next = Math.max(MIN_SPEECH_RATE, Number((r - SPEECH_RATE_STEP).toFixed(2)));
          showNotice(`Narration speed: ${next.toFixed(2).replace(/0$/, '')}x`, 'info');
          return next;
        });
        return;
      }

      if (e.key === '.' || (e.shiftKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        userModifiedVoicePrefsRef.current = true;
        setRate((r) => {
          const next = Math.min(MAX_SPEECH_RATE, Number((r + SPEECH_RATE_STEP).toFixed(2)));
          showNotice(`Narration speed: ${next.toFixed(2).replace(/0$/, '')}x`, 'info');
          return next;
        });
        return;
      }

      if (lower === 'r' && !e.shiftKey) {
        e.preventDefault();
        userModifiedVoicePrefsRef.current = true;
        setRate(1.0);
        showNotice('Narration speed reset to 1.0x Normal.', 'info');
        return;
      }

      if (e.shiftKey && lower === 't') {
        e.preventDefault();
        setDarkMode((d) => {
          const next = !d;
          showNotice(next ? 'Dark theme enabled.' : 'Warm paper theme enabled.', 'info');
          return next;
        });
        return;
      }

      if (e.shiftKey && activeTab !== 'reader' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (!activeBook) return;
        e.preventDefault();
        if (e.key === 'ArrowLeft') {
          if (chapterIndex > 0) handleSelectChapter(chapterIndex - 1);
        } else if (chapterIndex < activeBook.chapters.length - 1) {
          handleSelectChapter(chapterIndex + 1);
        }
        return;
      }

      if (activeBook && activeTab === 'reader') {
        if (lower === 'd' && !e.shiftKey) {
          e.preventDefault();
          setIsDualPane((d) => {
            const next = !d;
            if (next && (readerSubTab === 'chapters' || readerSubTab === 'converter')) {
              setReaderSubTab('original');
            }
            showNotice(next ? 'Dual-pane view enabled.' : 'Dual-pane view closed.', 'info');
            return next;
          });
          return;
        }
        if (lower === 't' && !e.shiftKey) {
          e.preventDefault();
          const switchToOrig = readerSubTab === 'translated' || isDualPane;
          setIsDualPane(false);
          setReaderSubTab(switchToOrig ? 'original' : 'translated');
          return;
        }
        if (lower === 'b' && !e.shiftKey && activeChapter) {
          e.preventDefault();
          const pageDisplay = activeBook.rawPdfBlob ? pdfPage : chapterIndex + 1;
          const excerpt = activeSentences[sentenceIndex] || activeChapter.title;
          void handleBookmarkPageOrSentence(pageDisplay, sentenceIndex, excerpt);
          return;
        }
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [
    activeBook,
    activeChapter,
    activeSentences,
    activeTab,
    audioCheckpoint.bookId,
    chapterIndex,
    commandPaletteOpen,
    handleBookmarkPageOrSentence,
    handleResumeAudio,
    handleSelectChapter,
    isDualPane,
    isPlaying,
    pdfPage,
    readerSubTab,
    sentenceIndex,
    shortcutsOpen,
    showNotice,
  ]);

  const handleExportJson = useCallback(async () => {
    await actionLockRef.current.runLocked(
      'export-json',
      async () => {
        try {
          const json = await exportBackupJson();
          const blob = new Blob([json], { type: 'application/json' });
          triggerBlobDownload(blob, `bhashabook-backup-${new Date().toISOString().slice(0, 10)}.json`);
          showNotice('Exported progress, bookmarks, and vocabulary JSON.');
        } catch (err) {
          showNotice(err instanceof Error ? err.message : 'Export failed.');
        }
      },
      { cooldownMs: 300 }
    );
  }, [showNotice]);

  const handleImportJson = useCallback(
    async (file: File) => {
      await actionLockRef.current.runLocked('import-json', async () => {
        try {
          const text = await file.text();
          const stats = await importBackupJson(text);
          const [prog, bms, vocab] = await Promise.all([
            getAllProgress(),
            getAllBookmarks(),
            getAllVocabulary(),
          ]);
          setProgressMap(prog);
          setBookmarks(bms);
          setVocabulary(vocab);
          showNotice(
            `Restored ${stats.progressCount} progress records, ${stats.bookmarkCount} bookmarks, and ${stats.vocabularyCount} flashcards.`
          );
        } catch (err) {
          showNotice(err instanceof Error ? err.message : 'Failed to import JSON backup.');
        }
      });
    },
    [showNotice]
  );

  const resumeBook = useMemo(
    () =>
      activeBook ||
      books.find((b) => Boolean(progressMap[b.id])) ||
      books[0] ||
      null,
    [activeBook, books, progressMap]
  );

  const welcomeResumeSummary = useMemo(() => {
    if (!resumeBook) return null;
    const prog = progressMap[resumeBook.id];
    const chapCount = Math.max(1, resumeBook.chapters?.length || 1);
    const totalPages = Math.max(0, resumeBook.totalPages || 0);
    const chapIdx = prog ? Math.min(prog.chapterIndex, chapCount - 1) : 0;
    const curPage = prog?.pageNumber || 1;
    const progressPct =
      totalPages > 1
        ? Math.min(100, Math.max(2, Math.round((curPage / totalPages) * 100)))
        : Math.min(100, Math.max(2, Math.round(((chapIdx + 1) / chapCount) * 100)));
    const locationLabel =
      totalPages > 1
        ? `Page ${curPage} of ${totalPages} · ${targetLangName}`
        : `Chapter ${chapIdx + 1} of ${chapCount} · ${targetLangName}`;
    return {
      id: resumeBook.id,
      title: resumeBook.title,
      author: resumeBook.author,
      locationLabel,
      progressPct,
    };
  }, [resumeBook, progressMap, targetLangName]);

  const isResumeTranslating = Boolean(
    lastReadingSubTab === 'translated' ||
      isDualPane ||
      (resumeBook && progressMap[resumeBook.id]?.readerSubTab === 'translated')
  );

  const audioResumeBook = useMemo(
    () => books.find((b) => b.id === audioCheckpoint.bookId) || null,
    [books, audioCheckpoint.bookId]
  );

  const hasSeparateAudioResume = Boolean(
    audioResumeBook &&
      audioCheckpoint.updatedAt > 0 &&
      (audioResumeBook.id !== activeBookId ||
        audioCheckpoint.chapterIndex !== chapterIndex ||
        audioCheckpoint.pdfPage !== pdfPage ||
        Math.abs(audioCheckpoint.sentenceIndex - sentenceIndex) > 1 ||
        audioCheckpoint.isTranslated !== isTranslatedAudio)
  );

  const hasSeparateAudioResumeRef = useRef(false);
  hasSeparateAudioResumeRef.current = hasSeparateAudioResume;
  const handleResumeAudioRef = useRef<(() => void) | null>(null);
  handleResumeAudioRef.current = handleResumeAudio;

  const firebaseSyncStatus = useMemo(
    () =>
      deriveFirebaseSyncStatus({
        authUser,
        authReady,
        isOnline,
        isSyncing: isCloudSyncing,
        lastSyncError: cloudSyncError,
      }),
    [authUser, authReady, isOnline, isCloudSyncing, cloudSyncError]
  );

  const audioResumeLabel = audioResumeBook
    ? `${audioResumeBook.title} · Ch ${audioCheckpoint.chapterIndex + 1} #${
        audioCheckpoint.sentenceIndex + 1
      }`
    : undefined;

  return (
    <div
      id="app"
      className="flex flex-col h-[100dvh] w-full max-w-full overflow-hidden bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]"
    >
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onImportFiles={handleImportFiles}
        isImporting={
          Boolean(importProgress) &&
          !importingWorldId &&
          !downloadingWorldFileId &&
          !downloadingOriginalId
        }
        isProUser={proState.isProUser}
        onOpenProModal={() => {
          trackRevenueEvent({ type: 'upgrade_click', source: 'top_nav' });
          setProModalOpen(true);
        }}
        authUser={authUser}
        profileRevision={profileRevision}
        onOpenAuthModal={() => openAuthModal('signin')}
        canResume={Boolean(resumeBook)}
        resumeTitle={resumeBook?.title}
        resumeLangLabel={targetLangName}
        isResumeTranslating={isResumeTranslating}
        onResume={() => handleResumeBook(resumeBook?.id)}
      />

      <OfflineIndicator cachedSegmentsCount={cachedAudioClipsCount} />

      <input
        ref={welcomeUploadInputRef}
        type="file"
        accept=".pdf,.epub,.txt,application/pdf,application/epub+zip,text/plain"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            void handleImportFiles(files);
            e.target.value = '';
          }
        }}
      />

      <main className="flex-1 min-h-0 overflow-y-auto bb-main-scroll w-full">
        <div
          className={
            activeTab === 'welcome'
              ? 'max-w-[1160px] mx-auto w-full min-h-full pb-12'
              : 'max-w-[1040px] mx-auto w-full min-h-full pb-24 sm:pb-20'
          }
        >
          {activeTab === 'welcome' && (
            <ErrorBoundary key="welcome" scope="Welcome">
              <WelcomeView
                booksCount={books.length}
                isProUser={proState.isProUser}
                onNavigateTab={setActiveTab}
                onOpenQuranSection={(subTab) => {
                  setQuranInitialWorkspaceTab(subTab);
                  setActiveTab('quran');
                }}
                onTriggerUpload={() => welcomeUploadInputRef.current?.click()}
                onOpenProModal={() => {
                  trackRevenueEvent({ type: 'upgrade_click', source: 'welcome_page' });
                  setProModalOpen(true);
                }}
                onNotify={showNotice}
                resumeBook={welcomeResumeSummary}
                onResumeBook={(bookId) => handleResumeBook(bookId)}
                onQuickSearchWorld={(q) => {
                  setWorldInitialQuery(q);
                  setActiveTab('world');
                }}
                onQuickSearchStore={(q) => {
                  setStoreInitialQuery(q);
                  setActiveTab('store');
                }}
                onOpenCommandPalette={() => setCommandPaletteOpen(true)}
                onOpenConverter={() => {
                  setActiveTab('reader');
                  setReaderSubTab('converter');
                }}
                onOpenVoiceTranslator={() => {
                  unlockAudioPlayback();
                  cancelContinuationRef.current?.();
                  engineRef.current?.pause();
                  setVoiceTranslatorOpen(true);
                }}
                darkMode={darkMode}
                onToggleDarkMode={() => {
                  setDarkMode((d) => {
                    const next = !d;
                    showNotice(
                      next ? 'Dark theme enabled.' : 'Warm paper theme enabled.',
                      'info'
                    );
                    return next;
                  });
                }}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'world' && (
            <ErrorBoundary key="world" scope="World Books">
              <WorldBooksView
                onImportWorldBook={handleImportWorldBook}
                onOpenScanCopy={handleOpenScanCopy}
                onDownloadWorldBookFile={handleDownloadWorldBookFile}
                onOpenSaveFileMenu={(item, category) => setSaveModalTarget({ item, category })}
                onBookmarkWorldBook={handleBookmarkWorldBook}
                onImportFromUrl={handleImportFromUrl}
                onImportLocalFiles={handleImportFiles}
                savedBookUrls={savedBookUrls}
                targetLangLabel={targetLangName}
                importingBookId={importingWorldId}
                importingActionMode={importingActionMode}
                downloadingFileId={downloadingWorldFileId}
                downloadingOriginalId={downloadingOriginalId}
                scanLoadingBookId={
                  scanModalState?.loading || scanModalState?.previewLoading
                    ? scanModalState.book.id
                    : null
                }
                importProgress={
                  importingWorldId || downloadingWorldFileId || downloadingOriginalId
                    ? importProgress
                    : null
                }
                isActive={activeTab === 'world'}
                isProUser={proState.isProUser}
                onOpenProModal={() => setProModalOpen(true)}
                onOpenStoreWithBook={(q) => {
                  setStoreInitialQuery(q);
                  setActiveTab('store');
                }}
                initialQuery={worldInitialQuery}
                onConsumeInitialQuery={() => setWorldInitialQuery('')}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'reader' && (
            <ErrorBoundary key="reader" scope="Reader">
              <ReaderView
                book={activeBook}
                isActive={activeTab === 'reader'}
                isLoadingLibrary={isBootHydrating}
                chapterIndex={chapterIndex}
                targetLang={targetLang}
                translationMode={translationMode}
                keepTechTerms={keepTechTerms}
                simpleOutput={simpleOutput}
                darkMode={darkMode}
                isDualPane={isDualPane}
                subTab={readerSubTab}
                activeSentenceIndex={sentenceIndex}
                activeWordTokenIndex={activeWordTokenIndex}
                isPlaying={isPlaying}
                isTranslatedAudio={isTranslatedAudio}
                translatedCache={translatedCache}
                fullBookProgress={fullBookProgress}
                pdfPage={pdfPage}
                onChangePdfPage={setPdfPage}
                bookmarks={bookmarks}
                lastReadingSubTab={lastReadingSubTab}
                pendingAutoListenTranslated={pendingAutoListenTranslated}
                onConsumePendingAutoListenTranslated={() => setPendingAutoListenTranslated(false)}
                voicePersona={
                  activePersonas.find((p) => p.id === personaId) ||
                  activePersonas.find((p) => p.id === 'meera') ||
                  activePersonas[0]
                }
                studioCategory={studioCategory}
                studioTone={studioTone}
                autoTone={autoTone}
                voiceRate={rate}
                voicePitch={pitch}
                voiceVolume={volume}
                onChangeTargetLang={setTargetLang}
                onChangeMode={setTranslationMode}
                onToggleKeepTechTerms={() => setKeepTechTerms((k) => !k)}
                onToggleSimpleOutput={() => setSimpleOutput((s) => !s)}
                onToggleDualPane={() => {
                  setIsDualPane((d) => {
                    const next = !d;
                    if (
                      next &&
                      (readerSubTab === 'chapters' || readerSubTab === 'converter')
                    ) {
                      setReaderSubTab('original');
                    }
                    showNotice(next ? 'Dual-pane view enabled.' : 'Dual-pane view closed.', 'info');
                    return next;
                  });
                }}
                onToggleDarkMode={() => {
                  setDarkMode((d) => {
                    const next = !d;
                    showNotice(next ? 'Dark theme enabled.' : 'Warm paper theme enabled.', 'info');
                    return next;
                  });
                }}
                onChangeSubTab={(t) => {
                  setIsDualPane(false);
                  setReaderSubTab(t);
                }}
                onOpenDrawer={() => setDrawerOpen(true)}
                onSaveBookToDb={async () => {
                  if (activeBook) {
                    await saveBook(activeBook);
                    syncBookToCloudIfSignedIn(activeBook);
                    showNotice(`Saved “${activeBook.title}” offline.`);
                  }
                }}
                onBookmarkPageOrSentence={handleBookmarkPageOrSentence}
                onTranslateFullBook={handleTranslateFullBook}
                onCacheChapterTranslation={handleCacheChapterTranslation}
                onSelectChapter={handleSelectChapter}
                onClickOriginalSentence={(idx, customSents) => {
                  unlockAudioPlayback();
                  setIsTranslatedAudio(false);
                  if (customSents && customSents.length > 0) {
                    preserveOriginalPageQueueRef.current = true;
                    setCustomOriginalSentences(customSents);
                    const origLang =
                      !activeBook?.language || activeBook.language === 'auto'
                        ? 'en'
                        : activeBook.language;
                    engineRef.current?.setQueue(
                      customSents,
                      resolveSpeechLang(origLang),
                      idx
                    );
                    engineRef.current?.play(idx);
                  } else if (isTranslatedAudio || customOriginalSentences) {
                    preserveOriginalPageQueueRef.current = false;
                    setCustomOriginalSentences(null);
                    const origLang =
                      !activeBook?.language || activeBook.language === 'auto'
                        ? 'en'
                        : activeBook.language;
                    engineRef.current?.setQueue(
                      originalSentenceModel.flatSentences,
                      resolveSpeechLang(origLang),
                      idx
                    );
                    engineRef.current?.play(idx);
                  } else {
                    engineRef.current?.seekSentence(idx);
                    if (!isPlaying) engineRef.current?.play(idx);
                  }
                }}
                onListenChapter={handleListenChapter}
                onListenTranslated={(sents, idx) => handleListenTranslated(sents, idx)}
                onSyncTranslatedView={handleSyncTranslatedView}
                onSyncOriginalView={handleSyncOriginalView}
                onRegisterContinueHandler={(fn) => {
                  continuePlaybackHandlerRef.current = fn;
                }}
                onRegisterCancelContinuation={(fn) => {
                  cancelContinuationRef.current = fn;
                }}
                onWordLookup={handleWordLookup}
                onApplyOcrText={handleApplyOcrText}
                onSyncBookTotalPages={handleSyncBookTotalPages}
                onSaveConvertedAsBook={handleSaveConvertedAsBook}
                onGoToLibrary={() => setActiveTab('library')}
                onOpenStoreWithBook={(q) => {
                  setStoreInitialQuery(q);
                  setActiveTab('store');
                }}
                onNotify={showNotice}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'library' && (
            <ErrorBoundary key="library" scope="Library">
              <AuthGuard
                mode="guest-allowed"
                showGuestBanner
                guestMessage="Guest Mode active — your books work offline, and signing in saves reading progress, bookmarks, and voice preferences across devices."
              >
                <LibraryView
                  books={books}
                  activeBookId={activeBookId}
                  progressMap={progressMap}
                  targetLangLabel={targetLangName}
                  readerSubTab={readerSubTab}
                  isDualPane={isDualPane}
                  importProgress={!importingWorldId ? importProgress : null}
                  onOpenBook={handleOpenBook}
                  onResumeBook={(bookId) => handleResumeBook(bookId)}
                  onListenBook={handleListenBook}
                  onDeleteBook={handleDeleteBook}
                  onImportFiles={handleImportFiles}
                  onExportJson={handleExportJson}
                  onImportJson={handleImportJson}
                  onOpenWorldBooks={() => setActiveTab('world')}
                  onOpenConverter={() => {
                    setActiveTab('reader');
                    setReaderSubTab('converter');
                  }}
                  statsRevision={statsRevision}
                  onOpenReader={() => setActiveTab('reader')}
                  onStatsReset={() => setStatsRevision((rev) => rev + 1)}
                  isActive={activeTab === 'library'}
                  isLoading={isBootHydrating}
                  syncStatus={firebaseSyncStatus}
                  onRetrySync={
                    isUserVerifiedForCloudSync(authUser)
                      ? () => void runCloudHydrationAndSync(authUser, { notifyOnTimeout: true })
                      : undefined
                  }
                  onOpenAuthModal={() => openAuthModal('signin')}
                />
              </AuthGuard>
            </ErrorBoundary>
          )}

          {activeTab === 'export' && (
            <ErrorBoundary key="export" scope="PDF Export">
              <Suspense fallback={<LazyViewFallback label="Loading PDF Exporter…" />}>
                <ExportPdfView
                  book={activeBook}
                  activeChapterIndex={chapterIndex}
                  targetLang={targetLang}
                  translationMode={translationMode}
                  keepTechTerms={keepTechTerms}
                  simpleOutput={simpleOutput}
                  translatedCache={translatedCache}
                  onGoToLibrary={() => setActiveTab('library')}
                  onNotify={showNotice}
                />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'quran' && (
            <ErrorBoundary key="quran" scope="Al-Quran">
              <Suspense fallback={<LazyViewFallback label="Loading Al-Quran…" />}>
                <QuranView
                  targetLang={targetLang}
                  translationMode={translationMode}
                  onChangeMode={setTranslationMode}
                  keepTechTerms={keepTechTerms}
                  onListenTranslated={(sents, langCode, title) =>
                    handleListenTranslated(sents, 0, langCode, title)
                  }
                  onWordLookup={handleWordLookup}
                  isActive={activeTab === 'quran'}
                  initialWorkspaceTab={quranInitialWorkspaceTab}
                  onConsumeInitialWorkspaceTab={() => setQuranInitialWorkspaceTab(null)}
                />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'store' && (
            <ErrorBoundary key="store" scope="Book Store">
              <Suspense fallback={<LazyViewFallback label="Loading Book Store…" />}>
                <StorefrontView
                  isProUser={proState.isProUser}
                  authUser={authUser}
                  initialSearchQuery={storeInitialQuery}
                  onConsumeInitialQuery={() => setStoreInitialQuery('')}
                  onOpenWorldWithBook={(q) => {
                    setWorldInitialQuery(q);
                    setActiveTab('world');
                  }}
                  onOpenProModal={() => setProModalOpen(true)}
                  onNotify={showNotice}
                />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
      </main>

      {activeTab !== 'welcome' && (
        <ProAdBanner
          isProUser={proState.isProUser}
          dismissed={adBannerDismissed}
          onDismiss={() => {
            setAdBannerDismissed(true);
            setAdBannerDismissedState(true);
          }}
          onUpgradeClick={() => setProModalOpen(true)}
          onOpenStore={() => setActiveTab('store')}
        />
      )}

      {(activeTab !== 'welcome' || isPlaying) && (
      <ErrorBoundary
        scope="Natural Voice Player"
        compact
        autoResetDelayMs={1200}
        resetKeys={[activeBook?.id, chapterIndex, voiceMode, personaId]}
      >
        <AudiobookDock
          chapterTitle={customAudioTitle || activeChapter?.title || ''}
          sentences={activeSentences}
          sentenceIndex={sentenceIndex}
          isPlaying={isPlaying}
          isTranslatedAudio={isTranslatedAudio}
          activeSpeechLangCode={isTranslatedAudio ? targetLang : activeBook?.language || 'en'}
          rate={rate}
          pitch={pitch}
          volume={volume}
          personaId={personaId}
          personas={activePersonas}
          studioCategory={studioCategory}
          studioTone={studioTone}
          voiceMode={voiceMode}
          selectedVoiceURI={selectedVoiceURI}
          availableVoices={availableVoices}
          sleepOption={sleepOption}
          sleepMinutes={customState.sleepMinutes}
          sleepRemainingSeconds={sleepRemainingSeconds}
          downloadingAudioPct={downloadingAudioPct}
          dockModules={customState.dockModules}
          ambientSettings={ambientSettings}
          isOnline={isOnline}
          offlineCachePct={offlineCachePct}
          hasSeparateAudioResume={hasSeparateAudioResume}
          audioResumeLabel={audioResumeLabel}
          disabled={
            activeSentences.length === 0 &&
            !hasSeparateAudioResume &&
            !(activeBook && isTranslatedAudio)
          }
          onTogglePlay={() => {
            unlockAudioPlayback();
            ambientSoundEngine.unlock();
            if (isPlaying) {
              cancelContinuationRef.current?.();
              engineRef.current?.togglePlay();
              return;
            }
            if (
              hasSeparateAudioResume ||
              (activeSentences.length === 0 && audioCheckpoint.bookId)
            ) {
              handleResumeAudio();
              return;
            }
            engineRef.current?.togglePlay();
          }}
          onStop={() => {
            cancelContinuationRef.current?.();
            engineRef.current?.stop();
            showNotice('Audiobook playback stopped.', 'info');
          }}
          onPrevSentence={() => {
            unlockAudioPlayback();
            engineRef.current?.prevSentence();
          }}
          onNextSentence={() => {
            unlockAudioPlayback();
            engineRef.current?.nextSentence();
          }}
          onSeekSentence={(idx) => {
            unlockAudioPlayback();
            engineRef.current?.seekSentence(idx);
          }}
          onResumeAudio={handleResumeAudio}
          onCacheChapterOffline={() => {
            void handleCacheChapterOffline();
          }}
          onChangeRate={(nextRate) => {
            userModifiedVoicePrefsRef.current = true;
            setRate(nextRate);
          }}
          onChangeVolume={(nextVol) => {
            userModifiedVoicePrefsRef.current = true;
            setVolume(nextVol);
          }}
          onChangePersona={(nextId) => {
            userModifiedVoicePrefsRef.current = true;
            setPersonaId(nextId);
            const chosen = activePersonas.find((p) => p.id === nextId);
            if (chosen) {
              const binding = resolveVoiceProfileBinding(chosen);
              setVoiceMode('neural');
              setSelectedVoiceURI('');
              setVolume(binding.volume);
              setStudioCategory(binding.category);
              setStudioTone(binding.tone);
              engineRef.current?.setSettings({
                rate,
                pitch: 1.0,
                volume: binding.volume,
                voiceMode: 'neural',
                voiceURI: null,
                persona: chosen,
                studioCategory: binding.category,
                studioTone: binding.tone,
                autoTone,
                lockedVoiceId: binding.neuralVoiceName,
              });
              showNotice(`Voice switched to ${chosen.label}.`, 'info');
            }
          }}
          onChangeVoiceMode={() => {
            userModifiedVoicePrefsRef.current = true;
            setVoiceMode('neural');
            setSelectedVoiceURI('');
            showNotice('Natural Voice engine locked.', 'info');
          }}
          onChangeVoiceURI={() => {
            userModifiedVoicePrefsRef.current = true;
            setVoiceMode('neural');
            setSelectedVoiceURI('');
          }}
          onChangeSleepOption={handleChangeSleepOption}
          onChangeAmbientSettings={(next) => {
            ambientSoundEngine.unlock();
            setAmbientSettings(next);
          }}
          onDownloadAudio={handleDownloadAudio}
          onOpenVoiceTranslator={() => {
            unlockAudioPlayback();
            cancelContinuationRef.current?.();
            engineRef.current?.pause();
            setVoiceTranslatorOpen(true);
          }}
          onOpenVoiceStudio={() => setVoiceStudioOpen(true)}
          onOpenCustomize={() => setCustomizeOpen(true)}
          keepScreenAwake={keepScreenAwake}
          onToggleKeepScreenAwake={handleToggleKeepScreenAwake}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </ErrorBoundary>
      )}

      <ErrorBoundary
        scope="Reader Navigation Drawer"
        compact
        autoResetDelayMs={1200}
        resetKeys={[drawerOpen, activeBook?.id, chapterIndex]}
        onReset={() => setDrawerOpen(false)}
      >
        <DrawerPanel
          open={drawerOpen}
          book={activeBook}
          activeChapterIndex={chapterIndex}
          bookmarks={bookmarks}
          vocabulary={vocabulary}
          onClose={() => setDrawerOpen(false)}
          onSelectChapter={(idx) => {
            handleSelectChapter(idx);
            setActiveTab('reader');
            setReaderSubTab(lastReadingSubTab);
          }}
          onListenChapter={handleListenChapter}
          onJumpToBookmark={(bm) => {
            const safeSubTab = lastReadingSubTab === 'translated' ? 'translated' : 'original';
            setActiveBookId(bm.bookId);
            setIsTranslatedAudio(safeSubTab === 'translated' || isDualPane);
            setChapterIndex(bm.chapterIndex);
            setSentenceIndex(bm.sentenceIndex);
            setPdfPage(bm.pageNumber || 1);
            setActiveTab('reader');
            setReaderSubTab(safeSubTab);
          }}
          onDeleteBookmark={async (id) => {
            await deleteBookmark(id);
            setBookmarks((prev) => prev.filter((b) => b.id !== id));
            showNotice('Bookmark removed.', 'info');
          }}
          onToggleVocabMastered={async (id) => {
            const updated = await toggleVocabularyMastered(id);
            if (updated) {
              setVocabulary((prev) => prev.map((v) => (v.id === id ? updated : v)));
              showNotice(
                updated.mastered
                  ? `Marked “${updated.word}” as mastered.`
                  : `Marked “${updated.word}” for review.`,
                'info'
              );
            }
          }}
          onDeleteVocab={async (id) => {
            await deleteVocabulary(id);
            setVocabulary((prev) => prev.filter((v) => v.id !== id));
            showNotice('Flashcard deleted.', 'info');
          }}
        />
      </ErrorBoundary>

      <ErrorBoundary
        scope="Word Dictionary & Translation"
        compact
        autoResetDelayMs={1200}
        resetKeys={[wordLookup?.word, wordLookup?.targetLang]}
        onReset={() => setWordLookup(null)}
      >
        <WordPopover
          lookup={wordLookup}
          isSaved={Boolean(
            wordLookup && savedVocabKey === `${wordLookup.word}::${wordLookup.targetLang}`
          )}
          onClose={() => {
            lookupAbortRef.current?.abort();
            setWordLookup(null);
          }}
          onSaveToVocabulary={handleSaveToVocabulary}
        />
      </ErrorBoundary>

      {saveModalTarget && (
        <ErrorBoundary
          scope="Save Translated PDF"
          compact
          autoResetDelayMs={1200}
          resetKeys={[saveModalTarget?.item.id, targetLang]}
          onReset={() => {
            setDownloadingOriginalId(null);
            setImportProgress(null);
            setSaveModalTarget(null);
          }}
        >
          <Suspense fallback={null}>
            <SaveFileLanguageModal
              book={saveModalTarget?.item || null}
              defaultTargetLang={targetLang}
              defaultTranslationMode={translationMode}
              defaultKeepTechTerms={keepTechTerms}
              defaultSimpleOutput={simpleOutput}
              isProcessing={Boolean(downloadingOriginalId)}
              progress={downloadingOriginalId ? importProgress : null}
              onClose={() => {
                saveModalAbortRef.current?.abort();
                setDownloadingOriginalId(null);
                setImportProgress(null);
                setSaveModalTarget(null);
              }}
              onConfirm={handleConfirmSaveModal}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {scanModalState && (
        <ErrorBoundary
          scope="OCR & Scan Copy"
          compact
          autoResetDelayMs={1200}
          resetKeys={[scanModalState?.book.id, scanModalState?.loading]}
          onReset={() => setScanModalState(null)}
        >
          <Suspense fallback={null}>
            <ScanCopyQuickModal
              book={scanModalState?.book || null}
              preview={scanModalState?.preview || null}
              previewLoading={Boolean(scanModalState?.previewLoading)}
              payload={scanModalState?.payload || null}
              loading={Boolean(scanModalState?.loading)}
              progress={scanModalState?.progress || null}
              error={scanModalState?.error || null}
              downloadingFile={Boolean(downloadingWorldFileId)}
              isProUser={proState.isProUser}
              onOpenProModal={() => setProModalOpen(true)}
              onOpenStoreWithBook={(q) => {
                setStoreInitialQuery(q);
                setActiveTab('store');
              }}
              onClose={() => {
                scanCopyAbortRef.current?.abort();
                setScanModalState(null);
              }}
              onInitiateFullScan={handleStartFullScanFromModal}
              onDownloadPdf={handleDownloadWorldBookFile}
              onOpenSaveFileModal={(book) => {
                setSaveModalTarget({
                  item: book,
                  category: scanModalState?.category || 'All Books',
                });
              }}
              onOpenFullPrintReader={async (book) => {
                await handleImportWorldPrintBook(book, scanModalState?.category || 'All Books');
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {voiceTranslatorOpen && (
        <ErrorBoundary
          scope="Live Voice Translator"
          compact
          autoResetDelayMs={1200}
          resetKeys={[voiceTranslatorOpen, voiceMode, targetLang]}
          onReset={() => setVoiceTranslatorOpen(false)}
        >
          <Suspense fallback={null}>
            <VoiceTranslatorModal
              open={voiceTranslatorOpen}
              languages={activeLanguages}
              defaultTargetLang={targetLang}
              voiceMode={voiceMode}
              rate={rate}
              pitch={pitch}
              volume={volume}
              persona={
                activePersonas.find((p) => p.id === personaId) ||
                activePersonas.find((p) => p.id === 'meera') ||
                activePersonas[0]
              }
              studioCategory={studioCategory}
              studioTone={studioTone}
              autoTone={autoTone}
              translationMode={translationMode}
              keepTechTerms={keepTechTerms}
              simpleOutput={simpleOutput}
              onToggleSimpleOutput={() => setSimpleOutput((s) => !s)}
              onChangeTranslationMode={setTranslationMode}
              onClose={() => setVoiceTranslatorOpen(false)}
              onChangeVoiceMode={(m) => {
                setVoiceMode(m);
                setSelectedVoiceURI('');
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {voiceStudioOpen && (
        <ErrorBoundary
          scope="Natural Voice Studio"
          compact
          autoResetDelayMs={1200}
          resetKeys={[voiceStudioOpen, personaId, studioCategory, studioTone, voiceMode]}
          onReset={() => setVoiceStudioOpen(false)}
        >
          <Suspense fallback={null}>
            <NeuralVoiceStudioModal
              open={voiceStudioOpen}
              personas={activePersonas}
              selectedPersonaId={personaId}
              studioCategory={studioCategory}
              studioTone={studioTone}
              autoTone={autoTone}
              voiceMode={voiceMode}
              rate={rate}
              pitch={pitch}
              activeSpeechLangCode={isTranslatedAudio ? targetLang : activeBook?.language || 'en'}
              languages={activeLanguages}
              targetLang={targetLang}
              translationMode={translationMode}
              keepTechTerms={keepTechTerms}
              simpleOutput={simpleOutput}
              onClose={() => setVoiceStudioOpen(false)}
              onApplySelection={applyStudioVoiceSelection}
              onListenWithPersona={handleListenWithStudioPersona}
              onPauseMainPlayback={() => engineRef.current?.pause()}
              onOpenFullTextConverter={() => {
                setActiveTab('reader');
                setReaderSubTab('converter');
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {customizeOpen && (
        <ErrorBoundary
          scope="Customize Manager"
          compact
          autoResetDelayMs={1200}
          resetKeys={[customizeOpen]}
          onReset={() => setCustomizeOpen(false)}
        >
          <Suspense fallback={null}>
            <CustomizeManagerModal
              open={customizeOpen}
              state={customState}
              onClose={() => setCustomizeOpen(false)}
              pendingSyncCount={pendingSyncCount}
              isSyncing={isCloudSyncing}
              canCloudSync={isUserVerifiedForCloudSync(authUser)}
              onSyncNow={async () => {
                if (authUser) {
                  await runCloudHydrationAndSync(authUser);
                  showNotice('Cloud Library, Progress, Voice & Translations synced.', 'success');
                }
              }}
              onStorageBooksChanged={async () => {
                const refreshedBooks = await getAllBooks();
                setBooks(refreshedBooks);
                saveLibrarySnapshot(refreshedBooks);
                const cnt = await getOfflineAudioCacheCount();
                setCachedAudioClipsCount(cnt);
              }}
              onNotify={showNotice}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {proModalOpen && (
        <Suspense fallback={null}>
          <ProSubscriptionModal
            open={proModalOpen}
            proState={proState}
            onClose={() => setProModalOpen(false)}
            onActivatePlan={(plan, paymentRef, proofToken) => {
              const next = activateProPlan(plan, paymentRef);
              setProState(next);
              if (isUserVerifiedForCloudSync(authUser) && proofToken) {
                const payload = { proState: next, proofToken };
                const entityKey = `${authUser.uid}::pro::status`;
                if (!isOnline) {
                  enqueueSyncTask({ entityKey, kind: 'pro', userId: authUser.uid, payload });
                } else {
                  void syncVerifiedProSubscriptionToCloud(authUser, payload).catch(() => {
                    enqueueSyncTask({ entityKey, kind: 'pro', userId: authUser.uid, payload });
                  });
                }
              }
            }}
            onSwitchToFree={() => {
              const next = resetProPlanToFree();
              setProState(next);
              if (isUserVerifiedForCloudSync(authUser)) {
                const payload = { proState: next };
                const entityKey = `${authUser.uid}::pro::status`;
                if (!isOnline) {
                  enqueueSyncTask({ entityKey, kind: 'pro', userId: authUser.uid, payload });
                } else {
                  void syncVerifiedProSubscriptionToCloud(authUser, payload).catch(() => {
                    enqueueSyncTask({ entityKey, kind: 'pro', userId: authUser.uid, payload });
                  });
                }
              }
            }}
            onNotify={showNotice}
          />
        </Suspense>
      )}

      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            open={authModalOpen}
            user={authUser}
            profileRevision={profileRevision}
            proState={proState}
            isSyncing={isCloudSyncing}
            lastSyncedAt={lastCloudSyncAt}
            onClose={closeAuthModal}
            onSyncNow={async () => {
              if (authUser) {
                await runCloudHydrationAndSync(authUser);
                showNotice('Cloud Library, Progress, Voice & Translations synced.', 'success');
              }
            }}
            onNotify={showNotice}
          />
        </Suspense>
      )}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <GlobalCommandPalette
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            books={books}
            darkMode={darkMode}
            isProUser={proState.isProUser}
            isSignedIn={Boolean(authUser)}
            onSelectTab={setActiveTab}
            onOpenQuranSection={(subTab) => {
              setQuranInitialWorkspaceTab(subTab);
              setActiveTab('quran');
            }}
            onOpenConverter={() => {
              setActiveTab('reader');
              setReaderSubTab('converter');
            }}
            onOpenBook={(bookId) => handleOpenBook(bookId, 'reader')}
            onSearchWorldBooks={(q) => {
              setWorldInitialQuery(q);
              setActiveTab('world');
            }}
            onSearchStoreBooks={(q) => {
              setStoreInitialQuery(q);
              setActiveTab('store');
            }}
            onTriggerUpload={() => welcomeUploadInputRef.current?.click()}
            onOpenVoiceTranslator={() => {
              unlockAudioPlayback();
              cancelContinuationRef.current?.();
              engineRef.current?.pause();
              setVoiceTranslatorOpen(true);
            }}
            onOpenVoiceStudio={() => setVoiceStudioOpen(true)}
            onToggleDarkMode={() => {
              setDarkMode((d) => {
                const next = !d;
                showNotice(next ? 'Dark theme enabled.' : 'Warm paper theme enabled.', 'info');
                return next;
              });
            }}
            onOpenAuthModal={() => openAuthModal('signin')}
            onOpenProModal={() => setProModalOpen(true)}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            keepScreenAwake={keepScreenAwake}
            onToggleKeepScreenAwake={handleToggleKeepScreenAwake}
          />
        </Suspense>
      )}

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModal
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
          />
        </Suspense>
      )}

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
