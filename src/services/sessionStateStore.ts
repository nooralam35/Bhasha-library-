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
  WorldBookResult,
} from '../types';
import { safeStorage } from './safeStorage';
import { MAX_SPEECH_RATE, MIN_SPEECH_RATE } from './speechProsody';
import { sanitizeBookTitle } from '../utils/bookTitle';

export const SESSION_PREFS_STORAGE_KEY = 'bhashabook_session_prefs_v1';
export const BOOK_VIEWER_STATE_STORAGE_KEY = 'bhashabook_book_viewer_states_v1';
export const LIBRARY_SNAPSHOT_STORAGE_KEY = 'bhashabook_library_snapshot_v1';
export const PROGRESS_SNAPSHOT_STORAGE_KEY = 'bhashabook_progress_snapshot_v1';
export const WORLD_FEED_SNAPSHOT_STORAGE_KEY = 'bhashabook_world_feed_snapshot_v1';

export const MIN_READER_FONT_SCALE_PERCENT = 75;
export const MAX_READER_FONT_SCALE_PERCENT = 175;
export const MIN_FONT_SCALE_PERCENT = MIN_READER_FONT_SCALE_PERCENT;
export const MAX_FONT_SCALE_PERCENT = MAX_READER_FONT_SCALE_PERCENT;
export const READER_FONT_SCALE_STEP = 10;
export const DEFAULT_READER_FONT_SCALE_PERCENT = 100;

export type TextScalePreset = 'normal' | 'large' | 'xlarge';

export function textScaleFromFontScalePercent(fontScalePercent: number): TextScalePreset {
  if (fontScalePercent >= 130) return 'xlarge';
  if (fontScalePercent >= 112) return 'large';
  return 'normal';
}

export function computeReaderFontSizePx(
  basePx: number,
  zoomPercent: number,
  fontScalePercent: number
): number {
  const safeZoom = clampNumber(zoomPercent, 70, 200, 115);
  const safeFontScale = clampNumber(
    fontScalePercent,
    MIN_READER_FONT_SCALE_PERCENT,
    MAX_READER_FONT_SCALE_PERCENT,
    DEFAULT_READER_FONT_SCALE_PERCENT
  );
  return Math.max(11, Math.min(38, Math.round(basePx * (safeZoom / 115) * (safeFontScale / 100))));
}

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
  pdfFitWidth: boolean;
  textScale: TextScalePreset;
  fontScalePercent: number;
  scriptFilter: string;
  preservePdfLayout: boolean;
  showTranslationOverlay: boolean;
  showLeftOriginalText: boolean;
  showTranslatedText: boolean;

  rate: number;
  pitch: number;
  volume: number;
  personaId: string;
  personaName: string;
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
  quranSelectedPage: number;
}

export const DEFAULT_SESSION_PREFERENCES: SessionPreferences = {
  activeTab: 'welcome',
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
  pdfFitWidth: false,
  textScale: 'normal',
  fontScalePercent: DEFAULT_READER_FONT_SCALE_PERCENT,
  scriptFilter: 'auto',
  preservePdfLayout: true,
  showTranslationOverlay: true,
  showLeftOriginalText: false,
  showTranslatedText: false,

  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  personaId: 'meera',
  personaName: 'Meera',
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
  quranSelectedPage: 1,
};

const VALID_APP_TABS: readonly AppTab[] = ['welcome', 'world', 'reader', 'library', 'store', 'export', 'quran'];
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
    pdfFitWidth:
      typeof raw.pdfFitWidth === 'boolean'
        ? raw.pdfFitWidth
        : DEFAULT_SESSION_PREFERENCES.pdfFitWidth,
    textScale: isOneOf(raw.textScale, VALID_TEXT_SCALES)
      ? raw.textScale
      : DEFAULT_SESSION_PREFERENCES.textScale,
    fontScalePercent: Math.round(
      clampNumber(
        raw.fontScalePercent,
        MIN_READER_FONT_SCALE_PERCENT,
        MAX_READER_FONT_SCALE_PERCENT,
        raw.textScale === 'xlarge'
          ? 138
          : raw.textScale === 'large'
          ? 118
          : DEFAULT_READER_FONT_SCALE_PERCENT
      )
    ),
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

    rate: clampNumber(raw.rate, MIN_SPEECH_RATE, MAX_SPEECH_RATE, DEFAULT_SESSION_PREFERENCES.rate),
    pitch: 1.0,
    volume: clampNumber(raw.volume, 0, 1, DEFAULT_SESSION_PREFERENCES.volume),
    personaId:
      typeof raw.personaId === 'string' && raw.personaId.trim()
        ? raw.personaId.trim()
        : DEFAULT_SESSION_PREFERENCES.personaId,
    personaName:
      typeof raw.personaName === 'string' && raw.personaName.trim()
        ? raw.personaName.trim()
        : DEFAULT_SESSION_PREFERENCES.personaName,
    studioCategory: isOneOf(raw.studioCategory, VALID_CATEGORIES)
      ? raw.studioCategory
      : DEFAULT_SESSION_PREFERENCES.studioCategory,
    studioTone: isOneOf(raw.studioTone, VALID_TONES)
      ? raw.studioTone
      : DEFAULT_SESSION_PREFERENCES.studioTone,
    autoTone: typeof raw.autoTone === 'boolean' ? raw.autoTone : true,
    voiceMode: 'neural',
    selectedVoiceURI: '',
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
    quranSelectedPage: Math.max(
      1,
      Math.min(
        604,
        Math.floor(
          clampNumber(
            raw.quranSelectedPage,
            1,
            604,
            DEFAULT_SESSION_PREFERENCES.quranSelectedPage
          )
        )
      )
    ),
  };
}

function getSafeBrowserStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  return safeStorage;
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

export type ReaderViewModeKey =
  | 'original-pdf'
  | 'original-text'
  | 'translated-pdf'
  | 'translated-text'
  | 'dual-pane'
  | 'chapters'
  | 'converter';

export function resolveReaderViewModeKey(
  subTab: ReaderSubTab,
  isDualPane: boolean,
  hasPdf: boolean,
  preservePdfLayout: boolean
): ReaderViewModeKey {
  if (subTab === 'chapters') return 'chapters';
  if (subTab === 'converter') return 'converter';
  if (isDualPane) return 'dual-pane';
  if (subTab === 'translated') {
    return hasPdf && preservePdfLayout ? 'translated-pdf' : 'translated-text';
  }
  return hasPdf ? 'original-pdf' : 'original-text';
}

export interface BookViewerStateSnapshot {
  bookId: string;
  pdfPage: number;
  chapterIndex: number;
  sentenceIndex: number;
  subTab: ReaderSubTab;
  isDualPane: boolean;
  preservePdfLayout: boolean;
  showTranslationOverlay: boolean;
  zoomPercent: number;
  pdfFitWidth: boolean;
  fontScalePercent: number;
  scrollPositions: Partial<Record<ReaderViewModeKey, number>>;
  updatedAt: number;
}

const memBookViewerStates = new Map<string, BookViewerStateSnapshot>();
const MAX_STORED_BOOK_VIEWER_STATES = 40;

