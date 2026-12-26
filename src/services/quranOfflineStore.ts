import { safeStorage } from './safeStorage';
import type {
  HadithRecord,
  MushafPageLine,
  QuranAyahRecord,
  QuranMushafVisualStyle,
} from '../data/quranMetadata';

export type { QuranMushafVisualStyle };
export type HighlightColor = 'amber' | 'emerald' | 'sky';
export type QuranTranslationEditionChoice =
  | 'app'
  | 'ur_kanzuliman'
  | 'en_ahmedraza'
  | 'ur_qadri'
  | 'hi'
  | 'en'
  | 'ur';
export type QuranArabicScriptChoice = 'indopak' | 'uthmani';
export type QuranTranslationLayoutChoice = 'below' | 'facing';
export type QuranAudioEngineMode = 'qari' | 'reader';

export interface QuranBookmarkItem {
  id: string; // e.g., "ayah:2:255" or "hadith:bukhari:1"
  kind: 'ayah' | 'hadith' | 'book';
  title: string;
  subtitle: string;
  surahNumber?: number;
  ayahNumber?: number;
  collectionId?: string;
  reference?: string;
  url?: string;
  createdAt: number;
}

export interface QuranHighlightRecord {
  key: string; // "surah:ayah"
  color: HighlightColor;
  updatedAt: number;
}

export interface QuranNoteRecord {
  key: string; // "surah:ayah"
  surahNumber: number;
  ayahNumber: number;
  note: string;
  updatedAt: number;
}

export interface QuranPlaylistItem {
  id: string;
  surahNumber: number;
  surahName: string;
  ayahStart: number;
  ayahEnd: number;
  reciterId: string;
  mode: QuranAudioEngineMode;
  addedAt: number;
}

export interface QuranListeningHistoryEntry {
  id: string;
  title: string;
  subtitle: string;
  surahNumber: number;
  ayahNumber: number;
  reciterId: string;
  mode: QuranAudioEngineMode;
  listenedAt: number;
}

export interface QuranReadingGoal {
  dailyAyahTarget: number;
  todayDate: string;
  todayAyahsCount: number;
  streakDays: number;
  lastGoalMetDate: string | null;
}

export type QuranBookViewMode = 'mushaf' | 'cards';
export type QuranBookSpreadChoice = 'single' | 'double';

export interface QuranStudentPreferences {
  bookViewMode: QuranBookViewMode;
  bookSpreadMode: QuranBookSpreadChoice;
  mushafVisualStyle: QuranMushafVisualStyle;
  arabicScript: QuranArabicScriptChoice;
  translationLayout: QuranTranslationLayoutChoice;
  arabicFontSize: number; // 20..42
  lineSpacing: number; // 1.7..2.6
  showTranslation: boolean;
  translationEdition: QuranTranslationEditionChoice;
  showTransliteration: boolean;
  showWordByWordInline: boolean;
  reciterId: string;
  qariPlaybackRate: number; // 0.5..1.75
  readerSpeed: number; // 0.55..1.75
  readerVoiceURI: string | null;
  readerVoiceGender: 'male' | 'female';
  readerRepeatAyahCount: number; // 1, 2, 3, 0 (loop)
  qariRepeatMode: 'off' | 'ayah' | 'surah';
}

export interface QuranResumeState {
  surahNumber: number;
  ayahNumber: number;
  juzNumber: number;
  manzilNumber: number;
  pageNumber?: number;
  reciterId: string;
  mode: QuranAudioEngineMode;
  surahEnglishName: string;
  updatedAt: number;
}

export interface QuranStudentState {
  bookmarks: QuranBookmarkItem[];
  highlights: Record<string, QuranHighlightRecord>;
  notes: Record<string, QuranNoteRecord>;
  readAyahKeys: string[]; // capped recent list for % progress
  playlist: QuranPlaylistItem[];
  listeningHistory: QuranListeningHistoryEntry[];
  goal: QuranReadingGoal;
  prefs: QuranStudentPreferences;
  resume: QuranResumeState | null;
}

