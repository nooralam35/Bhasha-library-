import type {
  AppTab,
  BookRecord,
  ReaderSubTab,
  ReadingProgress,
  SleepTimerOption,
  StudioTone,
  StudioVoiceCategory,
  TranslationMode,
  VoiceMode,
} from '../types';

export const SESSION_PREFS_STORAGE_KEY = 'bhashabook_session_prefs_v1';

export type TextScalePreset = 'normal' | 'large' | 'xlarge';

export interface SessionPreferences {
  activeTab: AppTab;
  readerSubTab: ReaderSubTab;
  lastReadingSubTab: 'original' | 'translated';
  isDualPane: boolean;
  darkMode: boolean;

  targetLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput: boolean;

  activeBookId: string | null;
  chapterIndex: number;
  sentenceIndex: number;
  pdfPage: number;
  isTranslatedAudio: boolean;

  audioBookId: string | null;
  audioChapterIndex: number;
  audioSentenceIndex: number;
  audioPdfPage: number;
  audioIsTranslated: boolean;
  audioTargetLang: string;
  audioUpdatedAt: number;

  zoomPercent: number;
  textScale: TextScalePreset;
  scriptFilter: string;
  preservePdfLayout: boolean;
  showTranslationOverlay: boolean;
  showLeftOriginalText: boolean;
  showTranslatedText: boolean;

  rate: number;
  pitch: number;
  volume: number;
  personaId: string;
  studioCategory: StudioVoiceCategory;
  studioTone: StudioTone;
  autoTone: boolean;
  voiceMode: VoiceMode;
  selectedVoiceURI: string;
  sleepOption: SleepTimerOption;

  converterSourceLang: string;
  converterAutoConvert: boolean;
  converterIndianOnly: boolean;
  converterTextScale: TextScalePreset;

  voiceTranslatorSourceLang: string;
  voiceTranslatorTargetLang: string | null;
  voiceTranslatorLangScope: 'all' | 'indian';
  voiceTranslatorAutoAi: boolean;
  voiceTranslatorAutoSpeak: boolean;

  quranSelectedSurah: number;
}

export const DEFAULT_SESSION_PREFERENCES: SessionPreferences = {
  activeTab: 'reader',
  readerSubTab: 'original',
  lastReadingSubTab: 'original',
  isDualPane: false,
  darkMode: false,

  targetLang: 'hi',
  translationMode: 'free',
  keepTechTerms: false,
  simpleOutput: false,

  activeBookId: null,
  chapterIndex: 0,
  sentenceIndex: 0,
  pdfPage: 1,
  isTranslatedAudio: false,

  audioBookId: null,
  audioChapterIndex: 0,
  audioSentenceIndex: 0,
  audioPdfPage: 1,
  audioIsTranslated: false,
  audioTargetLang: 'hi',
  audioUpdatedAt: 0,

  zoomPercent: 115,
  textScale: 'normal',
  scriptFilter: 'auto',
  preservePdfLayout: true,
  showTranslationOverlay: true,
  showLeftOriginalText: false,
  showTranslatedText: false,

  rate: 0.9,
  pitch: 1.02,
  volume: 1.0,
  personaId: 'meera',
  studioCategory: 'teacher',
  studioTone: 'teacher',
  autoTone: true,
  voiceMode: 'neural',
  selectedVoiceURI: '',
  sleepOption: 'off',

  converterSourceLang: 'auto',
  converterAutoConvert: false,
  converterIndianOnly: false,
  converterTextScale: 'normal',

  voiceTranslatorSourceLang: 'en',
  voiceTranslatorTargetLang: null,
  voiceTranslatorLangScope: 'all',
  voiceTranslatorAutoAi: true,
  voiceTranslatorAutoSpeak: true,

  quranSelectedSurah: 1,
};

const VALID_APP_TABS: readonly AppTab[] = ['world', 'reader', 'library', 'export', 'quran'];
const VALID_SUB_TABS: readonly ReaderSubTab[] = ['original', 'translated', 'chapters', 'converter'];
const VALID_TRANS_MODES: readonly TranslationMode[] = [
  'free',
  'tutor',
  'literal',
  'literary',
  'transliterate',
];
const VALID_CATEGORIES: readonly StudioVoiceCategory[] = ['teacher', 'narrator', 'energetic'];
const VALID_TONES: readonly StudioTone[] = ['calm', 'balanced', 'teacher'];
const VALID_TEXT_SCALES: readonly TextScalePreset[] = ['normal', 'large', 'xlarge'];

