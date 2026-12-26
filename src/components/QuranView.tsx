import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Flame,
  Headphones,
  Highlighter,
  Library,
  ListPlus,
  Loader2,
  Mic,
  MicOff,
  Moon,
  Play,
  RefreshCw,
  ScrollText,
  Search,
  SlidersHorizontal,
  StickyNote,
  Sun,
  Volume2,
  X,
} from 'lucide-react';
import {
  ALL_114_SURAHS,
  ALL_30_JUZ,
  ALL_7_MANZILS,
  clampMushafPage,
  getJuzForMushafPage,
  getOpenBookPagePair,
  OFFLINE_STARTER_SURAHS,
  TOTAL_MUSHAF_PAGES,
  type MushafPageLine,
  type QuranAyahRecord,
} from '../data/quranMetadata';
import { findWorldLanguage } from '../data/languages';
import { speakPhraseOnce, unlockAudioPlayback } from '../services/audiobookEngine';
import {
  getOfflineStorageSummary,
  loadQuranStudentState,
  recordAyahReadProgress,
  saveQuranStudentState,
  type HighlightColor,
  type QuranAudioEngineMode,
  type QuranBookmarkItem,
  type QuranStudentPreferences,
  type QuranStudentState,
  type QuranTranslationEditionChoice,
} from '../services/quranOfflineStore';
import {
  downloadAll30ParasSequential,
  fetchJuzVerses,
  fetchMushafPageBundle,
  fetchSunniEditionForScope,
  fetchSurahFull,
  fetchVerseTafsirAndWords,
  parseQuranSearchQuery,
  prefetchAdjacentMushafPages,
  searchQuranOnline,
  type QuranSearchHit,
  type QuranVerseTafsirData,
} from '../services/quranPlatform';
import { loadSessionPrefs, saveSessionPrefs } from '../services/sessionStateStore';
import { translateParagraphsAligned } from '../services/translator';
import { useAsyncActionLock } from '../utils/actionLock';
import type { TranslationMode } from '../types';
import { ArabicBooksView } from './quran/ArabicBooksView';
import { HadithLibraryView } from './quran/HadithLibraryView';
import { QuranAudioBar } from './quran/QuranAudioBar';
import { QuranMushafBookView } from './quran/QuranMushafBookView';
import { QuranStudyHubView } from './quran/QuranStudyHubView';

export type QuranWorkspaceTab = 'reader' | 'tafsir' | 'hadith' | 'books' | 'study_hub';
type BrowseByMode = 'surah' | 'juz' | 'manzil' | 'ruku' | 'page';

interface QuranViewProps {
  targetLang: string;
  translationMode: TranslationMode;
  onChangeMode?: (mode: TranslationMode) => void;
  keepTechTerms: boolean;
  onListenTranslated: (sentences: string[], langCode: string, title: string) => void;
  onWordLookup: (word: string, contextSentence: string, x: number, y: number, srcLang: string) => void;
  isActive?: boolean;
  initialWorkspaceTab?: QuranWorkspaceTab | null;
  onConsumeInitialWorkspaceTab?: () => void;
}

const HIGHLIGHT_STYLES: Record<HighlightColor, string> = {
  amber: 'bg-[#FEF3C7]/75 dark:bg-[#451A03]/45 border-[#D97706]/50',
  emerald: 'bg-[#DCFCE7]/70 dark:bg-[#052E16]/45 border-[#16A34A]/45',
  sky: 'bg-[#E0F2FE]/75 dark:bg-[#0C4A6E]/45 border-[#0284C7]/45',
};