const STUDENT_STATE_KEY = 'bhasha_quran_student_state_v1';
const IDB_NAME = 'bhasha_quran_offline_v1';
const IDB_VERSION = 3;
const STORE_SURAHS = 'surahs';
const STORE_JUZ = 'juzBundles';
const STORE_PAGES = 'mushafPages';
const STORE_AUDIO = 'audioBlobs';
const STORE_HADITH = 'hadithSections';

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getYesterdayIso(): string {
  const d = new Date(Date.now() - 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function getDefaultQuranStudentState(): QuranStudentState {
  return {
    bookmarks: [],
    highlights: {},
    notes: {},
    readAyahKeys: [],
    playlist: [],
    listeningHistory: [],
    goal: {
      dailyAyahTarget: 15,
      todayDate: getTodayIso(),
      todayAyahsCount: 0,
      streakDays: 0,
      lastGoalMetDate: null,
    },
    prefs: {
      bookViewMode: 'mushaf',
      bookSpreadMode: 'single',
      mushafVisualStyle: 'scan_color',
      arabicScript: 'indopak',
      translationLayout: 'below',
      arabicFontSize: 26,
      lineSpacing: 2.15,
      showTranslation: true,
      translationEdition: 'ur_kanzuliman',
      showTransliteration: true,
      showWordByWordInline: false,
      reciterId: 'ar.alafasy',
      qariPlaybackRate: 1.0,
      readerSpeed: 0.95,
      readerVoiceURI: null,
      readerVoiceGender: 'male',
      readerRepeatAyahCount: 1,
      qariRepeatMode: 'off',
    },
    resume: null,
  };
}

export function loadQuranStudentState(): QuranStudentState {
  const def = getDefaultQuranStudentState();
  try {
    const raw = safeStorage.getItem(STUDENT_STATE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<QuranStudentState>;
    const today = getTodayIso();
    const loadedGoal = { ...def.goal, ...(parsed.goal || {}) };
    if (loadedGoal.todayDate !== today) {
      const missedDays = loadedGoal.lastGoalMetDate !== getYesterdayIso() && loadedGoal.lastGoalMetDate !== today;
      loadedGoal.todayDate = today;
      loadedGoal.todayAyahsCount = 0;
      if (missedDays) {
        loadedGoal.streakDays = 0;
      }
    }
    const rawVisual = parsed.prefs?.mushafVisualStyle;
    const mushafVisualStyle: QuranMushafVisualStyle =
      rawVisual === 'scan_color' || rawVisual === 'scan_ink' || rawVisual === 'script'
        ? rawVisual
        : def.prefs.mushafVisualStyle;
    return {
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
      highlights: parsed.highlights && typeof parsed.highlights === 'object' ? parsed.highlights : {},
      notes: parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
      readAyahKeys: Array.isArray(parsed.readAyahKeys) ? parsed.readAyahKeys : [],
      playlist: Array.isArray(parsed.playlist) ? parsed.playlist : [],
      listeningHistory: Array.isArray(parsed.listeningHistory) ? parsed.listeningHistory : [],
      goal: loadedGoal,
      prefs: { ...def.prefs, ...(parsed.prefs || {}), mushafVisualStyle },
      resume: parsed.resume || null,
    };
  } catch {
    return def;
  }
}

export function saveQuranStudentState(state: QuranStudentState): void {
  try {
    safeStorage.setItem(STUDENT_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors cleanly
  }
}

export function recordAyahReadProgress(
  state: QuranStudentState,
  surahNumber: number,
  ayahNumber: number
): QuranStudentState {
  const today = getTodayIso();
  const key = `${surahNumber}:${ayahNumber}`;
  const alreadyInRead = state.readAyahKeys.includes(key);
  const nextReadKeys = alreadyInRead
    ? state.readAyahKeys
    : [...state.readAyahKeys.slice(-6235), key];

  const prevGoal = state.goal;
  const isNewDay = prevGoal.todayDate !== today;
  const nextTodayCount = (isNewDay ? 0 : prevGoal.todayAyahsCount) + 1;
  let nextStreak = isNewDay && prevGoal.lastGoalMetDate !== getYesterdayIso() ? 0 : prevGoal.streakDays;
  let nextGoalMetDate = prevGoal.lastGoalMetDate;

  if (nextTodayCount >= prevGoal.dailyAyahTarget && nextGoalMetDate !== today) {
    nextStreak = (nextGoalMetDate === getYesterdayIso() ? nextStreak : 0) + 1;
    nextGoalMetDate = today;
  }

  return {
    ...state,
    readAyahKeys: nextReadKeys,
    goal: {
      ...prevGoal,
      todayDate: today,
      todayAyahsCount: nextTodayCount,
      streakDays: nextStreak,
      lastGoalMetDate: nextGoalMetDate,
    },
  };
}

// ---------- Isolated IndexedDB for Quran Offline Storage ----------

export interface OfflineSurahBundle {
  surahNumber: number;
  englishName: string;
  arabicName: string;
  ayahs: QuranAyahRecord[];
  downloadedAt: number;
  byteSize: number;
}

export interface OfflineAudioRecord {
  key: string; // `${reciterId}:ayah:${globalAyah}` or `${reciterId}:surah:${surahNumber}`
  reciterId: string;
  surahNumber: number;
  ayahNumber?: number;
  globalAyah?: number;
  bitrate: number;
  blob: Blob;
  byteSize: number;
  downloadedAt: number;
}

export interface OfflineHadithBundle {
  key: string; // `${collectionId}:sec:${sectionNumber}`
  collectionId: string;
  sectionNumber: number;
  title: string;
  hadiths: HadithRecord[];
  byteSize: number;
  downloadedAt: number;
}

export interface OfflineJuzBundle {
  juzNumber: number;
  nameEnglish: string;
  nameArabic: string;
  ayahs: QuranAyahRecord[];
  downloadedAt: number;
  byteSize: number;
}

export interface OfflineMushafPageBundle {
  pageNumber: number;
  juzNumber: number;
  ayahs: QuranAyahRecord[];
  lines15: MushafPageLine[];
  downloadedAt: number;
  byteSize: number;
}

export interface OfflineStorageSummary {
  surahs: Array<{ surahNumber: number; englishName: string; ayahCount: number; byteSize: number; downloadedAt: number }>;
  juzList: Array<{ juzNumber: number; nameEnglish: string; ayahCount: number; byteSize: number; downloadedAt: number }>;
  audioSurahCount: number;
  audioItemCount: number;
  audioBytes: number;
  hadithSections: Array<{ key: string; collectionId: string; title: string; count: number; byteSize: number }>;
  totalBytes: number;
}

const memorySurahFallback = new Map<number, OfflineSurahBundle>();
const memoryJuzFallback = new Map<number, OfflineJuzBundle>();
const memoryPageFallback = new Map<number, OfflineMushafPageBundle>();
const memoryAudioFallback = new Map<string, OfflineAudioRecord>();
const memoryHadithFallback = new Map<string, OfflineHadithBundle>();

function openQuranOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SURAHS)) {
          db.createObjectStore(STORE_SURAHS, { keyPath: 'surahNumber' });
        }
        if (!db.objectStoreNames.contains(STORE_JUZ)) {
          db.createObjectStore(STORE_JUZ, { keyPath: 'juzNumber' });
        }
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          db.createObjectStore(STORE_PAGES, { keyPath: 'pageNumber' });
        }
        if (!db.objectStoreNames.contains(STORE_AUDIO)) {
          const store = db.createObjectStore(STORE_AUDIO, { keyPath: 'key' });
          store.createIndex('surahNumber', 'surahNumber', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_HADITH)) {
          db.createObjectStore(STORE_HADITH, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  const db = await openQuranOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => {
        db.close();
        resolve(req.result ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(null);
    }
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openQuranOfflineDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve([]);
    }
  });
}