function isOneOf<T extends string>(val: unknown, list: readonly T[]): val is T {
  return typeof val === 'string' && (list as readonly string[]).includes(val);
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeSleepOption(val: unknown): SleepTimerOption {
  if (val === 'off' || val === 'chapter') return val;
  if (typeof val === 'string' && /^\d+$/.test(val)) return val as SleepTimerOption;
  return 'off';
}

export function sanitizeSessionPreferences(
  raw: Partial<SessionPreferences> | null | undefined
): SessionPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SESSION_PREFERENCES };
  }

  const readerSubTab = isOneOf(raw.readerSubTab, VALID_SUB_TABS)
    ? raw.readerSubTab
    : DEFAULT_SESSION_PREFERENCES.readerSubTab;

  const inferredLastReadingSubTab =
    raw.lastReadingSubTab === 'original' || raw.lastReadingSubTab === 'translated'
      ? raw.lastReadingSubTab
      : readerSubTab === 'translated'
      ? 'translated'
      : 'original';

  return {
    activeTab: isOneOf(raw.activeTab, VALID_APP_TABS)
      ? raw.activeTab
      : DEFAULT_SESSION_PREFERENCES.activeTab,
    readerSubTab,
    lastReadingSubTab: inferredLastReadingSubTab,
    isDualPane:
      typeof raw.isDualPane === 'boolean'
        ? raw.isDualPane
        : DEFAULT_SESSION_PREFERENCES.isDualPane,
    darkMode:
      typeof raw.darkMode === 'boolean'
        ? raw.darkMode
        : DEFAULT_SESSION_PREFERENCES.darkMode,

    targetLang:
      typeof raw.targetLang === 'string' && raw.targetLang.trim()
        ? raw.targetLang.trim()
        : DEFAULT_SESSION_PREFERENCES.targetLang,
    translationMode: isOneOf(raw.translationMode, VALID_TRANS_MODES)
      ? raw.translationMode
      : DEFAULT_SESSION_PREFERENCES.translationMode,
    keepTechTerms:
      typeof raw.keepTechTerms === 'boolean'
        ? raw.keepTechTerms
        : DEFAULT_SESSION_PREFERENCES.keepTechTerms,
    simpleOutput:
      typeof raw.simpleOutput === 'boolean'
        ? raw.simpleOutput
        : DEFAULT_SESSION_PREFERENCES.simpleOutput,

    activeBookId:
      typeof raw.activeBookId === 'string' && raw.activeBookId.trim()
        ? raw.activeBookId.trim()
        : null,
    chapterIndex: Math.max(
      0,
      Math.floor(clampNumber(raw.chapterIndex, 0, 100000, DEFAULT_SESSION_PREFERENCES.chapterIndex))
    ),
    sentenceIndex: Math.max(
      0,
      Math.floor(clampNumber(raw.sentenceIndex, 0, 1000000, DEFAULT_SESSION_PREFERENCES.sentenceIndex))
    ),
    pdfPage: Math.max(
      1,
      Math.floor(clampNumber(raw.pdfPage, 1, 100000, DEFAULT_SESSION_PREFERENCES.pdfPage))
    ),
    isTranslatedAudio:
      typeof raw.isTranslatedAudio === 'boolean'
        ? raw.isTranslatedAudio
        : DEFAULT_SESSION_PREFERENCES.isTranslatedAudio,

    audioBookId:
      typeof raw.audioBookId === 'string' && raw.audioBookId.trim()
        ? raw.audioBookId.trim()
        : null,
    audioChapterIndex: Math.max(
      0,
      Math.floor(clampNumber(raw.audioChapterIndex, 0, 100000, DEFAULT_SESSION_PREFERENCES.audioChapterIndex))
    ),
    audioSentenceIndex: Math.max(
      0,
      Math.floor(clampNumber(raw.audioSentenceIndex, 0, 1000000, DEFAULT_SESSION_PREFERENCES.audioSentenceIndex))
    ),
    audioPdfPage: Math.max(
      1,
      Math.floor(clampNumber(raw.audioPdfPage, 1, 100000, DEFAULT_SESSION_PREFERENCES.audioPdfPage))
    ),
    audioIsTranslated:
      typeof raw.audioIsTranslated === 'boolean'
        ? raw.audioIsTranslated
        : DEFAULT_SESSION_PREFERENCES.audioIsTranslated,
    audioTargetLang:
      typeof raw.audioTargetLang === 'string' && raw.audioTargetLang.trim()
        ? raw.audioTargetLang.trim()
        : typeof raw.targetLang === 'string' && raw.targetLang.trim()
        ? raw.targetLang.trim()
        : DEFAULT_SESSION_PREFERENCES.audioTargetLang,
    audioUpdatedAt: Math.max(
      0,
      Math.floor(clampNumber(raw.audioUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0))
    ),

    zoomPercent: clampNumber(raw.zoomPercent, 70, 200, DEFAULT_SESSION_PREFERENCES.zoomPercent),
    textScale: isOneOf(raw.textScale, VALID_TEXT_SCALES)
      ? raw.textScale
      : DEFAULT_SESSION_PREFERENCES.textScale,
    scriptFilter:
      typeof raw.scriptFilter === 'string' && raw.scriptFilter.trim()
        ? raw.scriptFilter.trim()
        : DEFAULT_SESSION_PREFERENCES.scriptFilter,
    preservePdfLayout:
      typeof raw.preservePdfLayout === 'boolean'
        ? raw.preservePdfLayout
        : DEFAULT_SESSION_PREFERENCES.preservePdfLayout,
    showTranslationOverlay:
      typeof raw.showTranslationOverlay === 'boolean'
        ? raw.showTranslationOverlay
        : DEFAULT_SESSION_PREFERENCES.showTranslationOverlay,
    showLeftOriginalText:
      typeof raw.showLeftOriginalText === 'boolean'
        ? raw.showLeftOriginalText
        : DEFAULT_SESSION_PREFERENCES.showLeftOriginalText,
    showTranslatedText:
      typeof raw.showTranslatedText === 'boolean'
        ? raw.showTranslatedText
        : DEFAULT_SESSION_PREFERENCES.showTranslatedText,

    rate: clampNumber(raw.rate, 0.7, 1.35, DEFAULT_SESSION_PREFERENCES.rate),
    pitch: clampNumber(raw.pitch, 0.65, 1.5, DEFAULT_SESSION_PREFERENCES.pitch),
    volume: clampNumber(raw.volume, 0, 1, DEFAULT_SESSION_PREFERENCES.volume),
    personaId:
      typeof raw.personaId === 'string' && raw.personaId.trim()
        ? raw.personaId.trim()
        : DEFAULT_SESSION_PREFERENCES.personaId,
    studioCategory: isOneOf(raw.studioCategory, VALID_CATEGORIES)
      ? raw.studioCategory
      : DEFAULT_SESSION_PREFERENCES.studioCategory,
    studioTone: isOneOf(raw.studioTone, VALID_TONES)
      ? raw.studioTone
      : DEFAULT_SESSION_PREFERENCES.studioTone,
    autoTone:
      typeof raw.autoTone === 'boolean'
        ? raw.autoTone
        : DEFAULT_SESSION_PREFERENCES.autoTone,
    voiceMode:
      raw.voiceMode === 'neural' || raw.voiceMode === 'system'
        ? raw.voiceMode
        : DEFAULT_SESSION_PREFERENCES.voiceMode,
    selectedVoiceURI:
      typeof raw.selectedVoiceURI === 'string' ? raw.selectedVoiceURI : '',
    sleepOption: sanitizeSleepOption(raw.sleepOption),

    converterSourceLang:
      typeof raw.converterSourceLang === 'string' && raw.converterSourceLang.trim()
        ? raw.converterSourceLang.trim()
        : DEFAULT_SESSION_PREFERENCES.converterSourceLang,
    converterAutoConvert:
      typeof raw.converterAutoConvert === 'boolean'
        ? raw.converterAutoConvert
        : DEFAULT_SESSION_PREFERENCES.converterAutoConvert,
    converterIndianOnly:
      typeof raw.converterIndianOnly === 'boolean'
        ? raw.converterIndianOnly
        : DEFAULT_SESSION_PREFERENCES.converterIndianOnly,
    converterTextScale: isOneOf(raw.converterTextScale, VALID_TEXT_SCALES)
      ? raw.converterTextScale
      : DEFAULT_SESSION_PREFERENCES.converterTextScale,

    voiceTranslatorSourceLang:
      typeof raw.voiceTranslatorSourceLang === 'string' && raw.voiceTranslatorSourceLang.trim()
        ? raw.voiceTranslatorSourceLang.trim()
        : DEFAULT_SESSION_PREFERENCES.voiceTranslatorSourceLang,
    voiceTranslatorTargetLang:
      typeof raw.voiceTranslatorTargetLang === 'string' && raw.voiceTranslatorTargetLang.trim()
        ? raw.voiceTranslatorTargetLang.trim()
        : null,
    voiceTranslatorLangScope:
      raw.voiceTranslatorLangScope === 'all' || raw.voiceTranslatorLangScope === 'indian'
        ? raw.voiceTranslatorLangScope
        : DEFAULT_SESSION_PREFERENCES.voiceTranslatorLangScope,
    voiceTranslatorAutoAi:
      typeof raw.voiceTranslatorAutoAi === 'boolean'
        ? raw.voiceTranslatorAutoAi
        : DEFAULT_SESSION_PREFERENCES.voiceTranslatorAutoAi,
    voiceTranslatorAutoSpeak:
      typeof raw.voiceTranslatorAutoSpeak === 'boolean'
        ? raw.voiceTranslatorAutoSpeak
        : DEFAULT_SESSION_PREFERENCES.voiceTranslatorAutoSpeak,

    quranSelectedSurah: Math.max(
      1,
      Math.min(
        114,
        Math.floor(
          clampNumber(
            raw.quranSelectedSurah,
            1,
            114,
            DEFAULT_SESSION_PREFERENCES.quranSelectedSurah
          )
        )
      )
    ),
  };
}

function getSafeBrowserStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSessionPrefs(
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): SessionPreferences {
  if (!storage) return { ...DEFAULT_SESSION_PREFERENCES };
  try {
    const raw = storage.getItem(SESSION_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SESSION_PREFERENCES };
    return sanitizeSessionPreferences(JSON.parse(raw) as Partial<SessionPreferences>);
  } catch {
    return { ...DEFAULT_SESSION_PREFERENCES };
  }
}

export function saveSessionPrefs(
  patch: Partial<SessionPreferences>,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getSafeBrowserStorage()
): SessionPreferences {
  const current = loadSessionPrefs(storage);
  const next = sanitizeSessionPreferences({ ...current, ...patch });
  if (storage) {
    try {
      storage.setItem(SESSION_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export function buildTranslationCacheKey(
  bookId: string,
  unit: string | number,
  targetLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  simpleOutput: boolean
): string {
  return `${bookId}::${unit}::${targetLang}::${translationMode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`;
}

export function extractBookIdFromTranslationCacheKey(cacheKey: string): string {
  const sep = cacheKey.indexOf('::');
  return sep > 0 ? cacheKey.slice(0, sep) : cacheKey;
}

export interface ResumeResolution {
  book: BookRecord | null;
  chapterIndex: number;
  sentenceIndex: number;
  pdfPage: number;
  readerSubTab: ReaderSubTab;
  isDualPane: boolean;
  isTranslatedAudio: boolean;
  targetLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput: boolean;
}

export function resolveResumeBookTarget(
  books: BookRecord[],
  progressMap: Record<string, ReadingProgress>,
  sessionPrefs: SessionPreferences,
  requestedBookId?: string | null,
  options?: { initialBoot?: boolean }
): ResumeResolution {
  const fallbackPrefs = sessionPrefs || DEFAULT_SESSION_PREFERENCES;

  let targetBook: BookRecord | null = null;
  if (requestedBookId) {
    targetBook = books.find((b) => b.id === requestedBookId) || null;
  }
  const hasFreshAudioCheckpoint =
    Boolean(options?.initialBoot) &&
    !requestedBookId &&
    Boolean(fallbackPrefs.audioBookId) &&
    fallbackPrefs.audioUpdatedAt > 0;
  const audioCheckpointBook = hasFreshAudioCheckpoint
    ? books.find((b) => b.id === fallbackPrefs.audioBookId) || null
    : null;

  if (
    !targetBook &&
    audioCheckpointBook &&
    (!fallbackPrefs.activeBookId ||
      fallbackPrefs.activeBookId === audioCheckpointBook.id ||
      fallbackPrefs.audioUpdatedAt >=
        (progressMap[fallbackPrefs.activeBookId]?.updatedAt || 0))
  ) {
    targetBook = audioCheckpointBook;
  }
  if (!targetBook && fallbackPrefs.activeBookId) {
    targetBook = books.find((b) => b.id === fallbackPrefs.activeBookId) || null;
  }
  if (!targetBook) {
    // Pick the most recently updated book with reading progress
    const sortedProg = Object.values(progressMap).sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
    );
    for (const prog of sortedProg) {
      const found = books.find((b) => b.id === prog.bookId);
      if (found) {
        targetBook = found;
        break;
      }
    }
  }
  if (!targetBook && books.length > 0) {
    targetBook = books[0];
  }

  if (!targetBook) {
    return {
      book: null,
      chapterIndex: 0,
      sentenceIndex: 0,
      pdfPage: 1,
      readerSubTab: fallbackPrefs.readerSubTab,
      isDualPane: fallbackPrefs.isDualPane,
      isTranslatedAudio: fallbackPrefs.isTranslatedAudio,
      targetLang: fallbackPrefs.targetLang,
      translationMode: fallbackPrefs.translationMode,
      keepTechTerms: fallbackPrefs.keepTechTerms,
      simpleOutput: fallbackPrefs.simpleOutput,
    };
  }

  const isSameAsActiveSession = fallbackPrefs.activeBookId === targetBook.id;
  const saved = progressMap[targetBook.id];
  const useAudioCheckpointCoords =
    Boolean(options?.initialBoot) &&
    !requestedBookId &&
    fallbackPrefs.audioBookId === targetBook.id &&
    fallbackPrefs.audioUpdatedAt > 0 &&
    (!saved?.updatedAt || fallbackPrefs.audioUpdatedAt >= saved.updatedAt - 2000);
  const maxChapIdx = Math.max(0, targetBook.chapters.length - 1);

  const chapterIndex = useAudioCheckpointCoords
    ? Math.max(0, Math.min(fallbackPrefs.audioChapterIndex, maxChapIdx))
    : isSameAsActiveSession
    ? Math.max(0, Math.min(fallbackPrefs.chapterIndex, maxChapIdx))
    : saved
    ? Math.max(0, Math.min(saved.chapterIndex, maxChapIdx))
    : 0;

  const sentenceIndex = useAudioCheckpointCoords
    ? Math.max(0, fallbackPrefs.audioSentenceIndex)
    : isSameAsActiveSession
    ? Math.max(0, fallbackPrefs.sentenceIndex)
    : Math.max(0, saved?.sentenceIndex || 0);

  const maxPage = Math.max(
    1,
    targetBook.totalPages || targetBook.chapters.length || 1
  );
  const rawPage = useAudioCheckpointCoords
    ? fallbackPrefs.audioPdfPage || saved?.pageNumber || targetBook.chapters[chapterIndex]?.startPage || chapterIndex + 1
    : isSameAsActiveSession
    ? fallbackPrefs.pdfPage || saved?.pageNumber || targetBook.chapters[chapterIndex]?.startPage || chapterIndex + 1
    : saved?.pageNumber || targetBook.chapters[chapterIndex]?.startPage || chapterIndex + 1;
  const pdfPage = Math.max(1, Math.min(rawPage, maxPage));

  const isDualPane = isSameAsActiveSession
    ? fallbackPrefs.isDualPane
    : Boolean(saved?.isDualPane);

  let readerSubTab: ReaderSubTab;
  if (useAudioCheckpointCoords && fallbackPrefs.audioIsTranslated) {
    readerSubTab = 'translated';
  } else if (options?.initialBoot && isSameAsActiveSession) {
    readerSubTab = fallbackPrefs.readerSubTab;
  } else if (saved?.readerSubTab === 'translated' || saved?.readerSubTab === 'original') {
    readerSubTab = saved.readerSubTab;
  } else if (isSameAsActiveSession) {
    readerSubTab = fallbackPrefs.lastReadingSubTab;
  } else if (isDualPane) {
    readerSubTab = 'translated';
  } else {
    readerSubTab = 'original';
  }

  const isTranslatedAudio = useAudioCheckpointCoords
    ? fallbackPrefs.audioIsTranslated
    : isSameAsActiveSession
    ? fallbackPrefs.isTranslatedAudio
    : typeof saved?.isTranslatedAudio === 'boolean'
    ? saved.isTranslatedAudio
    : readerSubTab === 'translated';

  // Always preserve user's selected target language & translation configuration across sessions and Resume actions.
  const targetLang = fallbackPrefs.targetLang || saved?.targetLang || 'hi';
  const translationMode = fallbackPrefs.translationMode || saved?.translationMode || 'free';

  return {
    book: targetBook,
    chapterIndex,
    sentenceIndex,
    pdfPage,
    readerSubTab,
    isDualPane,
    isTranslatedAudio,
    targetLang,
    translationMode,
    keepTechTerms: fallbackPrefs.keepTechTerms,
    simpleOutput: fallbackPrefs.simpleOutput,
  };
}