export const QuranView: React.FC<QuranViewProps> = ({
  targetLang,
  translationMode,
  onChangeMode,
  keepTechTerms,
  onListenTranslated,
  onWordLookup,
  isActive = true,
  initialWorkspaceTab = null,
  onConsumeInitialWorkspaceTab,
}) => {
  const [workspaceTab, setWorkspaceTab] = useState<QuranWorkspaceTab>(
    initialWorkspaceTab || 'reader'
  );
  const [browseBy, setBrowseBy] = useState<BrowseByMode>('page');
  const [selectedSurah, setSelectedSurah] = useState<number>(() => loadSessionPrefs().quranSelectedSurah);
  const [selectedJuz, setSelectedJuz] = useState<number>(1);
  const [selectedManzil, setSelectedManzil] = useState<number>(1);
  const [selectedPage, setSelectedPage] = useState<number>(
    () => clampMushafPage(loadSessionPrefs().quranSelectedPage || 1)
  );
  const [selectedRukuFilter, setSelectedRukuFilter] = useState<number>(0); // 0 = all rukus in current view
  const [lines15ByPage, setLines15ByPage] = useState<Record<number, MushafPageLine[]>>({});
  const [companionPageAyahs, setCompanionPageAyahs] = useState<QuranAyahRecord[]>([]);
  const [pendingSheetEdge, setPendingSheetEdge] = useState<'first' | 'last' | null>(null);

  const [ayahs, setAyahs] = useState<QuranAyahRecord[]>(
    () => OFFLINE_STARTER_SURAHS[loadSessionPrefs().quranSelectedSurah] || OFFLINE_STARTER_SURAHS[1]
  );
  const [customTranslatedAyahs, setCustomTranslatedAyahs] = useState<string[]>([]);
  const [loadingSurah, setLoadingSurah] = useState(false);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [transProgress, setTransProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Student personal state & preferences
  const [studentState, setStudentState] = useState<QuranStudentState>(() => loadQuranStudentState());
  const [offlineRefreshNonce, setOfflineRefreshNonce] = useState(0);
  const [savedJuzSet, setSavedJuzSet] = useState<Set<number>>(new Set());
  const [downloadingAllParas, setDownloadingAllParas] = useState(false);
  const [downloadAllProgress, setDownloadAllProgress] = useState<{
    completed: number;
    total: number;
    currentJuz: number;
  } | null>(null);

  // Audio control state (kept coherent across verses & tabs)
  const [activeAyahIndex, setActiveAyahIndex] = useState(0);
  const [audioMode, setAudioMode] = useState<QuranAudioEngineMode>('qari');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [playCommandNonce, setPlayCommandNonce] = useState(0);

  // Search & Voice Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchingQuran, setSearchingQuran] = useState(false);
  const [searchHits, setSearchHits] = useState<QuranSearchHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);

  // Reader settings & Tafsir / Note drawer states
  const [showDisplaySettings, setShowDisplaySettings] = useState(false);
  const [readerSepiaCalm, setReaderSepiaCalm] = useState(false);
  const [expandedTafsirKey, setExpandedTafsirKey] = useState<string | null>(null);
  const [tafsirByKey, setTafsirByKey] = useState<Record<string, QuranVerseTafsirData>>({});
  const [loadingTafsirKey, setLoadingTafsirKey] = useState<string | null>(null);
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [pendingScrollAyah, setPendingScrollAyah] = useState<number | null>(null);

  const abortTransRef = useRef<AbortController | null>(null);
  const surahListAbortRef = useRef<AbortController | null>(null);
  const surahDetailAbortRef = useRef<AbortController | null>(null);
  const tafsirAbortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<{ stop?: () => void } | null>(null);
  const { runLocked, isPending } = useAsyncActionLock();

  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);
  const prefs = studentState.prefs;
  const currentSurahMeta = useMemo(
    () => ALL_114_SURAHS.find((s) => s.number === selectedSurah) || ALL_114_SURAHS[0],
    [selectedSurah]
  );

  // Consume external sub-workspace deep-links (e.g. from WelcomePage -> Hadith / Arabic Books)
  useEffect(() => {
    if (!initialWorkspaceTab) return;
    setWorkspaceTab(initialWorkspaceTab);
    onConsumeInitialWorkspaceTab?.();
  }, [initialWorkspaceTab, onConsumeInitialWorkspaceTab]);

  // Persist selected Surah & Mushaf Page into existing session prefs cleanly
  useEffect(() => {
    saveSessionPrefs({ quranSelectedSurah: selectedSurah, quranSelectedPage: selectedPage });
  }, [selectedSurah, selectedPage]);

  // Persist Student State cleanly whenever updated
  useEffect(() => {
    saveQuranStudentState(studentState);
  }, [studentState]);

  // Refresh saved 30-Para set from IndexedDB offline store
  useEffect(() => {
    let active = true;
    void getOfflineStorageSummary().then((summary) => {
      if (!active) return;
      setSavedJuzSet(new Set(summary.juzList.map((j) => j.juzNumber)));
    });
    return () => {
      active = false;
    };
  }, [offlineRefreshNonce, selectedJuz]);

  const handleDownloadAll30Paras = useCallback(async () => {
    if (downloadingAllParas) return;
    setDownloadingAllParas(true);
    setDownloadAllProgress({ completed: 0, total: 30, currentJuz: 1 });
    try {
      await downloadAll30ParasSequential({
        onProgress: (completed, total, currentJuz) => {
          setDownloadAllProgress({ completed, total, currentJuz });
        },
      });
      setOfflineRefreshNonce((n) => n + 1);
    } finally {
      setDownloadingAllParas(false);
    }
  }, [downloadingAllParas]);

  const updatePrefs = useCallback((patch: Partial<QuranStudentPreferences>) => {
    setStudentState((prev) => ({
      ...prev,
      prefs: { ...prev.prefs, ...patch },
    }));
  }, []);

  // Abort network calls when switching away from Quran tab
  useEffect(() => {
    if (isActive) return;
    surahListAbortRef.current?.abort();
    surahDetailAbortRef.current?.abort();
    abortTransRef.current?.abort();
    tafsirAbortRef.current?.abort();
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore
    }
    setVoiceListening(false);
  }, [isActive]);

  // Load Quran text based on browse mode (Full Page 1..604, Juz 1..30, or Surah 1..114)
  useEffect(() => {
    if (!isActive) return;
    surahDetailAbortRef.current?.abort();
    const controller = new AbortController();
    surahDetailAbortRef.current = controller;
    setLoadingSurah(true);
    setError(null);

    if (browseBy === 'page') {
      fetchMushafPageBundle(selectedPage, { signal: controller.signal })
        .then((bundle) => {
          if (controller.signal.aborted) return;
          setAyahs(bundle.ayahs);
          setLines15ByPage((prev) => ({
            ...prev,
            [bundle.pageNumber]: bundle.lines15,
          }));
          setFromOfflineCache(bundle.fromOffline);
          setSelectedRukuFilter(0);
          setActiveAyahIndex(0);
          prefetchAdjacentMushafPages(bundle.pageNumber);
        })
        .catch((err) => {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
          setError(`Unable to load Mushaf Page ${selectedPage}. Check internet connection or download Paras for offline use.`);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingSurah(false);
        });
    } else if (browseBy === 'juz') {
      fetchJuzVerses(selectedJuz, controller.signal)
        .then((list) => {
          if (controller.signal.aborted) return;
          setAyahs(list);
          setFromOfflineCache(false);
          setSelectedRukuFilter(0);
          setActiveAyahIndex(0);
          setOfflineRefreshNonce((n) => n + 1);
        })
        .catch((err) => {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
          setError('Unable to load this Para (Juz). Check internet connection or browse a cached Para.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingSurah(false);
        });
    } else {
      fetchSurahFull(selectedSurah, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted) return;
          setAyahs(res.ayahs);
          setFromOfflineCache(res.fromOffline);
          setSelectedRukuFilter(0);
          if (pendingScrollAyah !== null) {
            const foundIdx = res.ayahs.findIndex((a) => a.numberInSurah === pendingScrollAyah);
            setActiveAyahIndex(foundIdx >= 0 ? foundIdx : 0);
          } else {
            setActiveAyahIndex(0);
          }
        })
        .catch((err) => {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
          setError('Unable to reach Quran archive for this Surah. Check internet connection.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingSurah(false);
        });
    }

    return () => controller.abort();
  }, [browseBy, selectedSurah, selectedJuz, selectedPage, retryNonce, isActive, pendingScrollAyah]);

  // Ensure active visible Mushaf page has authentic 15-line Sunni Indo-Pak word matrix even in Para/Surah views
  const handleActiveMushafPageChange = useCallback(
    (pageNum: number) => {
      if (!isActive || prefs.arabicScript !== 'indopak' || lines15ByPage[pageNum]) return;
      void fetchMushafPageBundle(pageNum)
        .then((bundle) => {
          if (bundle.lines15.length > 0) {
            setLines15ByPage((prev) =>
              prev[bundle.pageNumber] ? prev : { ...prev, [bundle.pageNumber]: bundle.lines15 }
            );
          }
          prefetchAdjacentMushafPages(pageNum);
        })
        .catch(() => {});
    },
    [isActive, prefs.arabicScript, lines15ByPage]
  );

  // Load companion facing page automatically when Open 2-Page Book Spread is enabled
  useEffect(() => {
    if (!isActive || browseBy !== 'page' || (prefs.bookSpreadMode || 'single') !== 'double') {
      setCompanionPageAyahs([]);
      return;
    }
    const pair = getOpenBookPagePair(selectedPage);
    const companionNum = pair.rightPage === selectedPage ? pair.leftPage : pair.rightPage;
    if (!companionNum || companionNum === selectedPage) {
      setCompanionPageAyahs([]);
      return;
    }
    const ctrl = new AbortController();
    fetchMushafPageBundle(companionNum, { signal: ctrl.signal })
      .then((bundle) => {
        if (ctrl.signal.aborted) return;
        setCompanionPageAyahs(bundle.ayahs);
        setLines15ByPage((prev) => ({
          ...prev,
          [bundle.pageNumber]: bundle.lines15,
        }));
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setCompanionPageAyahs([]);
      });
    return () => ctrl.abort();
  }, [isActive, browseBy, selectedPage, prefs.bookSpreadMode]);

  // Smoothly scroll to jumped Ayah once loaded
  useEffect(() => {
    if (loadingSurah || pendingScrollAyah === null || ayahs.length === 0) return;
    const target = ayahs.find((a) => a.numberInSurah === pendingScrollAyah);
    if (target) {
      const el = document.getElementById(`quran-ayah-${target.surahNumber}-${target.numberInSurah}`);
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      setPendingScrollAyah(null);
    }
  }, [loadingSurah, ayahs, pendingScrollAyah]);

  // Determine effective language code for TTS & display
  const effectiveLangCode = useMemo(() => {
    if (prefs.translationEdition === 'ur_kanzuliman' || prefs.translationEdition === 'ur_qadri' || prefs.translationEdition === 'ur') {
      return 'ur';
    }
    if (prefs.translationEdition === 'en_ahmedraza' || prefs.translationEdition === 'en') {
      return 'en';
    }
    if (prefs.translationEdition === 'hi') return 'hi';
    return targetLang;
  }, [prefs.translationEdition, targetLang]);

  // Load verified Sunni editions (Kanzul Iman / Irfan-ul-Quran / Sahih Intl / Jalandhry) OR machine-translate custom languages
  useEffect(() => {
    abortTransRef.current?.abort();
    if (!isActive || !prefs.showTranslation || ayahs.length === 0) {
      setTranslating(false);
      return;
    }

    const edChoice = prefs.translationEdition;

    if (edChoice === 'ur_kanzuliman') {
      if (ayahs.every((a) => Boolean(a.urduKanzulIman))) {
        setCustomTranslatedAyahs(ayahs.map((a) => a.urduKanzulIman || ''));
        setTranslating(false);
        return;
      }
      const ctrl = new AbortController();
      abortTransRef.current = ctrl;
      setTranslating(true);
      const scopeType = browseBy === 'page' ? 'page' : browseBy === 'juz' ? 'juz' : 'surah';
      const scopeId = browseBy === 'page' ? selectedPage : browseBy === 'juz' ? selectedJuz : selectedSurah;
      fetchSunniEditionForScope(scopeType, scopeId, 'ur.kanzuliman', ctrl.signal)
        .then((map) => {
          if (ctrl.signal.aborted) return;
          setCustomTranslatedAyahs(ayahs.map((a) => map[`${a.surahNumber}:${a.numberInSurah}`] || a.urdu || ''));
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setTranslating(false);
        });
      return () => ctrl.abort();
    }

    if (edChoice === 'en_ahmedraza') {
      if (ayahs.every((a) => Boolean(a.englishAhmedRaza))) {
        setCustomTranslatedAyahs(ayahs.map((a) => a.englishAhmedRaza || ''));
        setTranslating(false);
        return;
      }
      const ctrl = new AbortController();
      abortTransRef.current = ctrl;
      setTranslating(true);
      const scopeType = browseBy === 'page' ? 'page' : browseBy === 'juz' ? 'juz' : 'surah';
      const scopeId = browseBy === 'page' ? selectedPage : browseBy === 'juz' ? selectedJuz : selectedSurah;
      fetchSunniEditionForScope(scopeType, scopeId, 'en.ahmedraza', ctrl.signal)
        .then((map) => {
          if (ctrl.signal.aborted) return;
          setCustomTranslatedAyahs(ayahs.map((a) => map[`${a.surahNumber}:${a.numberInSurah}`] || a.english || ''));
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setTranslating(false);
        });
      return () => ctrl.abort();
    }

    if (edChoice === 'ur_qadri') {
      if (ayahs.every((a) => Boolean(a.urduQadri))) {
        setCustomTranslatedAyahs(ayahs.map((a) => a.urduQadri || ''));
        setTranslating(false);
        return;
      }
      const ctrl = new AbortController();
      abortTransRef.current = ctrl;
      setTranslating(true);
      const scopeType = browseBy === 'page' ? 'page' : browseBy === 'juz' ? 'juz' : 'surah';
      const scopeId = browseBy === 'page' ? selectedPage : browseBy === 'juz' ? selectedJuz : selectedSurah;
      fetchSunniEditionForScope(scopeType, scopeId, 'ur.qadri', ctrl.signal)
        .then((map) => {
          if (ctrl.signal.aborted) return;
          setCustomTranslatedAyahs(ayahs.map((a) => map[`${a.surahNumber}:${a.numberInSurah}`] || a.urdu || ''));
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setTranslating(false);
        });
      return () => ctrl.abort();
    }

    if (effectiveLangCode === 'ar') {
      setCustomTranslatedAyahs(ayahs.map((a) => a.arabic));
      setTranslating(false);
      return;
    }

    if (effectiveLangCode === 'en' && translationMode === 'free' && ayahs.every((a) => Boolean(a.english))) {
      setCustomTranslatedAyahs(ayahs.map((a) => a.english));
      setTranslating(false);
      return;
    }

    if (effectiveLangCode === 'hi' && translationMode === 'free' && ayahs.every((a) => Boolean(a.hindi))) {
      setCustomTranslatedAyahs(ayahs.map((a) => a.hindi || ''));
      setTranslating(false);
      return;
    }

    if (effectiveLangCode === 'ur' && translationMode === 'free' && ayahs.every((a) => Boolean(a.urdu))) {
      setCustomTranslatedAyahs(ayahs.map((a) => a.urdu || ''));
      setTranslating(false);
      return;
    }

    const ctrl = new AbortController();
    abortTransRef.current = ctrl;
    setTranslating(true);
    setTransProgress(0);
    setCustomTranslatedAyahs([]);

    // Direct Arabic -> selected language without English pivoting
    const sourceList = ayahs.map((a) => a.arabic);
    translateParagraphsAligned(
      sourceList,
      'ar',
      effectiveLangCode,
      (partial, pct) => {
        if (!ctrl.signal.aborted) {
          setCustomTranslatedAyahs(partial);
          setTransProgress(pct);
        }
      },
      ctrl.signal,
      { mode: translationMode, keepTechTerms }
    )
      .then((final) => {
        if (!ctrl.signal.aborted) {
          setCustomTranslatedAyahs(final);
          setTranslating(false);
          setTransProgress(100);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setTranslating(false);
      });

    return () => ctrl.abort();
  }, [ayahs, browseBy, selectedPage, selectedJuz, selectedSurah, prefs.translationEdition, effectiveLangCode, translationMode, keepTechTerms, prefs.showTranslation, isActive]);

  // Unique Rukus present in the loaded verse block
  const availableRukus = useMemo(() => {
    const set = new Set<number>();
    for (const a of ayahs) {
      if (a.ruku) set.add(a.ruku);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [ayahs]);

  const visibleAyahs = useMemo(() => {
    if (selectedRukuFilter <= 0) return ayahs;
    return ayahs.filter((a) => a.ruku === selectedRukuFilter);
  }, [ayahs, selectedRukuFilter]);

  const parsedSearch = useMemo(() => parseQuranSearchQuery(searchQuery), [searchQuery]);

  // Run keyword Quran search across cached + online API when submitted
  const handleExecuteSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = searchQuery.trim();
    if (!clean) return;
    setSearchOpen(true);
    setSearchingQuran(true);
    try {
      const ed =
        prefs.translationEdition === 'ur_kanzuliman'
          ? 'ur.kanzuliman'
          : prefs.translationEdition === 'en_ahmedraza'
          ? 'en.ahmedraza'
          : prefs.translationEdition === 'ur_qadri'
          ? 'ur.qadri'
          : effectiveLangCode === 'hi'
          ? 'hi.hindi'
          : effectiveLangCode === 'ur'
          ? 'ur.jalandhry'
          : 'en.sahih';
      const hits = await searchQuranOnline(clean, ed);
      setSearchHits(hits);
    } finally {
      setSearchingQuran(false);
    }
  };

  // Voice Search using Web Speech API (supports Arabic or English voice queries)
  const handleToggleVoiceSearch = () => {
    if (voiceListening) {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
      setVoiceListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setError('Voice search requires browser Speech Recognition support (Chrome / Edge / Android).');
      return;
    }

    const recog = new SpeechCtor();
    recognitionRef.current = recog;
    recog.lang = targetLang === 'ar' ? 'ar-SA' : targetLang === 'hi' ? 'hi-IN' : 'en-US';
    recog.interimResults = false;
    recog.maxAlternatives = 1;
    setVoiceListening(true);

    recog.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim() || '';
      if (transcript) {
        setSearchQuery(transcript);
        setSearchOpen(true);
        void (async () => {
          setSearchingQuran(true);
          const hits = await searchQuranOnline(transcript);
          setSearchHits(hits);
          setSearchingQuran(false);
        })();
      }
    };
    recog.onerror = () => setVoiceListening(false);
    recog.onend = () => setVoiceListening(false);
    recog.start();
  };

  // Load Word-by-Word + Tafsir for any Ayah
  const handleInspectTafsir = useCallback(
    async (ayah: QuranAyahRecord, switchToTafsirTab = false) => {
      const key = `${ayah.surahNumber}:${ayah.numberInSurah}`;
      setExpandedTafsirKey((prev) => (!switchToTafsirTab && prev === key ? null : key));
      if (switchToTafsirTab) {
        setWorkspaceTab('tafsir');
      }
      if (tafsirByKey[key]) return;

      tafsirAbortRef.current?.abort();
      const ctrl = new AbortController();
      tafsirAbortRef.current = ctrl;
      setLoadingTafsirKey(key);
      try {
        const data = await fetchVerseTafsirAndWords(
          ayah.surahNumber,
          ayah.numberInSurah,
          ayah.muyassarArabic || '',
          ayah.transliteration || '',
          ctrl.signal
        );
        if (!ctrl.signal.aborted) {
          setTafsirByKey((prev) => ({ ...prev, [key]: data }));
        }
      } catch {
        // fallback cleanly
      } finally {
        if (!ctrl.signal.aborted) setLoadingTafsirKey(null);
      }
    },
    [tafsirByKey]
  );

  // Student Bookmark, Highlight, Note, Playlist, History helpers
  const toggleBookmark = useCallback((item: QuranBookmarkItem) => {
    setStudentState((prev) => {
      const exists = prev.bookmarks.some((b) => b.id === item.id);
      return {
        ...prev,
        bookmarks: exists
          ? prev.bookmarks.filter((b) => b.id !== item.id)
          : [item, ...prev.bookmarks.slice(0, 199)],
      };
    });
  }, []);

  const cycleHighlight = useCallback((surahNumber: number, ayahNumber: number) => {
    const key = `${surahNumber}:${ayahNumber}`;
    setStudentState((prev) => {
      const current = prev.highlights[key]?.color;
      const order: Array<HighlightColor | undefined> = ['amber', 'emerald', 'sky', undefined];
      const nextColor = order[(order.indexOf(current) + 1) % order.length];
      const nextHighlights = { ...prev.highlights };
      if (!nextColor) delete nextHighlights[key];
      else nextHighlights[key] = { key, color: nextColor, updatedAt: Date.now() };
      return { ...prev, highlights: nextHighlights };
    });
  }, []);

  const saveVerseNote = useCallback((surahNumber: number, ayahNumber: number, noteText: string) => {
    const key = `${surahNumber}:${ayahNumber}`;
    const clean = noteText.trim();
    setStudentState((prev) => {
      const nextNotes = { ...prev.notes };
      if (!clean) delete nextNotes[key];
      else nextNotes[key] = { key, surahNumber, ayahNumber, note: clean, updatedAt: Date.now() };
      return { ...prev, notes: nextNotes };
    });
    setEditingNoteKey(null);
    setNoteDraft('');
  }, []);

  const recordListeningHistory = useCallback(
    (ayah: QuranAyahRecord, mode: QuranAudioEngineMode) => {
      setStudentState((prev) => {
        const progressed = recordAyahReadProgress(prev, ayah.surahNumber, ayah.numberInSurah);
        const sMeta = ALL_114_SURAHS.find((s) => s.number === ayah.surahNumber);
        const title = `${sMeta?.englishName || `Surah ${ayah.surahNumber}`} · Ayah ${ayah.numberInSurah}`;
        const subtitle = mode === 'qari' ? 'Qari Tilawat' : 'Arabic Reader Voice';
        const entry = {
          id: `${ayah.surahNumber}:${ayah.numberInSurah}:${mode}:${Date.now()}`,
          title,
          subtitle,
          surahNumber: ayah.surahNumber,
          ayahNumber: ayah.numberInSurah,
          reciterId: prev.prefs.reciterId,
          mode,
          listenedAt: Date.now(),
        };
        return {
          ...progressed,
          listeningHistory: [entry, ...progressed.listeningHistory.slice(0, 29)],
          resume: {
            surahNumber: ayah.surahNumber,
            ayahNumber: ayah.numberInSurah,
            juzNumber: ayah.juz,
            manzilNumber: ayah.manzil,
            reciterId: prev.prefs.reciterId,
            mode,
            surahEnglishName: sMeta?.englishName || `Surah ${ayah.surahNumber}`,
            updatedAt: Date.now(),
          },
        };
      });
    },
    []
  );

  const jumpToAyah = useCallback(
    (surahNum: number, ayahNum: number, autoPlayMode?: QuranAudioEngineMode) => {
      setWorkspaceTab('reader');
      setBrowseBy('surah');
      setSelectedSurah(surahNum);
      setPendingScrollAyah(ayahNum);
      setSearchOpen(false);
      if (autoPlayMode) {
        setAudioMode(autoPlayMode);
        setPlayCommandNonce((n) => n + 1);
      }
    },
    []
  );

  const addSurahToPlaylist = useCallback(() => {
    setStudentState((prev) => {
      const id = `pl:${selectedSurah}:${audioMode}`;
      if (prev.playlist.some((p) => p.id === id)) return prev;
      return {
        ...prev,
        playlist: [
          {
            id,
            surahNumber: selectedSurah,
            surahName: currentSurahMeta.englishName,
            ayahStart: 1,
            ayahEnd: currentSurahMeta.numberOfAyahs,
            reciterId: prev.prefs.reciterId,
            mode: audioMode,
            addedAt: Date.now(),
          },
          ...prev.playlist,
        ],
      };
    });
  }, [selectedSurah, audioMode, currentSurahMeta]);

  const activeAyah = ayahs[activeAyahIndex] || ayahs[0];
  const activeTafsirKey = activeAyah ? `${activeAyah.surahNumber}:${activeAyah.numberInSurah}` : '1:1';
  const activeTafsirData = tafsirByKey[activeTafsirKey];
  const effectiveLangMeta = useMemo(() => findWorldLanguage(effectiveLangCode), [effectiveLangCode]);

  const goalPct = Math.min(
    100,
    Math.round((studentState.goal.todayAyahsCount / Math.max(1, studentState.goal.dailyAyahTarget)) * 100)
  );

  return (
    <section
      className={`max-w-[1280px] mx-auto px-3 sm:px-6 py-3.5 sm:py-4 space-y-3.5 transition-colors ${
        readerSepiaCalm ? 'bg-[#F5EFE2] dark:bg-[#191613] rounded-2xl' : ''
      }`}
    >
      {/* Editorial Top Masthead: Title + Goal + Continue Listening */}
      <div className="pb-3 border-b border-[#E5DEC9] dark:border-[#2E2924] flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-[10px] uppercase tracking-[0.14em] text-[#57534E] dark:text-[#B8B0A4]">
            Al-Quran, Hadith & Classical Arabic Study Platform
          </p>
          <h1 className="font-serif text-xl sm:text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-tight">
            {browseBy === 'page' ? (
              <>
                Sunni Quran Mushaf · Page {selectedPage} / {TOTAL_MUSHAF_PAGES} ·{' '}
                <span className="font-['Noto_Naskh_Arabic','Source_Serif_4',serif]">
                  {getJuzForMushafPage(selectedPage).nameArabic}
                </span>
              </>
            ) : browseBy === 'juz' ? (
              <>
                Para / Juz {selectedJuz} ·{' '}
                <span className="font-['Noto_Naskh_Arabic','Source_Serif_4',serif]">
                  {ALL_30_JUZ[selectedJuz - 1]?.nameArabic || ''}
                </span>
              </>
            ) : (
              <>
                {currentSurahMeta.number}. {currentSurahMeta.englishName} ·{' '}
                <span className="font-['Noto_Naskh_Arabic','Source_Serif_4',serif]">
                  {currentSurahMeta.name}
                </span>
              </>
            )}
          </h1>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            {browseBy === 'page'
              ? `15-Line Sunni Mushaf Page ${selectedPage} · Para ${getJuzForMushafPage(selectedPage).number} (${getJuzForMushafPage(selectedPage).nameEnglish})`
              : browseBy === 'juz'
              ? `${ALL_30_JUZ[selectedJuz - 1]?.nameEnglish} · Surahs ${ALL_30_JUZ[selectedJuz - 1]?.startSurah}:${ALL_30_JUZ[selectedJuz - 1]?.startAyah} – ${ALL_30_JUZ[selectedJuz - 1]?.endSurah}:${ALL_30_JUZ[selectedJuz - 1]?.endAyah}`
              : `${currentSurahMeta.englishNameTranslation} · ${currentSurahMeta.numberOfAyahs} Ayahs · ${currentSurahMeta.revelationType}`}
            {activeAyah ? ` · Para ${activeAyah.juz} · Manzil ${activeAyah.manzil} · Ruku ${activeAyah.ruku}` : ''}
            {fromOfflineCache ? ' · Offline Ready' : ''}
          </p>
        </div>

        {/* Daily Goal & Continue Listening Bar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setWorkspaceTab('study_hub')}
            className="h-[38px] px-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Flame className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FDBA74]" />
            <span className="font-mono tabular-nums">
              {studentState.goal.todayAyahsCount}/{studentState.goal.dailyAyahTarget}
            </span>
            <span className="text-[#57534E] dark:text-[#B8B0A4]">({goalPct}%)</span>
          </button>

          {studentState.resume && (
            <button
              type="button"
              onClick={() =>
                jumpToAyah(
                  studentState.resume!.surahNumber,
                  studentState.resume!.ayahNumber,
                  studentState.resume!.mode
                )
              }
              className="h-[38px] px-3.5 rounded-lg bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3 h-3" />
              Continue {studentState.resume.surahEnglishName} {studentState.resume.ayahNumber}
            </button>
          )}
        </div>
      </div>

      {/* Primary Section Underline Tabs */}
      <nav
        aria-label="Quran Study Sections"
        className="flex items-center gap-5 overflow-x-auto border-b border-[#E5DEC9] dark:border-[#2E2924] no-scrollbar"
      >
        {(
          [
            { id: 'reader', label: 'Quran Reader & Audio', icon: BookOpen },
            { id: 'tafsir', label: 'Tafsir & Word Study', icon: ScrollText },
            { id: 'hadith', label: 'Hadith Library (6 Books)', icon: BookMarked },
            { id: 'books', label: 'Arabic & Islamic Books', icon: Library },
            { id: 'study_hub', label: 'Study Hub & Offline', icon: Highlighter },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = workspaceTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setWorkspaceTab(tab.id);
                if (tab.id === 'tafsir' && activeAyah) {
                  void handleInspectTafsir(activeAyah, true);
                }
              }}
              className={`h-[42px] px-1 border-b-2 text-xs sm:text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors -mb-[1px] ${
                active
                  ? 'border-[#9A3412] text-[#9A3412] dark:text-[#FDBA74] font-semibold'
                  : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Unified Persistent Dual Audio Bar (Always available on Reader & Tafsir tabs) */}
      {(workspaceTab === 'reader' || workspaceTab === 'tafsir') && (
        <QuranAudioBar
          surahNumber={selectedSurah}
          surahTitle={
            browseBy === 'page'
              ? `Page ${selectedPage} · ${activeAyah?.surahEnglishName || 'Quran'}`
              : browseBy === 'juz'
              ? `Para ${selectedJuz} · ${activeAyah?.surahEnglishName || 'Quran'}`
              : currentSurahMeta.englishName
          }
          ayahs={visibleAyahs}
          activeAyahIndex={Math.min(activeAyahIndex, Math.max(0, visibleAyahs.length - 1))}
          onChangeAyahIndex={(idx) => setActiveAyahIndex(idx)}
          audioMode={audioMode}
          onChangeAudioMode={setAudioMode}
          isPlaying={isPlaying}
          isPaused={isPaused}
          playCommandNonce={playCommandNonce}
          onPlaybackStatusChange={(playing, paused) => {
            setIsPlaying(playing);
            setIsPaused(paused);
          }}
          prefs={prefs}
          onUpdatePrefs={updatePrefs}
          onRecordHistory={recordListeningHistory}
          onOfflineSaved={() => setOfflineRefreshNonce((n) => n + 1)}
        />
      )}

      {/* ---------------- WORKSPACE 1: QURAN READER ---------------- */}
      {workspaceTab === 'reader' && (
        <div className="space-y-3">
          {/* Streamlined Unified Search, Browse, Book Mode & Translation Bar */}
          <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] px-3.5 py-2.5 space-y-2.5">
            <form onSubmit={handleExecuteSearch} className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (e.target.value.trim().length > 0) setSearchOpen(true);
                  }}
                  placeholder="Search Arabic/English/Hindi, Ayat (2:255), Ayatul Kursi, Para 30, or Surah name..."
                  aria-label="Smart Quran Search"
                  className="w-full h-[40px] pl-9 pr-8 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:border-[#9A3412]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear Quran Search"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchHits([]);
                      setSearchOpen(false);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleVoiceSearch}
                  aria-label={voiceListening ? 'Stop Voice Search' : 'Voice Search'}
                  className={`h-[40px] px-3.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    voiceListening
                      ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]'
                  }`}
                >
                  {voiceListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {voiceListening ? 'Listening...' : 'Voice'}
                </button>
                <button
                  type="submit"
                  disabled={!searchQuery.trim() || searchingQuran}
                  className="h-[40px] px-4 rounded-lg bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] disabled:opacity-50 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  {searchingQuran ? 'Searching...' : 'Find'}
                </button>
              </div>
            </form>

            {/* Quick Smart Search Dropdown / Matches */}
            {searchOpen && (parsedSearch.directRef || parsedSearch.matchingSurahs.length > 0 || searchHits.length > 0) && (
              <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] space-y-2.5">
                <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#57534E] dark:text-[#B8B0A4]">
                  <span>Smart Quran Matches</span>
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    className="text-[#9A3412] dark:text-[#FDBA74] cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                {parsedSearch.directRef && (
                  <button
                    type="button"
                    onClick={() => {
                      if (parsedSearch.juzMatch) {
                        setBrowseBy('juz');
                        setSelectedJuz(parsedSearch.juzMatch);
                        setSearchOpen(false);
                      } else {
                        jumpToAyah(parsedSearch.directRef!.surah, parsedSearch.directRef!.ayah);
                      }
                    }}
                    className="w-full text-left p-2.5 rounded-lg border border-[#9A3412]/40 bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] flex items-center justify-between cursor-pointer"
                  >
                    <span>Direct Jump: {parsedSearch.directRef.label}</span>
                    <span>Go →</span>
                  </button>
                )}

                {parsedSearch.matchingSurahs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {parsedSearch.matchingSurahs.map((s) => (
                      <button
                        key={s.number}
                        type="button"
                        onClick={() => jumpToAyah(s.number, 1)}
                        className="h-[32px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                      >
                        {s.number}. {s.englishName} ({s.englishNameTranslation})
                      </button>
                    ))}
                  </div>
                )}

                {searchHits.length > 0 && (
                  <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                    {searchHits.map((hit) => (
                      <button
                        key={`${hit.surahNumber}:${hit.ayahNumber}`}
                        type="button"
                        onClick={() => jumpToAyah(hit.surahNumber, hit.ayahNumber)}
                        className="w-full text-left p-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] cursor-pointer space-y-0.5"
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono text-[#9A3412] dark:text-[#FDBA74]">
                          <span>
                            {hit.surahEnglishName} ({hit.surahNumber}:{hit.ayahNumber})
                          </span>
                          <span className="text-[#57534E] dark:text-[#B8B0A4]">{hit.sourceLabel}</span>
                        </div>
                        <p className="text-xs text-[#1C1917] dark:text-[#F5F2EB] line-clamp-2">
                          {hit.matchedText}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Clean Navigation Strip: Browse Mode + Chapter Picker + Book/Study View + Translation Toggle */}
            <div className="pt-2.5 border-t border-[#E5DEC9] dark:border-[#2E2924] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] p-0.5 shrink-0">
                  {(
                    [
                      { id: 'page', label: 'Page 1–604 (Sunni Full)' },
                      { id: 'juz', label: '30 Paras (Full Book)' },
                      { id: 'surah', label: '114 Surahs' },
                      { id: 'manzil', label: '7 Manzils' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setBrowseBy(m.id)}
                      className={`h-[32px] px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        browseBy === m.id
                          ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                          : 'text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {browseBy === 'page' && (
                  <select
                    aria-label="Select Mushaf Page"
                    value={selectedPage}
                    onChange={(e) => setSelectedPage(clampMushafPage(Number(e.target.value)))}
                    className="h-[36px] max-w-[230px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {Array.from({ length: TOTAL_MUSHAF_PAGES }, (_, idx) => {
                      const pNum = idx + 1;
                      const jMeta = getJuzForMushafPage(pNum);
                      return (
                        <option key={pNum} value={pNum}>
                          Page {pNum} / {TOTAL_MUSHAF_PAGES} (Para {jMeta.number})
                        </option>
                      );
                    })}
                  </select>
                )}

                {browseBy === 'surah' && (
                  <select
                    aria-label="Select Surah"
                    value={selectedSurah}
                    onChange={(e) => {
                      setSelectedSurah(Number(e.target.value));
                      setPendingScrollAyah(null);
                    }}
                    className="h-[36px] max-w-[225px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {ALL_114_SURAHS.map((s) => (
                      <option key={s.number} value={s.number}>
                        {s.number}. {s.englishName} ({s.englishNameTranslation})
                      </option>
                    ))}
                  </select>
                )}

                {browseBy === 'juz' && (
                  <select
                    aria-label="Select Para or Juz"
                    value={selectedJuz}
                    onChange={(e) => setSelectedJuz(Number(e.target.value))}
                    className="h-[36px] max-w-[235px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {ALL_30_JUZ.map((j) => (
                      <option key={j.number} value={j.number}>
                        Para {j.number} · {j.nameEnglish} ({j.startSurah}:{j.startAyah})
                      </option>
                    ))}
                  </select>
                )}

                {browseBy === 'manzil' && (
                  <select
                    aria-label="Select Manzil"
                    value={selectedManzil}
                    onChange={(e) => {
                      const mNum = Number(e.target.value);
                      setSelectedManzil(mNum);
                      const manzil = ALL_7_MANZILS.find((m) => m.number === mNum);
                      if (manzil) {
                        setSelectedSurah(manzil.startSurah);
                      }
                    }}
                    className="h-[36px] max-w-[250px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {ALL_7_MANZILS.map((m) => (
                      <option key={m.number} value={m.number}>
                        {m.title} · {m.dayLabel}
                      </option>
                    ))}
                  </select>
                )}

                {visibleAyahs.length > 0 && (
                  <select
                    aria-label="Jump to Ayah"
                    value={activeAyah?.numberInSurah || 1}
                    onChange={(e) => {
                      const aNum = Number(e.target.value);
                      const idx = visibleAyahs.findIndex((a) => a.numberInSurah === aNum);
                      if (idx >= 0) {
                        setActiveAyahIndex(idx);
                        const item = visibleAyahs[idx];
                        document
                          .getElementById(`quran-ayah-${item.surahNumber}-${item.numberInSurah}`)
                          ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                      }
                    }}
                    className="h-[36px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    {visibleAyahs.map((a) => (
                      <option key={`${a.surahNumber}:${a.numberInSurah}`} value={a.numberInSurah}>
                        Ayah {a.surahNumber}:{a.numberInSurah}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Right Toolbar: Mushaf Book / Verse Study + Translation Toggle + Display Settings */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="inline-flex rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => updatePrefs({ bookViewMode: 'mushaf' })}
                    className={`h-[32px] px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      (prefs.bookViewMode || 'mushaf') === 'mushaf'
                        ? 'bg-[#9A3412] text-[#FBF9F5]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Mushaf Book
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ bookViewMode: 'cards' })}
                    className={`h-[32px] px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      prefs.bookViewMode === 'cards'
                        ? 'bg-[#9A3412] text-[#FBF9F5]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Verse Study
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => updatePrefs({ showTranslation: !prefs.showTranslation })}
                  className={`h-[36px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    prefs.showTranslation
                      ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  {prefs.showTranslation ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  Translation {prefs.showTranslation ? 'ON' : 'OFF'}
                </button>

                {prefs.showTranslation && (
                  <select
                    aria-label="Translation Language Choice"
                    value={prefs.translationEdition}
                    onChange={(e) =>
                      updatePrefs({
                        translationEdition: e.target.value as QuranTranslationEditionChoice,
                      })
                    }
                    className="h-[36px] max-w-[245px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    <option value="ur_kanzuliman">Urdu · Kanzul Iman (Ahmad Raza Khan)</option>
                    <option value="en_ahmedraza">English · Kanzul Iman (Ahmad Raza Khan)</option>
                    <option value="ur_qadri">Urdu · Irfan-ul-Quran (Tahir-ul-Qadri)</option>
                    <option value="hi">Hindi (Verified Quran)</option>
                    <option value="en">English (Sahih Intl.)</option>
                    <option value="ur">Urdu (Jalandhry)</option>
                    <option value="app">App Lang ({targetMeta.shortLabel})</option>
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => setShowDisplaySettings((v) => !v)}
                  className={`h-[36px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    showDisplaySettings
                      ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Display & Tools
                </button>
              </div>
            </div>

            {/* Expandable Secondary Controls: Typography, Ruku Filter, Translation Style, Playlist & Listen All */}
            {showDisplaySettings && (
              <div className="pt-3 border-t border-[#E5DEC9] dark:border-[#2E2924] flex flex-wrap items-center gap-3 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                <label className="flex items-center gap-2">
                  <span>Arabic Size</span>
                  <input
                    type="range"
                    min={20}
                    max={42}
                    step={2}
                    value={prefs.arabicFontSize}
                    onChange={(e) => updatePrefs({ arabicFontSize: Number(e.target.value) })}
                    className="w-24 accent-[#9A3412] cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB]">
                    {prefs.arabicFontSize}px
                  </span>
                </label>

                <label className="flex items-center gap-2">
                  <span>Line Spacing</span>
                  <input
                    type="range"
                    min={1.7}
                    max={2.6}
                    step={0.1}
                    value={prefs.lineSpacing}
                    onChange={(e) => updatePrefs({ lineSpacing: Number(e.target.value) })}
                    className="w-20 accent-[#9A3412] cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB]">
                    {prefs.lineSpacing.toFixed(1)}
                  </span>
                </label>

                {availableRukus.length > 1 && (
                  <select
                    aria-label="Filter by Ruku"
                    value={selectedRukuFilter}
                    onChange={(e) => setSelectedRukuFilter(Number(e.target.value))}
                    className="h-[32px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                  >
                    <option value={0}>All Rukus ({availableRukus.length})</option>
                    {availableRukus.map((r) => (
                      <option key={r} value={r}>
                        Ruku {r}
                      </option>
                    ))}
                  </select>
                )}

                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.showTransliteration}
                    onChange={(e) => updatePrefs({ showTransliteration: e.target.checked })}
                    className="accent-[#9A3412]"
                  />
                  <span>Pronunciation Guide</span>
                </label>

                <button
                  type="button"
                  onClick={() => setReaderSepiaCalm((v) => !v)}
                  className="h-[32px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 cursor-pointer"
                >
                  {readerSepiaCalm ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  {readerSepiaCalm ? 'Standard Contrast' : 'Calm Paper Tint'}
                </button>

                {onChangeMode && (
                  <div className="inline-flex rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5">
                    <button
                      type="button"
                      onClick={() => onChangeMode('free')}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                        translationMode !== 'literal'
                          ? 'bg-[#1C1917] text-[#FBF9F5]'
                          : 'text-[#57534E]'
                      }`}
                    >
                      Respectful Meaning
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMode('literal')}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                        translationMode === 'literal'
                          ? 'bg-[#1C1917] text-[#FBF9F5]'
                          : 'text-[#57534E]'
                      }`}
                    >
                      Literal Word-for-Word
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={addSurahToPlaylist}
                  title="Add current Surah to Listening Playlist"
                  className="h-[32px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  Queue Surah
                </button>

                <button
                  type="button"
                  disabled={customTranslatedAyahs.length === 0 || isPending('listen-target-batch')}
                  onClick={() =>
                    void runLocked(
                      'listen-target-batch',
                      () => {
                        unlockAudioPlayback();
                        onListenTranslated(
                          customTranslatedAyahs.filter(Boolean),
                          effectiveLangCode,
                          `${currentSurahMeta.englishName} (${effectiveLangMeta.shortLabel})`
                        );
                      },
                      { cooldownMs: 450 }
                    )
                  }
                  className="h-[32px] px-3 rounded-lg bg-[#9A3412] text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Listen All ({effectiveLangMeta.shortLabel})
                </button>
              </div>
            )}
          </div>

          {translating && (
            <div className="flex items-center gap-3 text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412]" />
              <div className="flex-1 h-1.5 bg-[#EBE6DF] dark:bg-[#2E2924] rounded-full overflow-hidden">
                <div className="h-full bg-[#9A3412]" style={{ width: `${transProgress}%` }} />
              </div>
              <span className="font-mono tabular-nums">{transProgress}%</span>
            </div>
          )}

          {loadingSurah ? (
            <div aria-label="Loading Quran Verses" className="space-y-4">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="p-5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3"
                >
                  <div className="h-4 w-24 rounded bb-skeleton" />
                  <div className="h-8 w-4/5 ml-auto rounded bb-skeleton" />
                  <div className="h-4 w-full rounded bb-skeleton" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg border border-[#9A3412]/40 bg-[#F3EFE6] dark:bg-[#2D1816] flex items-center justify-between gap-3">
              <span className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{error}</span>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="h-[34px] px-3 rounded border border-[#D6CEBE] bg-[#FBF9F5] text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          ) : (prefs.bookViewMode || 'mushaf') === 'mushaf' ? (
            <QuranMushafBookView
              browseBy={browseBy}
              selectedSurah={selectedSurah}
              selectedJuz={selectedJuz}
              selectedPage={selectedPage}
              ayahs={visibleAyahs}
              companionPageAyahs={companionPageAyahs}
              lines15ByPage={lines15ByPage}
              translatedAyahs={customTranslatedAyahs}
              showTranslation={prefs.showTranslation}
              translating={translating}
              translationEdition={prefs.translationEdition}
              mushafVisualStyle={prefs.mushafVisualStyle || 'scan_color'}
              arabicScript={prefs.arabicScript || 'indopak'}
              bookSpreadMode={prefs.bookSpreadMode || 'single'}
              translationLayout={prefs.translationLayout || 'below'}
              effectiveLangCode={effectiveLangCode}
              effectiveLangShortLabel={effectiveLangMeta.shortLabel}
              isRtlTranslation={Boolean(effectiveLangMeta.rtl)}
              arabicFontSize={prefs.arabicFontSize}
              lineSpacing={prefs.lineSpacing}
              showTransliteration={prefs.showTransliteration}
              activeAyahIndex={activeAyahIndex}
              highlights={studentState.highlights}
              notes={studentState.notes}
              bookmarkedIds={new Set(studentState.bookmarks.map((b) => b.id))}
              savedJuzSet={savedJuzSet}
              pendingSheetEdge={pendingSheetEdge}
              onConsumePendingSheetEdge={() => setPendingSheetEdge(null)}
              onChangeMushafVisualStyle={(mushafVisualStyle) => updatePrefs({ mushafVisualStyle })}
              onChangeArabicScript={(script) => updatePrefs({ arabicScript: script })}
              onChangeBookSpreadMode={(spread) => updatePrefs({ bookSpreadMode: spread })}
              onChangeTranslationLayout={(layout) => updatePrefs({ translationLayout: layout })}
              onActiveMushafPageChange={handleActiveMushafPageChange}
              onSelectAyah={(idx) => setActiveAyahIndex(idx)}
              onPlayQariAyah={(idx) => {
                setActiveAyahIndex(idx);
                setAudioMode('qari');
                setPlayCommandNonce((n) => n + 1);
              }}
              onPlayReaderVoiceAyah={(idx) => {
                setActiveAyahIndex(idx);
                setAudioMode('reader');
                setPlayCommandNonce((n) => n + 1);
              }}
              onInspectTafsir={(ayah) => void handleInspectTafsir(ayah, true)}
              onToggleBookmark={(ayah, resolvedTrans) => {
                const verseKey = `${ayah.surahNumber}:${ayah.numberInSurah}`;
                toggleBookmark({
                  id: `ayah:${verseKey}`,
                  kind: 'ayah',
                  title: `${ayah.surahEnglishName || `Surah ${ayah.surahNumber}`} ${verseKey}`,
                  subtitle: (resolvedTrans || ayah.arabic).slice(0, 110),
                  surahNumber: ayah.surahNumber,
                  ayahNumber: ayah.numberInSurah,
                  createdAt: Date.now(),
                });
              }}
              onCycleHighlight={cycleHighlight}
              onOpenNote={(ayah) => {
                const vk = `${ayah.surahNumber}:${ayah.numberInSurah}`;
                setEditingNoteKey(vk);
                setNoteDraft(studentState.notes[vk]?.note || '');
                updatePrefs({ bookViewMode: 'cards' });
              }}
              onSelectJuzStep={(jNum, edge) => {
                setBrowseBy('juz');
                setSelectedJuz(jNum);
                setPendingSheetEdge(edge || 'first');
              }}
              onSelectSurahStep={(sNum) => {
                setBrowseBy('surah');
                setSelectedSurah(sNum);
              }}
              onSelectPageStep={(pNum) => {
                setBrowseBy('page');
                setSelectedPage(clampMushafPage(pNum));
              }}
              onWordLookup={onWordLookup}
              onDownloadAll30Paras={() => void handleDownloadAll30Paras()}
              downloadingAllParas={downloadingAllParas}
              downloadAllProgress={downloadAllProgress}
            />
          ) : (
            <div className="space-y-3.5">
              {visibleAyahs.map((ayah, idx) => {
                const verseKey = `${ayah.surahNumber}:${ayah.numberInSurah}`;
                const isActiveVerse = idx === activeAyahIndex;
                const highlight = studentState.highlights[verseKey]?.color;
                const isBookmarked = studentState.bookmarks.some((b) => b.id === `ayah:${verseKey}`);
                const savedNote = studentState.notes[verseKey];
                const isEditingNote = editingNoteKey === verseKey;
                const isTafsirOpen = expandedTafsirKey === verseKey;
                const tafsirData = tafsirByKey[verseKey];

                const resolvedTrans =
                  customTranslatedAyahs[idx] ||
                  (prefs.translationEdition === 'ur_kanzuliman' && ayah.urduKanzulIman) ||
                  (prefs.translationEdition === 'en_ahmedraza' && ayah.englishAhmedRaza) ||
                  (prefs.translationEdition === 'ur_qadri' && ayah.urduQadri) ||
                  (effectiveLangCode === 'hi' && translationMode === 'free' ? ayah.hindi : '') ||
                  (effectiveLangCode === 'ur' && translationMode === 'free' ? ayah.urdu : '') ||
                  (effectiveLangCode === 'en' && translationMode === 'free' ? ayah.english : '') ||
                  ayah.english;

                return (
                  <article
                    key={`${ayah.number}-${verseKey}`}
                    id={`quran-ayah-${ayah.surahNumber}-${ayah.numberInSurah}`}
                    onClick={() => setActiveAyahIndex(idx)}
                    className={`p-4 sm:p-5 rounded-lg border transition-colors space-y-3 ${
                      highlight
                        ? HIGHLIGHT_STYLES[highlight]
                        : isActiveVerse
                        ? 'border-[#9A3412]/70 bg-[#FBF9F5] dark:bg-[#24201C]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A]'
                    }`}
                  >
                    {/* Top Verse Reference & Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                        <span className="font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                          {ayah.surahEnglishName ? `${ayah.surahEnglishName} ` : ''}
                          {verseKey}
                        </span>
                        <span>·</span>
                        <span>Para {ayah.juz}</span>
                        <span>·</span>
                        <span>Manzil {ayah.manzil}</span>
                        <span>·</span>
                        <span>Ruku {ayah.ruku}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Separate Qari Recitation Play button */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveAyahIndex(idx);
                            setAudioMode('qari');
                            setPlayCommandNonce((n) => n + 1);
                          }}
                          className="h-[30px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 hover:bg-[#9A3412]/20 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Headphones className="w-3 h-3" />
                          Recite (Qari)
                        </button>

                        {/* Separate Arabic Reader Voice TTS button */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveAyahIndex(idx);
                            setAudioMode('reader');
                            setPlayCommandNonce((n) => n + 1);
                          }}
                          className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Mic className="w-3 h-3" />
                          Voice (AR)
                        </button>

                        {prefs.showTranslation && resolvedTrans && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              unlockAudioPlayback();
                              void speakPhraseOnce(resolvedTrans, effectiveLangCode);
                            }}
                            className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            <Volume2 className="w-3 h-3" />
                            {effectiveLangMeta.shortLabel}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleInspectTafsir(ayah, false);
                          }}
                          className={`h-[30px] px-2.5 rounded border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                            isTafsirOpen
                              ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5]'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]'
                          }`}
                        >
                          <ScrollText className="w-3 h-3" />
                          Tafsir & Words
                        </button>

                        <button
                          type="button"
                          aria-label={`Highlight ${verseKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            cycleHighlight(ayah.surahNumber, ayah.numberInSurah);
                          }}
                          className={`h-[30px] px-2 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
                            highlight
                              ? 'border-[#9A3412] text-[#9A3412] dark:text-[#FDBA74]'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
                          }`}
                        >
                          <Highlighter className="w-3 h-3" />
                        </button>

                        <button
                          type="button"
                          aria-label={`Note ${verseKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isEditingNote) {
                              setEditingNoteKey(null);
                            } else {
                              setEditingNoteKey(verseKey);
                              setNoteDraft(savedNote?.note || '');
                            }
                          }}
                          className={`h-[30px] px-2 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
                            savedNote
                              ? 'border-[#9A3412] text-[#9A3412] dark:text-[#FDBA74]'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
                          }`}
                        >
                          <StickyNote className="w-3 h-3" />
                        </button>

                        <button
                          type="button"
                          aria-label={isBookmarked ? `Remove Bookmark ${verseKey}` : `Bookmark ${verseKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBookmark({
                              id: `ayah:${verseKey}`,
                              kind: 'ayah',
                              title: `${ayah.surahEnglishName || `Surah ${ayah.surahNumber}`} ${verseKey}`,
                              subtitle: (resolvedTrans || ayah.arabic).slice(0, 110),
                              surahNumber: ayah.surahNumber,
                              ayahNumber: ayah.numberInSurah,
                              createdAt: Date.now(),
                            });
                          }}
                          className={`h-[30px] px-2 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
                            isBookmarked
                              ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
                          }`}
                        >
                          <Bookmark className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Authentic Uthmani Arabic Verse (Always Visible Even When Translation OFF) */}
                    <p
                      dir="rtl"
                      style={{
                        fontSize: `${prefs.arabicFontSize}px`,
                        lineHeight: Math.max(2.0, prefs.lineSpacing),
                      }}
                      onMouseUp={(e) => {
                        const sel = window.getSelection()?.toString().trim() || '';
                        if (sel.length >= 2 && sel.length <= 60) {
                          onWordLookup(sel, ayah.arabic, e.clientX, e.clientY, 'ar');
                        }
                      }}
                      className="font-['Noto_Naskh_Arabic','Amiri','Source_Serif_4',Georgia,serif] text-[#1C1917] dark:text-[#F5F2EB] text-right select-text"
                    >
                      {(prefs.arabicScript || 'indopak') === 'indopak' && ayah.arabicIndoPak
                        ? ayah.arabicIndoPak
                        : ayah.arabic}
                    </p>

                    {/* Optional Pronunciation Guide */}
                    {prefs.showTransliteration && ayah.transliteration && (
                      <p className="text-xs italic text-[#57534E] dark:text-[#B8B0A4]">
                        {ayah.transliteration}
                      </p>
                    )}

                    {/* Translation Block (Instant ON/OFF Toggle) */}
                    {prefs.showTranslation && (
                      <p
                        dir={effectiveLangMeta.rtl || effectiveLangCode === 'ur' ? 'rtl' : 'ltr'}
                        onMouseUp={(e) => {
                          const sel = window.getSelection()?.toString().trim() || '';
                          if (sel.length >= 2 && sel.length <= 60) {
                            onWordLookup(
                              sel,
                              resolvedTrans || ayah.english || ayah.arabic,
                              e.clientX,
                              e.clientY,
                              resolvedTrans ? effectiveLangCode : 'en'
                            );
                          }
                        }}
                        className="font-serif text-[15px] leading-relaxed text-[#44403C] dark:text-[#D6CEBE] pt-2.5 border-t border-[#EBE6DF] dark:border-[#2E2924]"
                      >
                        {resolvedTrans || (translating ? 'Loading verified translation…' : '—')}
                      </p>
                    )}

                    {/* Existing Saved Verse Note Display */}
                    {savedNote && !isEditingNote && (
                      <div className="p-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB]">
                        <span className="font-medium text-[#9A3412] dark:text-[#FDBA74] mr-1.5">
                          Study Note:
                        </span>
                        {savedNote.note}
                      </div>
                    )}

                    {/* Inline Note Editor */}
                    {isEditingNote && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="p-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] space-y-2"
                      >
                        <textarea
                          rows={2}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="Write your reflection or study note for this Ayah..."
                          className="w-full p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#1C1917] dark:text-[#F5F2EB]"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingNoteKey(null)}
                            className="h-[30px] px-2.5 rounded border border-[#D6CEBE] text-xs text-[#57534E] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => saveVerseNote(ayah.surahNumber, ayah.numberInSurah, noteDraft)}
                            className="h-[30px] px-3 rounded bg-[#9A3412] text-[#FBF9F5] text-xs font-medium cursor-pointer"
                          >
                            Save Note
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Collapsible Tafsir & Word-by-Word Panel */}
                    {isTafsirOpen && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="p-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] space-y-3"
                      >
                        {loadingTafsirKey === verseKey && !tafsirData ? (
                          <div className="flex items-center gap-2 text-xs text-[#57534E]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412]" />
                            Loading verified Tafsir & Word-by-Word meanings...
                          </div>
                        ) : tafsirData ? (
                          <>
                            {tafsirData.wordByWord.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-[11px] uppercase tracking-wider font-medium text-[#57534E] dark:text-[#B8B0A4]">
                                  Word-by-Word Meaning & Pronunciation
                                </p>
                                <div className="flex flex-wrap gap-2" dir="rtl">
                                  {tafsirData.wordByWord.map((w) => (
                                    <div
                                      key={w.position}
                                      className="p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-center min-w-[78px]"
                                    >
                                      <p className="font-serif text-base text-[#1C1917] dark:text-[#F5F2EB]">
                                        {w.arabic}
                                      </p>
                                      <p className="text-[10px] italic text-[#9A3412] dark:text-[#FDBA74]" dir="ltr">
                                        {w.transliteration}
                                      </p>
                                      <p className="text-[11px] text-[#44403C] dark:text-[#D6CEBE]" dir="ltr">
                                        {w.translation}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {tafsirData.tafsirArabicJalalayn && (
                              <div className="space-y-1 pt-2 border-t border-[#D6CEBE] dark:border-[#3A342E]">
                                <p className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74]">
                                  تفسير الجلالين (Tafsir al-Jalalayn · Classical Sunni)
                                </p>
                                <p
                                  dir="rtl"
                                  className="font-['Noto_Naskh_Arabic','Source_Serif_4',Georgia,serif] text-sm leading-relaxed text-[#1C1917] dark:text-[#F5F2EB] text-right"
                                >
                                  {tafsirData.tafsirArabicJalalayn}
                                </p>
                              </div>
                            )}

                            {tafsirData.tafsirArabicMuyassar && (
                              <div className="space-y-1 pt-2 border-t border-[#D6CEBE] dark:border-[#3A342E]">
                                <p className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74]">
                                  التفسير الميسر (Al-Tafsir Al-Muyassar)
                                </p>
                                <p
                                  dir="rtl"
                                  className="font-serif text-sm leading-relaxed text-[#1C1917] dark:text-[#F5F2EB] text-right"
                                >
                                  {tafsirData.tafsirArabicMuyassar}
                                </p>
                              </div>
                            )}

                            {tafsirData.tafsirEnglishHtmlOrText && (
                              <div className="space-y-1 pt-2 border-t border-[#D6CEBE] dark:border-[#3A342E]">
                                <p className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74]">
                                  {tafsirData.tafsirEnglishSource} · Verified Reference ({verseKey})
                                </p>
                                <p className="text-xs leading-relaxed text-[#44403C] dark:text-[#D6CEBE] whitespace-pre-line">
                                  {tafsirData.tafsirEnglishHtmlOrText}
                                </p>
                              </div>
                            )}
                          </>
                        ) : (
                          <p className="text-xs text-[#57534E]">
                            Detailed Tafsir requires an active network connection.
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}

              {/* Bottom Prev / Next Page, Para or Surah Navigation */}
              {browseBy === 'page' ? (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={selectedPage <= 1}
                    onClick={() => setSelectedPage((p) => clampMushafPage(p - 1))}
                    className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Prev Page
                  </button>
                  <button
                    type="button"
                    disabled={selectedPage >= TOTAL_MUSHAF_PAGES}
                    onClick={() => setSelectedPage((p) => clampMushafPage(p + 1))}
                    className="h-[38px] px-3.5 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-xs font-medium text-[#FBF9F5] flex items-center gap-1 cursor-pointer"
                  >
                    Next Page ({Math.min(TOTAL_MUSHAF_PAGES, selectedPage + 1)}/{TOTAL_MUSHAF_PAGES})
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : browseBy === 'juz' ? (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={selectedJuz <= 1}
                    onClick={() => setSelectedJuz((j) => Math.max(1, j - 1))}
                    className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous Para
                  </button>
                  <button
                    type="button"
                    disabled={selectedJuz >= 30}
                    onClick={() => setSelectedJuz((j) => Math.min(30, j + 1))}
                    className="h-[38px] px-3.5 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-xs font-medium text-[#FBF9F5] flex items-center gap-1 cursor-pointer"
                  >
                    Next Para ({Math.min(30, selectedJuz + 1)}/30)
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={selectedSurah <= 1}
                    onClick={() => setSelectedSurah((s) => Math.max(1, s - 1))}
                    className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous Surah
                  </button>
                  <button
                    type="button"
                    disabled={selectedSurah >= 114}
                    onClick={() => setSelectedSurah((s) => Math.min(114, s + 1))}
                    className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
                  >
                    Next Surah
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ---------------- WORKSPACE 2: DEDICATED TAFSIR & WORD STUDY ---------------- */}
      {workspaceTab === 'tafsir' && (
        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#D6CEBE] dark:border-[#3A342E]">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                Tafsir & Word-by-Word Study · {activeTafsirKey}
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                Authentic commentary (Tafsir Ibn Kathir & Al-Tafsir Al-Muyassar) with word-by-word meanings.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={activeAyahIndex <= 0}
                onClick={() => {
                  const prevIdx = Math.max(0, activeAyahIndex - 1);
                  setActiveAyahIndex(prevIdx);
                  if (ayahs[prevIdx]) void handleInspectTafsir(ayahs[prevIdx], true);
                }}
                className="h-[34px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                ← Prev Ayah
              </button>
              <button
                type="button"
                disabled={activeAyahIndex >= ayahs.length - 1}
                onClick={() => {
                  const nextIdx = Math.min(ayahs.length - 1, activeAyahIndex + 1);
                  setActiveAyahIndex(nextIdx);
                  if (ayahs[nextIdx]) void handleInspectTafsir(ayahs[nextIdx], true);
                }}
                className="h-[34px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                Next Ayah →
              </button>
            </div>
          </div>

          {activeAyah && (
            <div className="space-y-4">
              <p
                dir="rtl"
                className="font-['Noto_Naskh_Arabic','Source_Serif_4',Georgia,serif] text-2xl sm:text-3xl leading-[2.25] text-[#1C1917] dark:text-[#F5F2EB] text-right"
              >
                {activeAyah.arabic}
              </p>
              <p className="font-serif text-[15px] text-[#44403C] dark:text-[#D6CEBE]">
                {activeAyah.english}
              </p>

              {loadingTafsirKey === activeTafsirKey && !activeTafsirData ? (
                <div className="py-6 flex items-center gap-2 text-xs text-[#57534E]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#9A3412]" />
                  Loading verified Tafsir & Word Analysis...
                </div>
              ) : activeTafsirData ? (
                <div className="space-y-4">
                  {activeTafsirData.wordByWord.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs uppercase tracking-wider font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                        Word-by-Word Breakdown
                      </h3>
                      <div className="flex flex-wrap gap-2.5" dir="rtl">
                        {activeTafsirData.wordByWord.map((w) => (
                          <div
                            key={w.position}
                            className="p-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-center min-w-[92px]"
                          >
                            <p className="font-serif text-lg text-[#1C1917] dark:text-[#F5F2EB]">
                              {w.arabic}
                            </p>
                            <p className="text-[11px] italic text-[#9A3412] dark:text-[#FDBA74]" dir="ltr">
                              {w.transliteration}
                            </p>
                            <p className="text-xs text-[#44403C] dark:text-[#D6CEBE]" dir="ltr">
                              {w.translation}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeTafsirData.tafsirArabicJalalayn && (
                    <div className="p-4 rounded-md border border-[#B45309]/40 bg-[#F3EFE6] dark:bg-[#161412] space-y-1.5">
                      <h3 className="text-xs font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                        تفسير الجلالين (Tafsir al-Jalalayn · Classical Sunni Commentary)
                      </h3>
                      <p dir="rtl" className="font-['Noto_Naskh_Arabic','Source_Serif_4',Georgia,serif] text-base leading-relaxed text-right">
                        {activeTafsirData.tafsirArabicJalalayn}
                      </p>
                    </div>
                  )}

                  {activeTafsirData.tafsirArabicMuyassar && (
                    <div className="p-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] space-y-1.5">
                      <h3 className="text-xs font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                        التفسير الميسر (Al-Tafsir Al-Muyassar)
                      </h3>
                      <p dir="rtl" className="font-serif text-base leading-relaxed text-right">
                        {activeTafsirData.tafsirArabicMuyassar}
                      </p>
                    </div>
                  )}

                  {activeTafsirData.tafsirEnglishHtmlOrText && (
                    <div className="p-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                          {activeTafsirData.tafsirEnglishSource} ({activeTafsirKey})
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            unlockAudioPlayback();
                            void speakPhraseOnce(activeTafsirData.tafsirEnglishHtmlOrText.slice(0, 1200), 'en');
                          }}
                          className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] flex items-center gap-1 cursor-pointer"
                        >
                          <Volume2 className="w-3 h-3" />
                          Listen Tafsir
                        </button>
                      </div>
                      <p className="text-sm leading-relaxed text-[#44403C] dark:text-[#D6CEBE] whitespace-pre-line">
                        {activeTafsirData.tafsirEnglishHtmlOrText}
                      </p>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}

      {/* ---------------- WORKSPACE 3: HADITH LIBRARY ---------------- */}
      {workspaceTab === 'hadith' && (
        <HadithLibraryView
          targetLang={targetLang}
          translationMode={translationMode}
          keepTechTerms={keepTechTerms}
          showTranslation={prefs.showTranslation}
          onToggleTranslation={() => updatePrefs({ showTranslation: !prefs.showTranslation })}
          bookmarks={studentState.bookmarks}
          onToggleBookmark={toggleBookmark}
          onListenTranslated={onListenTranslated}
          onOfflineChanged={() => setOfflineRefreshNonce((n) => n + 1)}
        />
      )}

      {/* ---------------- WORKSPACE 4: GLOBAL ARABIC & ISLAMIC BOOKS ---------------- */}
      {workspaceTab === 'books' && (
        <ArabicBooksView
          bookmarks={studentState.bookmarks}
          onToggleBookmark={toggleBookmark}
          onListenTranslated={onListenTranslated}
        />
      )}

      {/* ---------------- WORKSPACE 5: STUDENT STUDY HUB & OFFLINE DOWNLOADS ---------------- */}
      {workspaceTab === 'study_hub' && (
        <QuranStudyHubView
          studentState={studentState}
          offlineRefreshNonce={offlineRefreshNonce}
          onUpdateGoalTarget={(target) =>
            setStudentState((prev) => ({
              ...prev,
              goal: { ...prev.goal, dailyAyahTarget: target },
            }))
          }
          onRemoveBookmark={(id) =>
            setStudentState((prev) => ({
              ...prev,
              bookmarks: prev.bookmarks.filter((b) => b.id !== id),
            }))
          }
          onRemoveNote={(key) =>
            setStudentState((prev) => {
              const next = { ...prev.notes };
              delete next[key];
              return { ...prev, notes: next };
            })
          }
          onRemovePlaylistItem={(id) =>
            setStudentState((prev) => ({
              ...prev,
              playlist: prev.playlist.filter((p) => p.id !== id),
            }))
          }
          onJumpToAyah={jumpToAyah}
          onOfflineChanged={() => setOfflineRefreshNonce((n) => n + 1)}
        />
      )}
    </section>
  );
};