export async function saveOfflineSurahBundle(
  surahNumber: number,
  englishName: string,
  arabicName: string,
  ayahs: QuranAyahRecord[]
): Promise<void> {
  const jsonSize = JSON.stringify(ayahs).length;
  const bundle: OfflineSurahBundle = {
    surahNumber,
    englishName,
    arabicName,
    ayahs,
    downloadedAt: Date.now(),
    byteSize: jsonSize,
  };
  memorySurahFallback.set(surahNumber, bundle);
  await withStore(STORE_SURAHS, 'readwrite', (store) => store.put(bundle));
}

export async function getOfflineSurahBundle(surahNumber: number): Promise<OfflineSurahBundle | null> {
  const mem = memorySurahFallback.get(surahNumber);
  if (mem) return mem;
  const dbRes = await withStore<OfflineSurahBundle>(STORE_SURAHS, 'readonly', (store) =>
    store.get(surahNumber)
  );
  if (dbRes) {
    memorySurahFallback.set(surahNumber, dbRes);
  }
  return dbRes;
}

export async function deleteOfflineSurahBundle(surahNumber: number): Promise<void> {
  memorySurahFallback.delete(surahNumber);
  await withStore(STORE_SURAHS, 'readwrite', (store) => store.delete(surahNumber));
}

