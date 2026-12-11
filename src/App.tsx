import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudiobookDock } from './components/AudiobookDock';
import { CustomizeManagerModal } from './components/CustomizeManagerModal';
import { DrawerPanel } from './components/DrawerPanel';
import { ExportPdfView } from './components/ExportPdfView';
import { LibraryView } from './components/LibraryView';
import { NeuralVoiceStudioModal } from './components/NeuralVoiceStudioModal';
import { QuranView } from './components/QuranView';
import { buildChapterSentenceModel, ReaderView } from './components/ReaderView';
import {
  SaveFileLanguageModal,
  type SaveFileModalConfirmPayload,
} from './components/SaveFileLanguageModal';
import { ScanCopyQuickModal } from './components/ScanCopyQuickModal';
import { TopNav } from './components/TopNav';
import { VoiceTranslatorModal } from './components/VoiceTranslatorModal';
import { WordPopover } from './components/WordPopover';
import { WorldBooksView, type WorldBookActionMode } from './components/WorldBooksView';
import { findWorldLanguage } from './data/languages';
import {
  ambientSoundEngine,
  DEFAULT_AMBIENT_SETTINGS,
} from './services/ambientSoundEngine';
import { downloadChapterAudioMp3 } from './services/audioDownloader';
import {
  AudiobookEngine,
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
  getAllVocabulary,
  importBackupJson,
  saveBook,
  saveBookmark,
  saveProgress,
  saveVocabulary,
  seedInitialBooksIfEmpty,
  toggleVocabularyMastered,
} from './services/db';
import {
  detectTextLanguage,
  ensureBookHasOriginalPdf,
  parseUploadedFile,
} from './services/parsers';
import { isLegacySyntheticBookPdf } from './services/pdfExporter';
import {
  extractPdfSinglePageParagraphs,
  scheduleAdjacentPdfPrefetch,
} from './services/pdfPageCache';
import { detectPartialVolumeMarker } from './services/searchRelevance';
import { translateParagraphsAligned, translateTextCascaded } from './services/translator';
import {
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
  const [activeTab, setActiveTab] = useState<AppTab>('reader');
  const [readerSubTab, setReaderSubTab] = useState<ReaderSubTab>('original');
  const [targetLang, setTargetLang] = useState<string>('hi');
  const [translationMode, setTranslationMode] = useState<TranslationMode>('free');
  const [keepTechTerms, setKeepTechTerms] = useState<boolean>(false);
  const [simpleOutput, setSimpleOutput] = useState<boolean>(false);
  const [isDualPane, setIsDualPane] = useState<boolean>(false);
  const [darkMode, setDarkMode] = useState<boolean>(false);

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState<number>(0);
  const [sentenceIndex, setSentenceIndex] = useState<number>(0);
  const [activeWordTokenIndex, setActiveWordTokenIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isTranslatedAudio, setIsTranslatedAudio] = useState<boolean>(false);
  const [customAudioTitle, setCustomAudioTitle] = useState<string | null>(null);

  // Modular extensible customization state (add/remove personas, languages, sleep presets, dock modules)
  const {
    state: customState,
    activePersonas,
    activeLanguages,
  } = useAppCustomization();

  // Full Audio Dock controls
  const [rate, setRate] = useState<number>(0.9);
  const [pitch, setPitch] = useState<number>(
    () => activePersonas.find((p) => p.id === 'meera')?.defaultPitch ?? 1.02
  );
  const [volume, setVolume] = useState<number>(1.0);
  const [personaId, setPersonaId] = useState<string>(
    () => activePersonas.find((p) => p.id === 'meera')?.id || activePersonas[0]?.id || 'meera'
  );
  const [studioCategory, setStudioCategory] = useState<StudioVoiceCategory>('teacher');
  const [studioTone, setStudioTone] = useState<StudioTone>('teacher');
  const [autoTone, setAutoTone] = useState<boolean>(true);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('neural');
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');
  const [availableVoices, setAvailableVoices] = useState<BrowserVoiceInfo[]>([]);
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>('off');
  const [sleepRemainingSeconds, setSleepRemainingSeconds] = useState<number | null>(null);
  const [downloadingAudioPct, setDownloadingAudioPct] = useState<number | null>(null);
  const [voiceStudioOpen, setVoiceStudioOpen] = useState<boolean>(false);
  const [voiceTranslatorOpen, setVoiceTranslatorOpen] = useState<boolean>(false);
  const [customizeOpen, setCustomizeOpen] = useState<boolean>(false);
  const [ambientSettings, setAmbientSettings] = useState<AmbientSoundSettings>(() => {
    if (typeof window === 'undefined') return { ...DEFAULT_AMBIENT_SETTINGS };
    try {
      const raw = window.localStorage.getItem('bhashabook_ambient_v1');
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

  const [progressMap, setProgressMap] = useState<Record<string, ReadingProgress>>({});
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
  const [notice, setNotice] = useState<string | null>(null);

  const lookupAbortRef = useRef<AbortController | null>(null);
  const fullBookAbortRef = useRef<AbortController | null>(null);
  const saveModalAbortRef = useRef<AbortController | null>(null);
  const scanCopyAbortRef = useRef<AbortController | null>(null);

  const savedBookUrls = useMemo(
    () => new Set(books.map((b) => b.sourceUrl || b.id).filter(Boolean)),
    [books]
  );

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
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 4200);
  }, []);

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

  const continuePlaybackHandlerRef = useRef<(() => Promise<void> | void) | null>(null);
  const cancelContinuationRef = useRef<(() => void) | null>(null);

  const stateRef = useRef({
    activeBook,
    activeTab,
    chapterIndex,
    sentenceIndex,
    activeSentences,
    rate,
    isPlaying,
    isTranslatedAudio,
    sleepOption,
  });
  stateRef.current = {
    activeBook,
    activeTab,
    chapterIndex,
    sentenceIndex,
    activeSentences,
    rate,
    isPlaying,
    isTranslatedAudio,
    sleepOption,
  };

  const engineRef = useRef<AudiobookEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AudiobookEngine({
      onSentenceChange: (idx) => {
        setSentenceIndex(idx);
      },
      onWordChange: (tokIdx) => {
        setActiveWordTokenIndex(tokIdx);
      },
      onPlayStateChange: (playing) => {
        setIsPlaying(playing);
      },
      onChapterComplete: () => {
        const cur = stateRef.current;
        if (cur.sleepOption === 'chapter') {
          setSleepOption('off');
          setSleepRemainingSeconds(null);
          return;
        }
        if (cur.activeTab === 'reader' && continuePlaybackHandlerRef.current) {
          void continuePlaybackHandlerRef.current();
          return;
        }
        if (!cur.activeBook) return;
        const nextChap = cur.chapterIndex + 1;
        if (nextChap < cur.activeBook.chapters.length && !cur.isTranslatedAudio) {
          setChapterIndex(nextChap);
          setSentenceIndex(0);
          const nextSentences = buildChapterSentenceModel(
            cur.activeBook.chapters[nextChap].paragraphs,
            cur.activeBook.language
          ).flatSentences;
          engineRef.current?.setQueue(
            nextSentences,
            resolveSpeechLang(cur.activeBook.language),
            0
          );
          engineRef.current?.play(0);
        }
      },
    });
  }

  // Sleep timer countdown management
  const handleChangeSleepOption = useCallback((opt: SleepTimerOption) => {
    setSleepOption(opt);
    if (opt === 'off' || opt === 'chapter') {
      setSleepRemainingSeconds(null);
    } else {
      setSleepRemainingSeconds(Number(opt) * 60);
    }
  }, []);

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
    (async () => {
      try {
        await seedInitialBooksIfEmpty();
        const [loadedBooks, loadedProg, loadedBms, loadedVocab] = await Promise.all([
          getAllBooks(),
          getAllProgress(),
          getAllBookmarks(),
          getAllVocabulary(),
        ]);
        if (!mounted) return;
        setBooks(loadedBooks);
        setProgressMap(loadedProg);
        setBookmarks(loadedBms);
        setVocabulary(loadedVocab);
        if (loadedBooks.length > 0) {
          const first = loadedBooks[0];
          setActiveBookId(first.id);
          const saved = loadedProg[first.id];
          if (saved) {
            setChapterIndex(Math.min(saved.chapterIndex, Math.max(0, first.chapters.length - 1)));
            setSentenceIndex(saved.sentenceIndex);
          }
        }
      } catch (err) {
        if (mounted) {
          showNotice(err instanceof Error ? err.message : 'Failed to initialize offline storage.');
        }
      }
    })();
    return () => {
      mounted = false;
      fullBookAbortRef.current?.abort();
      engineRef.current?.destroy();
      ambientSoundEngine.dispose();
    };
  }, [showNotice]);

  useEffect(() => {
    try {
      window.localStorage.setItem('bhashabook_ambient_v1', JSON.stringify(ambientSettings));
    } catch {
      // ignore storage quota errors
    }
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
    const state = isPlaying
      ? 'playing'
      : activeSentences.length > 0
      ? 'paused'
      : 'none';
    syncMediaSessionPlaybackState(state);
  }, [isPlaying, activeSentences.length]);

  useEffect(() => {
    syncMediaSessionPosition(activeSentences, sentenceIndex, rate);
  }, [activeSentences, sentenceIndex, rate]);

  useEffect(() => {
    return registerMediaSessionHandlers({
      onPlay: () => {
        unlockAudioPlayback();
        ambientSoundEngine.unlock();
        if (stateRef.current.activeSentences.length > 0) {
          engineRef.current?.play();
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
        if (cur.activeBook && cur.chapterIndex > 0 && !cur.isTranslatedAudio) {
          const prevChap = cur.chapterIndex - 1;
          const prevSents = buildChapterSentenceModel(
            cur.activeBook.chapters[prevChap].paragraphs,
            cur.activeBook.language
          ).flatSentences;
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
        if (
          cur.activeBook &&
          cur.chapterIndex < cur.activeBook.chapters.length - 1 &&
          !cur.isTranslatedAudio
        ) {
          const nextChap = cur.chapterIndex + 1;
          const nextSents = buildChapterSentenceModel(
            cur.activeBook.chapters[nextChap].paragraphs,
            cur.activeBook.language
          ).flatSentences;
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
    if (isTranslatedAudio) return;
    setCustomAudioTitle(null);
    setCustomOriginalSentences(null);
    if (!activeBook || !activeChapter) {
      engineRef.current?.setQueue([], 'en-US', 0);
      return;
    }
    engineRef.current?.setQueue(
      originalSentenceModel.flatSentences,
      resolveSpeechLang(activeBook.language),
      sentenceIndex
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.id, chapterIndex, isTranslatedAudio, originalSentenceModel.flatSentences]);

  useEffect(() => {
    if (!activePersonas.some((p) => p.id === personaId) && activePersonas[0]) {
      setPersonaId(activePersonas[0].id);
    }
  }, [activePersonas, personaId]);

  useEffect(() => {
    const lang = isTranslatedAudio
      ? resolveSpeechLang(targetLang)
      : resolveSpeechLang(activeBook?.language || 'en');
    const persona =
      activePersonas.find((p) => p.id === personaId) ||
      activePersonas.find((p) => p.id === 'meera') ||
      activePersonas[0];
    engineRef.current?.setSettings({
      rate,
      pitch,
      volume,
      speechLang: lang,
      voiceMode,
      voiceURI: selectedVoiceURI || null,
      persona,
      studioCategory,
      studioTone,
      autoTone,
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
  ]);

  const applyStudioVoiceSelection = useCallback(
    (payload: {
      persona: VoicePersona;
      category: StudioVoiceCategory;
      tone: StudioTone;
      autoTone: boolean;
      paceOverride?: number;
    }) => {
      const binding = resolveVoiceProfileBinding(
        payload.persona,
        payload.category,
        payload.tone
      );
      const nextPitch = binding.pitch;
      const nextVol = binding.volume;
      const nextRate =
        typeof payload.paceOverride === 'number'
          ? payload.paceOverride
          : binding.category === 'teacher' && studioCategory !== 'teacher'
          ? 0.9
          : binding.category !== 'teacher' && studioCategory === 'teacher' && rate === 0.9
          ? 1.0
          : rate;

      setPersonaId(payload.persona.id);
      setStudioCategory(binding.category);
      setStudioTone(binding.tone);
      setAutoTone(payload.autoTone);
      setRate(nextRate);
      setPitch(nextPitch);
      setVolume(nextVol);

      engineRef.current?.setSettings({
        rate: nextRate,
        pitch: nextPitch,
        volume: nextVol,
        voiceMode,
        voiceURI: selectedVoiceURI || null,
        persona: payload.persona,
        studioCategory: binding.category,
        studioTone: binding.tone,
        autoTone: payload.autoTone,
      });
    },
    [rate, studioCategory, voiceMode, selectedVoiceURI]
  );

  const handleListenWithStudioPersona = useCallback(
    (payload: {
      persona: VoicePersona;
      category: StudioVoiceCategory;
      tone: StudioTone;
      autoTone: boolean;
      paceOverride?: number;
    }) => {
      unlockAudioPlayback();
      ambientSoundEngine.unlock();
      applyStudioVoiceSelection(payload);
      setVoiceStudioOpen(false);

      if (activeSentences.length > 0) {
        engineRef.current?.play(sentenceIndex);
        return;
      }

      if (activeBook) {
        const chap = activeBook.chapters[chapterIndex] || activeBook.chapters[0];
        if (chap) {
          const sents = buildChapterSentenceModel(chap.paragraphs, activeBook.language).flatSentences;
          if (sents.length > 0) {
            setIsTranslatedAudio(false);
            engineRef.current?.setQueue(sents, resolveSpeechLang(activeBook.language), 0);
            engineRef.current?.play(0);
          }
        }
      }
    },
    [applyStudioVoiceSelection, activeSentences.length, sentenceIndex, activeBook, chapterIndex]
  );

  useEffect(() => {
    if (!activeBook) return;
    const totalChaps = Math.max(1, activeBook.chapters.length);
    const totalSents = Math.max(1, originalSentenceModel.flatSentences.length);
    const pct = Math.min(
      100,
      Math.round(((chapterIndex + (sentenceIndex + 1) / totalSents) / totalChaps) * 100)
    );
    const prog: ReadingProgress = {
      bookId: activeBook.id,
      chapterIndex,
      sentenceIndex,
      percentage: pct,
      updatedAt: Date.now(),
    };
    setProgressMap((prev) => ({ ...prev, [activeBook.id]: prog }));
    saveProgress(prog).catch(() => {});
  }, [activeBook, chapterIndex, sentenceIndex, originalSentenceModel.flatSentences.length]);

  const handleOpenBook = useCallback(
    (bookId: string, mode: 'reader' | 'dual') => {
      const target = books.find((b) => b.id === bookId);
      if (!target) return;
      cancelContinuationRef.current?.();
      engineRef.current?.pause();
      setIsTranslatedAudio(false);
      setActiveBookId(bookId);
      const saved = progressMap[bookId];
      const nextChap = saved
        ? Math.min(saved.chapterIndex, Math.max(0, target.chapters.length - 1))
        : 0;
      setChapterIndex(nextChap);
      setSentenceIndex(saved?.sentenceIndex || 0);
      setIsDualPane(mode === 'dual');
      setReaderSubTab(mode === 'dual' ? 'translated' : 'original');
      setActiveTab('reader');
      if (target.rawPdfBlob) {
        const startPage = target.chapters[nextChap]?.startPage || 1;
        scheduleAdjacentPdfPrefetch({
          pdfBlob: target.rawPdfBlob,
          anchorPage: startPage,
          zoomPercent: 115,
          stepSize: 1,
          includeAnchor: true,
        });
      }
    },
    [books, progressMap]
  );

  const handleListenBook = useCallback(
    (bookId: string) => {
      unlockAudioPlayback();
      const target = books.find((b) => b.id === bookId);
      if (!target) return;
      cancelContinuationRef.current?.();
      const saved = progressMap[bookId];
      const chIdx = saved
        ? Math.min(saved.chapterIndex, Math.max(0, target.chapters.length - 1))
        : 0;
      const sIdx = saved?.sentenceIndex || 0;

      setIsTranslatedAudio(false);
      setActiveBookId(bookId);
      setChapterIndex(chIdx);
      setSentenceIndex(sIdx);
      setActiveTab('reader');
      setReaderSubTab('original');

      const sents = buildChapterSentenceModel(
        target.chapters[chIdx].paragraphs,
        target.language
      ).flatSentences;
      engineRef.current?.setQueue(sents, resolveSpeechLang(target.language), sIdx);
      engineRef.current?.play(sIdx);
    },
    [books, progressMap]
  );

  const handleSelectChapter = useCallback(
    (nextChapter: number, preserveAudio = false) => {
      if (!activeBook) return;
      const clamped = Math.max(0, Math.min(nextChapter, activeBook.chapters.length - 1));
      if (!preserveAudio) {
        cancelContinuationRef.current?.();
        engineRef.current?.pause();
        setIsTranslatedAudio(false);
      }
      setChapterIndex(clamped);
      setSentenceIndex(0);
    },
    [activeBook]
  );

  const handleListenChapter = useCallback(
    (targetChapterIdx: number) => {
      unlockAudioPlayback();
      if (!activeBook) return;
      cancelContinuationRef.current?.();
      const clamped = Math.max(0, Math.min(targetChapterIdx, activeBook.chapters.length - 1));
      setIsTranslatedAudio(false);
      setChapterIndex(clamped);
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
      setIsTranslatedAudio(true);
      setTranslatedQueueSentences(translatedSentences);
      setCustomAudioTitle(customTitle || null);
      setSentenceIndex(startIndex);
      engineRef.current?.setQueue(
        translatedSentences,
        resolveSpeechLang(customLang || targetLang),
        startIndex
      );
      engineRef.current?.play(startIndex);
    },
    [targetLang]
  );

  const handleSyncTranslatedView = useCallback(
    (translatedSentences: string[], isTranslatedTab: boolean) => {
      if (isPlaying || customAudioTitle) return;
      if (isTranslatedTab && translatedSentences.length > 0) {
        setIsTranslatedAudio(true);
        setTranslatedQueueSentences(translatedSentences);
        setSentenceIndex(0);
        engineRef.current?.setQueue(translatedSentences, resolveSpeechLang(targetLang), 0);
      } else if (!isTranslatedTab && isTranslatedAudio) {
        setIsTranslatedAudio(false);
      }
    },
    [isPlaying, customAudioTitle, targetLang, isTranslatedAudio]
  );

  const handleDownloadAudio = useCallback(async () => {
    if (activeSentences.length === 0) return;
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
          autoTone,
        }
      );
      showNotice(`Downloaded ${ext.toUpperCase()} audio for “${title}”.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Unable to export audio.');
    } finally {
      setDownloadingAudioPct(null);
    }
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
    autoTone,
    showNotice,
  ]);

  const handleImportFiles = useCallback(
    async (files: FileList) => {
      const fileArray = Array.from(files);
      for (const file of fileArray) {
        try {
          setImportProgress({ stage: `Starting ${file.name}…`, percent: 5 });
          const parsedBook = await parseUploadedFile(file, (stage, percent) => {
            setImportProgress({ stage, percent });
          });
          await saveBook(parsedBook);
          setBooks((prev) => [parsedBook, ...prev]);
          setActiveBookId(parsedBook.id);
          setChapterIndex(0);
          setSentenceIndex(0);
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
    },
    [showNotice]
  );

  const findValidCachedBookForWorldItem = useCallback(
    async (item: WorldBookResult, requireExactPdfSource = false): Promise<BookRecord | undefined> => {
      const candidateUrls = [
        item.formats.pdf,
        item.formats.epub,
        item.formats.txt,
        item.previewUrl,
        item.id,
      ].filter((u): u is string => Boolean(u));

      const candidates = books.filter((b) => {
        if (!b.rawPdfBlob || b.rawPdfBlob.size < 64 || !b.sourceUrl) return false;
        const urlMatch =
          candidateUrls.includes(b.sourceUrl) ||
          (item.iaIdentifier && b.sourceUrl.includes(item.iaIdentifier));
        if (!urlMatch) return false;
        if (requireExactPdfSource && item.formats.pdf && !b.directPrintNoOcr && b.sourceUrl !== item.formats.pdf) {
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
      setImportingWorldId(item.id);
      setImportProgress({ stage: `Resolving ${item.title} (no OCR)…`, percent: 8 });
      try {
        let parsedBook = await findValidCachedBookForWorldItem(item, false);
        if (!parsedBook) {
          parsedBook = await importWorldBookDirectPrint(item, category, (stage, percent) => {
            setImportProgress({ stage, percent });
          });
          await saveBook(parsedBook);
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
        setIsDualPane(false);
        setCustomOriginalSentences(null);
        setIsTranslatedAudio(false);
        setActiveTab('reader');
        setReaderSubTab('original');
        showNotice(`Opened “${parsedBook.title}” in Original PDF (No OCR).`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to open this original print record.');
      } finally {
        setImportingWorldId(null);
        setImportProgress(null);
      }
    },
    [findValidCachedBookForWorldItem, showNotice]
  );

  const handleImportWorldBook = useCallback(
    async (item: WorldBookResult, category: string, mode: WorldBookActionMode = 'read') => {
      setImportingWorldId(item.id);
      setImportingActionMode(mode);
      setImportProgress({ stage: `Opening ${item.title}…`, percent: 8 });
      try {
        let parsedBook = await findValidCachedBookForWorldItem(item, true);
        if (!parsedBook) {
          parsedBook = await importWorldBook(item, category, (stage, percent) => {
            setImportProgress({ stage, percent });
          });
          await saveBook(parsedBook);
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
        setIsDualPane(false);
        setCustomOriginalSentences(null);
        setIsTranslatedAudio(false);
        setActiveTab('reader');

        if (mode === 'translate') {
          setReaderSubTab('translated');
          showNotice(`Opened “${parsedBook.title}” — translating to ${targetLangName}.`);
        } else if (mode === 'listen') {
          setReaderSubTab('original');
          let listenParagraphs = parsedBook.chapters[0]?.paragraphs || [];
          if (parsedBook.directPrintNoOcr) {
            const page1Paras = parsedBook.pageParagraphs?.[0]?.length
              ? parsedBook.pageParagraphs[0]
              : parsedBook.rawPdfBlob
              ? await extractPdfSinglePageParagraphs(parsedBook.rawPdfBlob, 1)
              : [];
            if (page1Paras.length > 0) {
              listenParagraphs = page1Paras;
            } else {
              showNotice(
                `Opened Original PDF “${parsedBook.title}” — click OCR to extract and listen to scanned pages.`
              );
              return;
            }
          }
          if (listenParagraphs.length > 0) {
            const sents = buildChapterSentenceModel(
              listenParagraphs,
              parsedBook.language
            ).flatSentences;
            engineRef.current?.setQueue(sents, resolveSpeechLang(parsedBook.language), 0);
            engineRef.current?.play(0);
          }
          showNotice(`Narrating “${parsedBook.title}”.`);
        } else {
          setReaderSubTab('original');
          const pageNote = parsedBook.totalPages ? `${parsedBook.totalPages} pages` : `${parsedBook.chapters.length} chapters`;
          showNotice(`Opened “${parsedBook.title}” in Original PDF (${pageNote}).`);
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to open this edition.');
      } finally {
        setImportingWorldId(null);
        setImportingActionMode(null);
        setImportProgress(null);
      }
    },
    [findValidCachedBookForWorldItem, showNotice, targetLangName]
  );

  const handleBookmarkWorldBook = useCallback(
    async (item: WorldBookResult, category: string) => {
      const existingBook = await findValidCachedBookForWorldItem(item, false);
      if (existingBook) {
        showNotice(`“${existingBook.title}” is already saved in your Library.`);
        return;
      }

      setImportingWorldId(item.id);
      setImportingActionMode('read');
      setImportProgress({ stage: `Saving ${item.title} to Library…`, percent: 10 });
      try {
        const parsedBook = await importWorldBook(item, category, (stage, percent) => {
          setImportProgress({ stage, percent });
        });
        await saveBook(parsedBook);
        setBooks((prev) => [parsedBook, ...prev]);

        const firstChap = parsedBook.chapters[0];
        if (firstChap) {
          const bmRecord: BookmarkRecord = {
            id: `bm-${crypto.randomUUID()}`,
            bookId: parsedBook.id,
            bookTitle: parsedBook.title,
            chapterIndex: 0,
            chapterTitle: firstChap.title,
            sentenceIndex: 0,
            pageNumber: 1,
            excerpt: firstChap.paragraphs[0]?.slice(0, 140) || parsedBook.title,
            createdAt: Date.now(),
          };
          await saveBookmark(bmRecord);
          setBookmarks((prev) => [bmRecord, ...prev]);
        }
        showNotice(`Bookmarked & saved “${parsedBook.title}” to offline Library.`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to bookmark this book.');
      } finally {
        setImportingWorldId(null);
        setImportingActionMode(null);
        setImportProgress(null);
      }
    },
    [books, showNotice]
  );

  const handleOpenScanCopy = useCallback(
    async (item: WorldBookResult, category: string) => {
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
        setScanModalState((prev) =>
          prev && prev.book.id === item.id
            ? { ...prev, preview, previewLoading: false }
            : prev
        );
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
    []
  );

  const handleStartFullScanFromModal = useCallback(async () => {
    if (!scanModalState || scanModalState.loading) return;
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
  }, [scanModalState]);

  const handleDownloadWorldBookFile = useCallback(
    async (item: WorldBookResult) => {
      setDownloadingWorldFileId(item.id);
      setImportProgress({ stage: `Preparing full PDF for ${item.title}…`, percent: 5 });
      try {
        const ext = await downloadFullPdfForWorldBook(item, (stage, percent) => {
          setImportProgress({ stage, percent });
        });
        showNotice(`Downloaded full ${ext} for “${item.title}”.`);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Unable to download PDF.');
      } finally {
        setDownloadingWorldFileId(null);
        setImportProgress(null);
      }
    },
    [showNotice]
  );

  const handleConfirmSaveModal = useCallback(
    async (payload: SaveFileModalConfirmPayload) => {
      if (!saveModalTarget) return;
      const { item, category } = saveModalTarget;

      saveModalAbortRef.current?.abort();
      const controller = new AbortController();
      saveModalAbortRef.current = controller;

      setDownloadingOriginalId(item.id);
      setImportProgress({ stage: `Starting ${item.title}…`, percent: 5 });

      try {
        const candidateUrls = [item.formats.epub, item.formats.txt, item.formats.pdf].filter(
          (u): u is string => Boolean(u)
        );
        const existingBook = books.find(
          (b) => b.sourceUrl && candidateUrls.includes(b.sourceUrl)
        );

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
          setBooks((prev) => [result.parsedBook!, ...prev]);
        }

        if (result.parsedBook && result.translatedChapters) {
          const bookId = result.parsedBook.id;
          setTranslatedCache((prev) => {
            const next = { ...prev };
            result.translatedChapters!.forEach((paras, idx) => {
              const specificKey = `${bookId}::${idx}::${payload.targetLang}::${payload.translationMode}::${
                payload.keepTechTerms ? '1' : '0'
              }::${payload.simpleOutput ? '1' : '0'}`;
              next[specificKey] = paras;
              next[`${bookId}::${idx}::${payload.targetLang}`] = paras;
            });
            return next;
          });
        }

        const langName =
          payload.targetLang === 'original'
            ? 'Original Language'
            : findWorldLanguage(payload.targetLang)?.name || payload.targetLang.toUpperCase();
        showNotice(`Downloaded “${item.title}” (${langName} · ${result.ext}).`);
        setSaveModalTarget(null);
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          showNotice(err instanceof Error ? err.message : 'Unable to translate and save file.');
        }
      } finally {
        setDownloadingOriginalId(null);
        setImportProgress(null);
      }
    },
    [saveModalTarget, books, showNotice]
  );

  const handleImportFromUrl = useCallback(
    async (url: string) => {
      setImportingWorldId('direct-url');
      setImportProgress({ stage: 'Connecting to book website…', percent: 5 });
      try {
        const parsedBook = await importBookFromDirectUrl(url, (stage, percent) => {
          setImportProgress({ stage, percent });
        });
        await saveBook(parsedBook);
        setBooks((prev) => [parsedBook, ...prev]);
        setActiveBookId(parsedBook.id);
        setChapterIndex(0);
        setSentenceIndex(0);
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
        setImportingWorldId(null);
        setImportProgress(null);
      }
    },
    [showNotice]
  );

  const handleTranslateFullBook = useCallback(async () => {
    if (!activeBook) return;
    fullBookAbortRef.current?.abort();
    const controller = new AbortController();
    fullBookAbortRef.current = controller;

    const total = activeBook.chapters.length;
    setFullBookProgress({ current: 0, total });
    setReaderSubTab('translated');

    try {
      for (let i = 0; i < total; i++) {
        if (controller.signal.aborted) break;
        const ch = activeBook.chapters[i];
        const key = `${activeBook.id}::${i}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`;
        setFullBookProgress({ current: i + 1, total });
        if (!translatedCache[key]) {
          const translated = await translateParagraphsAligned(
            ch.paragraphs,
            activeBook.language || 'auto',
            targetLang,
            () => {},
            controller.signal,
            { mode: translationMode, keepTechTerms, simple: simpleOutput }
          );
          if (controller.signal.aborted) break;
          setTranslatedCache((prev) => ({
            ...prev,
            [key]: translated,
            [`${activeBook.id}::${i}::${targetLang}`]: translated,
          }));
        }
      }
      if (!controller.signal.aborted) {
        showNotice(`Full book translated (${total} chapters) and cached for reading & PDF export.`);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        showNotice(err instanceof Error ? err.message : 'Full book translation paused.');
      }
    } finally {
      setFullBookProgress(null);
    }
  }, [activeBook, targetLang, translationMode, keepTechTerms, simpleOutput, translatedCache, showNotice]);

  const handleCacheChapterTranslation = useCallback(
    (cacheKey: string, paragraphs: string[]) => {
      setTranslatedCache((prev) => ({
        ...prev,
        [cacheKey]: paragraphs,
        ...(activeBook && !cacheKey.includes('::page-')
          ? { [`${activeBook.id}::${chapterIndex}::${targetLang}`]: paragraphs }
          : {}),
      }));
    },
    [activeBook, chapterIndex, targetLang]
  );

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      await deleteBook(bookId);
      setBooks((prev) => {
        const next = prev.filter((b) => b.id !== bookId);
        if (activeBookId === bookId) {
          engineRef.current?.pause();
          setActiveBookId(next[0]?.id || null);
          setChapterIndex(0);
          setSentenceIndex(0);
        }
        return next;
      });
      setBookmarks((prev) => prev.filter((bm) => bm.bookId !== bookId));
      showNotice('Removed book from local library.');
    },
    [activeBookId, showNotice]
  );

  const handleBookmarkPageOrSentence = useCallback(
    async (pageNumber: number, sentIdx: number, excerpt: string) => {
      if (!activeBook || !activeChapter) return;
      const record: BookmarkRecord = {
        id: `bm-${crypto.randomUUID()}`,
        bookId: activeBook.id,
        bookTitle: activeBook.title,
        chapterIndex,
        chapterTitle: activeChapter.title,
        sentenceIndex: sentIdx,
        pageNumber,
        excerpt,
        createdAt: Date.now(),
      };
      await saveBookmark(record);
      setBookmarks((prev) => [record, ...prev]);
      showNotice(`Pinned bookmark at p. ${pageNumber}.`);
    },
    [activeBook, activeChapter, chapterIndex, showNotice]
  );

  const handleApplyOcrText = useCallback(
    async (pageNumber: number, ocrText: string) => {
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

      const updatedBook: BookRecord = {
        ...activeBook,
        language: shouldUpdateLang ? detectedLang : activeBook.language,
        chapters: updatedChapters,
        pageParagraphs: nextPageParagraphs,
        totalWords: updatedChapters.reduce((sum, c) => sum + c.wordCount, 0),
      };
      await saveBook(updatedBook);
      setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
      showNotice(`Applied OCR text from page ${pageNumber} to current chapter.`);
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
      const origParas = sourceText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const transParas = translatedText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const bookId = `book-${crypto.randomUUID()}`;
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
      setBooks((prev) => [newBook, ...prev]);
      setActiveBookId(newBook.id);
      setChapterIndex(0);
      setSentenceIndex(0);
      setReaderSubTab('original');
      showNotice(`Saved “${title}” to your offline Library.`);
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
      const record: VocabularyRecord = {
        id: `vocab-${crypto.randomUUID()}`,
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
    },
    [activeBook]
  );

  const handleExportJson = useCallback(async () => {
    try {
      const json = await exportBackupJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bhashabook-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showNotice('Exported progress, bookmarks, and vocabulary JSON.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Export failed.');
    }
  }, [showNotice]);

  const handleImportJson = useCallback(
    async (file: File) => {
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
    },
    [showNotice]
  );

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
      />

      {notice && (
        <div
          role="status"
          className="bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs px-4 py-1.5 text-center shrink-0"
        >
          {notice}
        </div>
      )}

      <main className="flex-1 overflow-y-auto bb-main-scroll w-full">
        <div className="max-w-[1040px] mx-auto w-full min-h-full">
          {activeTab === 'world' && (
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
              scanLoadingBookId={scanModalState?.loading ? scanModalState.book.id : null}
              importProgress={
                importingWorldId || downloadingWorldFileId || downloadingOriginalId
                  ? importProgress
                  : null
              }
            />
          )}

          {activeTab === 'reader' && (
            <ReaderView
              book={activeBook}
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
                  return next;
                });
              }}
              onToggleDarkMode={() => setDarkMode((d) => !d)}
              onChangeSubTab={(t) => {
                setIsDualPane(false);
                setReaderSubTab(t);
              }}
              onOpenDrawer={() => setDrawerOpen(true)}
              onSaveBookToDb={async () => {
                if (activeBook) {
                  await saveBook(activeBook);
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
                  setCustomOriginalSentences(customSents);
                  engineRef.current?.setQueue(
                    customSents,
                    resolveSpeechLang(activeBook?.language || 'en'),
                    idx
                  );
                  engineRef.current?.play(idx);
                } else if (isTranslatedAudio || customOriginalSentences) {
                  setCustomOriginalSentences(null);
                  engineRef.current?.setQueue(
                    originalSentenceModel.flatSentences,
                    resolveSpeechLang(activeBook?.language || 'en'),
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
            />
          )}

          {activeTab === 'library' && (
            <LibraryView
              books={books}
              activeBookId={activeBookId}
              progressMap={progressMap}
              importProgress={!importingWorldId ? importProgress : null}
              onOpenBook={handleOpenBook}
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
            />
          )}

          {activeTab === 'export' && (
            <ExportPdfView
              book={activeBook}
              activeChapterIndex={chapterIndex}
              targetLang={targetLang}
              translationMode={translationMode}
              keepTechTerms={keepTechTerms}
              simpleOutput={simpleOutput}
              translatedCache={translatedCache}
              onGoToLibrary={() => setActiveTab('library')}
            />
          )}

          {activeTab === 'quran' && (
            <QuranView
              targetLang={targetLang}
              translationMode={translationMode}
              onChangeMode={setTranslationMode}
              keepTechTerms={keepTechTerms}
              onListenTranslated={(sents, langCode, title) =>
                handleListenTranslated(sents, 0, langCode, title)
              }
              onWordLookup={handleWordLookup}
            />
          )}
        </div>
      </main>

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
        voiceMode={voiceMode}
        selectedVoiceURI={selectedVoiceURI}
        availableVoices={availableVoices}
        sleepOption={sleepOption}
        sleepMinutes={customState.sleepMinutes}
        sleepRemainingSeconds={sleepRemainingSeconds}
        downloadingAudioPct={downloadingAudioPct}
        dockModules={customState.dockModules}
        ambientSettings={ambientSettings}
        disabled={activeSentences.length === 0}
        onTogglePlay={() => {
          unlockAudioPlayback();
          ambientSoundEngine.unlock();
          if (isPlaying) cancelContinuationRef.current?.();
          engineRef.current?.togglePlay();
        }}
        onStop={() => {
          cancelContinuationRef.current?.();
          engineRef.current?.stop();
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
        onChangeRate={setRate}
        onChangePitch={setPitch}
        onChangeVolume={setVolume}
        onChangePersona={(nextId) => {
          setPersonaId(nextId);
          const chosen = activePersonas.find((p) => p.id === nextId);
          if (chosen) {
            const binding = resolveVoiceProfileBinding(chosen);
            setPitch(binding.pitch);
            setVolume(binding.volume);
            setStudioCategory(binding.category);
            setStudioTone(binding.tone);
            if (binding.category === 'teacher' && studioCategory !== 'teacher') {
              setRate(0.9);
            } else if (binding.category !== 'teacher' && studioCategory === 'teacher' && rate === 0.9) {
              setRate(1.0);
            }
          }
        }}
        onChangeVoiceMode={(m) => {
          setVoiceMode(m);
          setSelectedVoiceURI('');
        }}
        onChangeVoiceURI={setSelectedVoiceURI}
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
      />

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
          setReaderSubTab('original');
        }}
        onListenChapter={handleListenChapter}
        onJumpToBookmark={(bm) => {
          setActiveBookId(bm.bookId);
          setIsTranslatedAudio(false);
          setChapterIndex(bm.chapterIndex);
          setSentenceIndex(bm.sentenceIndex);
          setActiveTab('reader');
          setReaderSubTab('original');
        }}
        onDeleteBookmark={async (id) => {
          await deleteBookmark(id);
          setBookmarks((prev) => prev.filter((b) => b.id !== id));
        }}
        onToggleVocabMastered={async (id) => {
          const updated = await toggleVocabularyMastered(id);
          if (updated) {
            setVocabulary((prev) => prev.map((v) => (v.id === id ? updated : v)));
          }
        }}
        onDeleteVocab={async (id) => {
          await deleteVocabulary(id);
          setVocabulary((prev) => prev.filter((v) => v.id !== id));
        }}
      />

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

      <ScanCopyQuickModal
        book={scanModalState?.book || null}
        preview={scanModalState?.preview || null}
        previewLoading={Boolean(scanModalState?.previewLoading)}
        payload={scanModalState?.payload || null}
        loading={Boolean(scanModalState?.loading)}
        progress={scanModalState?.progress || null}
        error={scanModalState?.error || null}
        downloadingFile={Boolean(downloadingWorldFileId)}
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

      <NeuralVoiceStudioModal
        open={voiceStudioOpen}
        personas={activePersonas}
        selectedPersonaId={personaId}
        studioCategory={studioCategory}
        studioTone={studioTone}
        autoTone={autoTone}
        voiceMode={voiceMode}
        rate={rate}
        activeSpeechLangCode={isTranslatedAudio ? targetLang : activeBook?.language || 'en'}
        languages={activeLanguages}
        targetLang={targetLang}
        translationMode={translationMode}
        keepTechTerms={keepTechTerms}
        onClose={() => setVoiceStudioOpen(false)}
        onApplySelection={applyStudioVoiceSelection}
        onListenWithPersona={handleListenWithStudioPersona}
        onPauseMainPlayback={() => engineRef.current?.pause()}
        onOpenFullTextConverter={() => {
          setActiveTab('reader');
          setReaderSubTab('converter');
        }}
      />

      <CustomizeManagerModal
        open={customizeOpen}
        state={customState}
        onClose={() => setCustomizeOpen(false)}
      />
    </div>
  );
}