function readAllBookViewerStates(
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): Record<string, BookViewerStateSnapshot> {
  const result: Record<string, BookViewerStateSnapshot> = {};
  for (const [id, snap] of memBookViewerStates.entries()) {
    result[id] = snap;
  }
  if (!storage) return result;
  try {
    const raw = storage.getItem(BOOK_VIEWER_STATE_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as Record<string, Partial<BookViewerStateSnapshot>>;
    if (!parsed || typeof parsed !== 'object') return result;
    for (const [id, item] of Object.entries(parsed)) {
      if (!id || !item || typeof item !== 'object') continue;
      result[id] = {
        bookId: id,
        pdfPage: Math.max(1, Math.floor(clampNumber(item.pdfPage, 1, 100000, 1))),
        chapterIndex: Math.max(0, Math.floor(clampNumber(item.chapterIndex, 0, 100000, 0))),
        sentenceIndex: Math.max(0, Math.floor(clampNumber(item.sentenceIndex, 0, 1000000, 0))),
        subTab: isOneOf(item.subTab, VALID_SUB_TABS) ? item.subTab : 'original',
        isDualPane: Boolean(item.isDualPane),
        preservePdfLayout:
          typeof item.preservePdfLayout === 'boolean' ? item.preservePdfLayout : true,
        showTranslationOverlay:
          typeof item.showTranslationOverlay === 'boolean' ? item.showTranslationOverlay : true,
        zoomPercent: clampNumber(item.zoomPercent, 70, 200, 115),
        pdfFitWidth: typeof item.pdfFitWidth === 'boolean' ? item.pdfFitWidth : false,
        fontScalePercent: Math.round(
          clampNumber(
            item.fontScalePercent,
            MIN_READER_FONT_SCALE_PERCENT,
            MAX_READER_FONT_SCALE_PERCENT,
            DEFAULT_READER_FONT_SCALE_PERCENT
          )
        ),
        scrollPositions:
          item.scrollPositions && typeof item.scrollPositions === 'object'
            ? { ...item.scrollPositions }
            : {},
        updatedAt: Math.max(0, Math.floor(clampNumber(item.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0))),
      };
    }
  } catch {
    // ignore storage parse failures
  }
  return result;
}

function writeAllBookViewerStates(
  map: Record<string, BookViewerStateSnapshot>,
  storage: Pick<Storage, 'setItem'> | null = getSafeBrowserStorage()
): void {
  const entries = Object.values(map)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX_STORED_BOOK_VIEWER_STATES);
  const pruned: Record<string, BookViewerStateSnapshot> = {};
  memBookViewerStates.clear();
  for (const entry of entries) {
    pruned[entry.bookId] = entry;
    memBookViewerStates.set(entry.bookId, entry);
  }
  if (storage) {
    try {
      storage.setItem(BOOK_VIEWER_STATE_STORAGE_KEY, JSON.stringify(pruned));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function loadBookViewerState(
  bookId: string,
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): BookViewerStateSnapshot | null {
  if (!bookId) return null;
  const all = readAllBookViewerStates(storage);
  return all[bookId] ?? null;
}

export function saveBookViewerState(
  bookId: string,
  patch: Partial<Omit<BookViewerStateSnapshot, 'bookId' | 'updatedAt'>>,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getSafeBrowserStorage()
): BookViewerStateSnapshot {
  const all = readAllBookViewerStates(storage);
  const existing = all[bookId];
  const basePrefs = loadSessionPrefs(storage);
  const next: BookViewerStateSnapshot = {
    bookId,
    pdfPage: Math.max(
      1,
      Math.floor(clampNumber(patch.pdfPage, 1, 100000, existing?.pdfPage ?? basePrefs.pdfPage))
    ),
    chapterIndex: Math.max(
      0,
      Math.floor(
        clampNumber(patch.chapterIndex, 0, 100000, existing?.chapterIndex ?? basePrefs.chapterIndex)
      )
    ),
    sentenceIndex: Math.max(
      0,
      Math.floor(
        clampNumber(
          patch.sentenceIndex,
          0,
          1000000,
          existing?.sentenceIndex ?? basePrefs.sentenceIndex
        )
      )
    ),
    subTab: isOneOf(patch.subTab, VALID_SUB_TABS)
      ? patch.subTab
      : existing?.subTab ?? basePrefs.readerSubTab,
    isDualPane:
      typeof patch.isDualPane === 'boolean'
        ? patch.isDualPane
        : existing?.isDualPane ?? basePrefs.isDualPane,
    preservePdfLayout:
      typeof patch.preservePdfLayout === 'boolean'
        ? patch.preservePdfLayout
        : existing?.preservePdfLayout ?? basePrefs.preservePdfLayout,
    showTranslationOverlay:
      typeof patch.showTranslationOverlay === 'boolean'
        ? patch.showTranslationOverlay
        : existing?.showTranslationOverlay ?? basePrefs.showTranslationOverlay,
    zoomPercent: clampNumber(
      patch.zoomPercent,
      70,
      200,
      existing?.zoomPercent ?? basePrefs.zoomPercent
    ),
    pdfFitWidth:
      typeof patch.pdfFitWidth === 'boolean'
        ? patch.pdfFitWidth
        : existing?.pdfFitWidth ?? basePrefs.pdfFitWidth,
    fontScalePercent: Math.round(
      clampNumber(
        patch.fontScalePercent,
        MIN_READER_FONT_SCALE_PERCENT,
        MAX_READER_FONT_SCALE_PERCENT,
        existing?.fontScalePercent ?? basePrefs.fontScalePercent
      )
    ),
    scrollPositions: {
      ...(existing?.scrollPositions || {}),
      ...(patch.scrollPositions || {}),
    },
    updatedAt: Date.now(),
  };
  all[bookId] = next;
  writeAllBookViewerStates(all, storage);
  return next;
}

export function getViewModeScrollPosition(
  bookId: string,
  modeKey: ReaderViewModeKey,
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): number {
  const state = loadBookViewerState(bookId, storage);
  const val = state?.scrollPositions?.[modeKey];
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : 0;
}

export function saveViewModeScrollPosition(
  bookId: string,
  modeKey: ReaderViewModeKey,
  scrollTop: number,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getSafeBrowserStorage()
): void {
  if (!bookId) return;
  const clamped = Math.max(0, Math.round(Number.isFinite(scrollTop) ? scrollTop : 0));
  const existing = loadBookViewerState(bookId, storage);
  saveBookViewerState(
    bookId,
    {
      scrollPositions: {
        ...(existing?.scrollPositions || {}),
        [modeKey]: clamped,
      },
    },
    storage
  );
}

const MAX_LIBRARY_SNAPSHOT_BOOKS = 24;
const MAX_WORLD_SNAPSHOT_ITEMS = 20;

export interface WorldFeedSnapshot {
  results: WorldBookResult[];
  sourceCounts: Record<string, number>;
  hasMore: boolean;
  page: number;
  updatedAt: number;
}

function toLightweightSnapshotBook(book: BookRecord): BookRecord {
  const previewChapters = (book.chapters || []).slice(0, 3).map((ch, idx) => ({
    index: typeof ch.index === 'number' ? ch.index : idx,
    title: String(ch.title || `Chapter ${idx + 1}`).slice(0, 120),
    paragraphs: idx === 0 ? (ch.paragraphs || []).slice(0, 6).map((p) => String(p).slice(0, 320)) : [],
    wordCount: Math.max(0, Math.floor(ch.wordCount || 0)),
    startPage: ch.startPage,
    endPage: ch.endPage,
  }));

  const restChapters = (book.chapters || []).slice(3, 64).map((ch, idx) => ({
    index: typeof ch.index === 'number' ? ch.index : idx + 3,
    title: String(ch.title || `Chapter ${idx + 4}`).slice(0, 100),
    paragraphs: [],
    wordCount: Math.max(0, Math.floor(ch.wordCount || 0)),
    startPage: ch.startPage,
    endPage: ch.endPage,
  }));

  return {
    id: book.id,
    title: book.title,
    author: book.author,
    language: book.language,
    category: book.category,
    format: book.format,
    coverSvgDataUrl:
      book.coverSvgDataUrl && book.coverSvgDataUrl.length <= 12000
        ? book.coverSvgDataUrl
        : undefined,
    chapters: [...previewChapters, ...restChapters],
    totalWords: Math.max(0, Math.floor(book.totalWords || 0)),
    totalPages: book.totalPages,
    sourceUrl: book.sourceUrl,
    directPrintNoOcr: book.directPrintNoOcr,
    metadataStatus: book.metadataStatus,
    pageCountSource: book.pageCountSource,
    createdAt: book.createdAt || 0,
  };
}

export function saveLibrarySnapshot(
  books: BookRecord[],
  storage: Pick<Storage, 'setItem'> | null = getSafeBrowserStorage()
): void {
  if (!storage || !Array.isArray(books)) return;
  try {
    const compact = books.slice(0, MAX_LIBRARY_SNAPSHOT_BOOKS).map(toLightweightSnapshotBook);
    storage.setItem(LIBRARY_SNAPSHOT_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore storage quota failures
  }
}

export function loadLibrarySnapshot(
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): BookRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(LIBRARY_SNAPSHOT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((b): b is BookRecord => Boolean(b && typeof b.id === 'string' && typeof b.title === 'string'))
      .map((b) => ({
        ...b,
        title: sanitizeBookTitle(b.title) || b.title,
        chapters: Array.isArray(b.chapters) ? b.chapters : [],
        totalWords: typeof b.totalWords === 'number' ? b.totalWords : 0,
        createdAt: typeof b.createdAt === 'number' ? b.createdAt : 0,
      }));
  } catch {
    return [];
  }
}

export function saveProgressSnapshot(
  progressMap: Record<string, ReadingProgress>,
  storage: Pick<Storage, 'setItem'> | null = getSafeBrowserStorage()
): void {
  if (!storage || !progressMap || typeof progressMap !== 'object') return;
  try {
    const entries = Object.entries(progressMap)
      .sort(([, a], [, b]) => (b?.updatedAt || 0) - (a?.updatedAt || 0))
      .slice(0, 40);
    storage.setItem(PROGRESS_SNAPSHOT_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota failures
  }
}

export function loadProgressSnapshot(
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): Record<string, ReadingProgress> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PROGRESS_SNAPSHOT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, ReadingProgress>;
  } catch {
    return {};
  }
}

export function saveWorldFeedSnapshot(
  snapshot: Omit<WorldFeedSnapshot, 'updatedAt'>,
  storage: Pick<Storage, 'setItem'> | null = getSafeBrowserStorage()
): void {
  if (!storage || !Array.isArray(snapshot.results) || snapshot.results.length === 0) return;
  try {
    const compact: WorldFeedSnapshot = {
      results: snapshot.results.slice(0, MAX_WORLD_SNAPSHOT_ITEMS),
      sourceCounts: { ...(snapshot.sourceCounts || {}) },
      hasMore: Boolean(snapshot.hasMore),
      page: Math.max(1, snapshot.page || 1),
      updatedAt: Date.now(),
    };
    storage.setItem(WORLD_FEED_SNAPSHOT_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore storage quota failures
  }
}

export function loadWorldFeedSnapshot(
  storage: Pick<Storage, 'getItem'> | null = getSafeBrowserStorage()
): WorldFeedSnapshot | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(WORLD_FEED_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorldFeedSnapshot>;
    if (!parsed || !Array.isArray(parsed.results) || parsed.results.length === 0) return null;
    return {
      results: parsed.results,
      sourceCounts:
        parsed.sourceCounts && typeof parsed.sourceCounts === 'object' ? parsed.sourceCounts : {},
      hasMore: Boolean(parsed.hasMore),
      page: typeof parsed.page === 'number' && parsed.page >= 1 ? parsed.page : 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}