export async function saveOfflineAudioBlob(record: Omit<OfflineAudioRecord, 'downloadedAt' | 'byteSize'>): Promise<void> {
  const full: OfflineAudioRecord = {
    ...record,
    byteSize: record.blob.size,
    downloadedAt: Date.now(),
  };
  memoryAudioFallback.set(record.key, full);
  await withStore(STORE_AUDIO, 'readwrite', (store) => store.put(full));
}

export async function getOfflineAudioBlob(key: string): Promise<Blob | null> {
  const mem = memoryAudioFallback.get(key);
  if (mem) return mem.blob;
  const dbRes = await withStore<OfflineAudioRecord>(STORE_AUDIO, 'readonly', (store) => store.get(key));
  if (dbRes?.blob) {
    memoryAudioFallback.set(key, dbRes);
    return dbRes.blob;
  }
  return null;
}

export async function deleteOfflineSurahAudio(surahNumber: number): Promise<void> {
  for (const [k, v] of memoryAudioFallback.entries()) {
    if (v.surahNumber === surahNumber) {
      memoryAudioFallback.delete(k);
    }
  }
  const all = await getAllFromStore<OfflineAudioRecord>(STORE_AUDIO);
  for (const item of all) {
    if (item.surahNumber === surahNumber) {
      await withStore(STORE_AUDIO, 'readwrite', (s) => s.delete(item.key));
    }
  }
}

export async function saveOfflineJuzBundle(
  juzNumber: number,
  nameEnglish: string,
  nameArabic: string,
  ayahs: QuranAyahRecord[]
): Promise<void> {
  const byteSize = JSON.stringify(ayahs).length;
  const bundle: OfflineJuzBundle = {
    juzNumber,
    nameEnglish,
    nameArabic,
    ayahs,
    downloadedAt: Date.now(),
    byteSize,
  };
  memoryJuzFallback.set(juzNumber, bundle);
  await withStore(STORE_JUZ, 'readwrite', (store) => store.put(bundle));
}

export async function getOfflineJuzBundle(juzNumber: number): Promise<OfflineJuzBundle | null> {
  const mem = memoryJuzFallback.get(juzNumber);
  if (mem) return mem;
  const dbRes = await withStore<OfflineJuzBundle>(STORE_JUZ, 'readonly', (store) =>
    store.get(juzNumber)
  );
  if (dbRes) {
    memoryJuzFallback.set(juzNumber, dbRes);
  }
  return dbRes;
}

export async function deleteOfflineJuzBundle(juzNumber: number): Promise<void> {
  memoryJuzFallback.delete(juzNumber);
  await withStore(STORE_JUZ, 'readwrite', (store) => store.delete(juzNumber));
}

export async function saveOfflineMushafPageBundle(
  pageNumber: number,
  juzNumber: number,
  ayahs: QuranAyahRecord[],
  lines15: MushafPageLine[]
): Promise<void> {
  const byteSize = JSON.stringify({ ayahs, lines15 }).length;
  const bundle: OfflineMushafPageBundle = {
    pageNumber,
    juzNumber,
    ayahs,
    lines15,
    downloadedAt: Date.now(),
    byteSize,
  };
  memoryPageFallback.set(pageNumber, bundle);
  await withStore(STORE_PAGES, 'readwrite', (store) => store.put(bundle));
}

export async function getOfflineMushafPageBundle(pageNumber: number): Promise<OfflineMushafPageBundle | null> {
  const mem = memoryPageFallback.get(pageNumber);
  if (mem) return mem;
  const dbRes = await withStore<OfflineMushafPageBundle>(STORE_PAGES, 'readonly', (store) =>
    store.get(pageNumber)
  );
  if (dbRes) {
    memoryPageFallback.set(pageNumber, dbRes);
  }
  return dbRes;
}

export async function saveOfflineHadithSection(
  collectionId: string,
  sectionNumber: number,
  title: string,
  hadiths: HadithRecord[]
): Promise<void> {
  const key = `${collectionId}:sec:${sectionNumber}`;
  const bundle: OfflineHadithBundle = {
    key,
    collectionId,
    sectionNumber,
    title,
    hadiths,
    byteSize: JSON.stringify(hadiths).length,
    downloadedAt: Date.now(),
  };
  memoryHadithFallback.set(key, bundle);
  await withStore(STORE_HADITH, 'readwrite', (store) => store.put(bundle));
}

export async function getOfflineHadithSection(
  collectionId: string,
  sectionNumber: number
): Promise<OfflineHadithBundle | null> {
  const key = `${collectionId}:sec:${sectionNumber}`;
  const mem = memoryHadithFallback.get(key);
  if (mem) return mem;
  const dbRes = await withStore<OfflineHadithBundle>(STORE_HADITH, 'readonly', (store) =>
    store.get(key)
  );
  if (dbRes) {
    memoryHadithFallback.set(key, dbRes);
  }
  return dbRes;
}

export async function deleteOfflineHadithSection(key: string): Promise<void> {
  memoryHadithFallback.delete(key);
  await withStore(STORE_HADITH, 'readwrite', (store) => store.delete(key));
}

export async function getOfflineStorageSummary(): Promise<OfflineStorageSummary> {
  const dbSurahs = await getAllFromStore<OfflineSurahBundle>(STORE_SURAHS);
  const dbJuz = await getAllFromStore<OfflineJuzBundle>(STORE_JUZ);
  const dbAudio = await getAllFromStore<OfflineAudioRecord>(STORE_AUDIO);
  const dbHadith = await getAllFromStore<OfflineHadithBundle>(STORE_HADITH);

  const surahMap = new Map<number, OfflineSurahBundle>();
  for (const s of [...memorySurahFallback.values(), ...dbSurahs]) {
    surahMap.set(s.surahNumber, s);
  }

  const juzMap = new Map<number, OfflineJuzBundle>();
  for (const j of [...memoryJuzFallback.values(), ...dbJuz]) {
    juzMap.set(j.juzNumber, j);
  }

  const audioMap = new Map<string, OfflineAudioRecord>();
  for (const a of [...memoryAudioFallback.values(), ...dbAudio]) {
    audioMap.set(a.key, a);
  }

  const hadithMap = new Map<string, OfflineHadithBundle>();
  for (const h of [...memoryHadithFallback.values(), ...dbHadith]) {
    hadithMap.set(h.key, h);
  }

  const surahs = Array.from(surahMap.values())
    .map((s) => ({
      surahNumber: s.surahNumber,
      englishName: s.englishName,
      ayahCount: s.ayahs.length,
      byteSize: s.byteSize,
      downloadedAt: s.downloadedAt,
    }))
    .sort((a, b) => a.surahNumber - b.surahNumber);

  const juzList = Array.from(juzMap.values())
    .map((j) => ({
      juzNumber: j.juzNumber,
      nameEnglish: j.nameEnglish,
      ayahCount: j.ayahs.length,
      byteSize: j.byteSize,
      downloadedAt: j.downloadedAt,
    }))
    .sort((a, b) => a.juzNumber - b.juzNumber);

  const audioItems = Array.from(audioMap.values());
  const audioBytes = audioItems.reduce((sum, a) => sum + (a.byteSize || 0), 0);
  const uniqueAudioSurahs = new Set(audioItems.map((a) => a.surahNumber)).size;

  const hadithSections = Array.from(hadithMap.values()).map((h) => ({
    key: h.key,
    collectionId: h.collectionId,
    title: h.title,
    count: h.hadiths.length,
    byteSize: h.byteSize,
  }));

  const surahBytes = surahs.reduce((sum, s) => sum + s.byteSize, 0);
  const juzBytes = juzList.reduce((sum, j) => sum + j.byteSize, 0);
  const hadithBytes = hadithSections.reduce((sum, h) => sum + h.byteSize, 0);

  return {
    surahs,
    juzList,
    audioSurahCount: uniqueAudioSurahs,
    audioItemCount: audioItems.length,
    audioBytes,
    hadithSections,
    totalBytes: surahBytes + juzBytes + audioBytes + hadithBytes,
  };
}

export async function clearAllQuranOfflineCache(): Promise<void> {
  memorySurahFallback.clear();
  memoryJuzFallback.clear();
  memoryPageFallback.clear();
  memoryAudioFallback.clear();
  memoryHadithFallback.clear();
  const db = await openQuranOfflineDb();
  if (!db) return;
  await Promise.all(
    [STORE_SURAHS, STORE_JUZ, STORE_PAGES, STORE_AUDIO, STORE_HADITH].map(
      (name) =>
        new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(name, 'readwrite');
            tx.objectStore(name).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        })
    )
  );
  db.close();
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
