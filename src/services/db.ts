import { generateTypographicCoverSvg } from './coverCropper';
import { safeStorage } from './safeStorage';
import {
  extractAndReconcileBookMetadata,
  isBookMetadataIncomplete,
  isDirectPrintPlaceholderBook,
} from './documentMetadata';
import { ensureBookHasOriginalPdf } from './parsers';
import { isLegacySyntheticBookPdf } from './pdfExporter';
import { sanitizeBookTitle } from '../utils/bookTitle';
import { MAX_SPEECH_RATE, MIN_SPEECH_RATE } from './speechProsody';
import type {
  BookmarkRecord,
  BookRecord,
  ReadingProgress,
  VocabularyRecord,
} from '../types';

const DB_NAME = 'BhashaBook_Master_DB';
export const DB_VERSION = 5;

export const CACHE_STORES = {
  TRANSLATIONS: 'translations',
  SEARCH_CACHE: 'search_cache',
  PAGE_BITMAPS: 'page_bitmaps',
  OCR_CACHE: 'ocr_cache',
} as const;

const STORES = {
  BOOKS: 'books',
  PROGRESS: 'progress',
  BOOKMARKS: 'bookmarks',
  VOCABULARY: 'vocabulary',
  TRANSLATIONS: 'translations',
  AUDIO_CACHE: 'audio_cache',
  FONTS: 'fonts',
  SEARCH_CACHE: 'search_cache',
  PAGE_BITMAPS: 'page_bitmaps',
  OCR_CACHE: 'ocr_cache',
} as const;

export interface PersistedFontCacheEntry {
  key: string;
  family: string;
  weight: number;
  bytes: ArrayBuffer;
  updatedAt: number;
}

export interface PersistedTranslationEntry {
  key: string;
  bookId: string;
  paragraphs: string[];
  updatedAt: number;
}

export interface PersistedAudioCacheEntry {
  key: string;
  bytes: ArrayBuffer;
  contentType: string;
  engine: 'gemini' | 'fallback';
  updatedAt: number;
}

// In-memory resilient fallback stores used automatically when IndexedDB is blocked
// (e.g. strict cross-origin preview iframes, Safari private browsing, or restricted WebViews).
const memBooks = new Map<string, BookRecord>();
const memProgress = new Map<string, ReadingProgress>();
const memBookmarks = new Map<string, BookmarkRecord>();
const memVocab = new Map<string, VocabularyRecord>();
const memTranslations = new Map<string, PersistedTranslationEntry>();
const memAudioCache = new Map<string, PersistedAudioCacheEntry>();
const memFonts = new Map<string, PersistedFontCacheEntry>();
const memGenericCaches = new Map<string, Map<string, unknown>>();
const memFlags = new Map<string, string>();

let indexedDbBlocked = false;
let dbPromise: Promise<IDBDatabase> | null = null;

function safeStorageGet(key: string): string | null {
  return safeStorage.getItem(key) ?? memFlags.get(key) ?? null;
}

function safeStorageSet(key: string, value: string): void {
  memFlags.set(key, value);
  safeStorage.setItem(key, value);
}

function isIndexedDbUsable(): boolean {
  if (indexedDbBlocked) return false;
  try {
    return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
  } catch {
    indexedDbBlocked = true;
    return false;
  }
}

export function isIndexedDbUsingFallback(): boolean {
  return !isIndexedDbUsable();
}

const IDB_OPEN_TIMEOUT_MS = 1500;

function openMasterDb(): Promise<IDBDatabase> {
  if (!isIndexedDbUsable()) {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      dbPromise = null;
      indexedDbBlocked = true;
      reject(new Error('IndexedDB open timed out'));
    }, IDB_OPEN_TIMEOUT_MS);

    const finishResolve = (db: IDBDatabase) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORES.BOOKS)) {
            db.createObjectStore(STORES.BOOKS, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.PROGRESS)) {
            db.createObjectStore(STORES.PROGRESS, { keyPath: 'bookId' });
          }
          if (!db.objectStoreNames.contains(STORES.BOOKMARKS)) {
            const bmStore = db.createObjectStore(STORES.BOOKMARKS, { keyPath: 'id' });
            bmStore.createIndex('bookId', 'bookId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.VOCABULARY)) {
            const vocabStore = db.createObjectStore(STORES.VOCABULARY, { keyPath: 'id' });
            vocabStore.createIndex('bookId', 'bookId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.TRANSLATIONS)) {
            const transStore = db.createObjectStore(STORES.TRANSLATIONS, { keyPath: 'key' });
            transStore.createIndex('bookId', 'bookId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) {
            const audioStore = db.createObjectStore(STORES.AUDIO_CACHE, { keyPath: 'key' });
            audioStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.FONTS)) {
            const fontStore = db.createObjectStore(STORES.FONTS, { keyPath: 'key' });
            fontStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.SEARCH_CACHE)) {
            const searchStore = db.createObjectStore(STORES.SEARCH_CACHE, { keyPath: 'key' });
            searchStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.PAGE_BITMAPS)) {
            const bitmapStore = db.createObjectStore(STORES.PAGE_BITMAPS, { keyPath: 'key' });
            bitmapStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.OCR_CACHE)) {
            const ocrStore = db.createObjectStore(STORES.OCR_CACHE, { keyPath: 'key' });
            ocrStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        } catch (err) {
          dbPromise = null;
          indexedDbBlocked = true;
          finishReject(err instanceof Error ? err : new Error('IndexedDB upgrade failed'));
        }
      };

      req.onsuccess = () => {
        try {
          const db = req.result;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // ignore close errors
            }
            dbPromise = null;
          };
          db.onclose = () => {
            dbPromise = null;
          };
          finishResolve(db);
        } catch (err) {
          dbPromise = null;
          indexedDbBlocked = true;
          finishReject(err instanceof Error ? err : new Error('IndexedDB connection error'));
        }
      };
      req.onerror = () => {
        dbPromise = null;
        if (req.error && /SecurityError|UnknownError|InvalidStateError/i.test(req.error.name)) {
          indexedDbBlocked = true;
        }
        finishReject(req.error || new Error('Failed to open BhashaBook_Master_DB'));
      };
      req.onblocked = () => {
        dbPromise = null;
        indexedDbBlocked = true;
        finishReject(new Error('IndexedDB open blocked'));
      };
    } catch (err) {
      dbPromise = null;
      indexedDbBlocked = true;
      finishReject(err instanceof Error ? err : new Error('IndexedDB open threw'));
    }
  });

  return dbPromise;
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openMasterDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, mode);
          const store = tx.objectStore(storeName);
          const req = operation(store);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
          tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        } catch (err) {
          reject(err);
        }
      })
  );
}

export async function getAllBooks(): Promise<BookRecord[]> {
  try {
    const books = await runTx<BookRecord[]>(STORES.BOOKS, 'readonly', (s) => s.getAll());
    const cleanedBooks = books.map((b) => {
      const cleanedTitle = sanitizeBookTitle(b.title);
      return cleanedTitle && cleanedTitle !== b.title ? { ...b, title: cleanedTitle } : b;
    });
    cleanedBooks.forEach((b) => memBooks.set(b.id, b));
    return cleanedBooks.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return Array.from(memBooks.values()).sort((a, b) => b.createdAt - a.createdAt);
  }
}

export async function getBookById(id: string): Promise<BookRecord | undefined> {
  try {
    const found = await runTx<BookRecord | undefined>(STORES.BOOKS, 'readonly', (s) => s.get(id));
    if (found) {
      const cleanedTitle = sanitizeBookTitle(found.title);
      const normalized = cleanedTitle && cleanedTitle !== found.title ? { ...found, title: cleanedTitle } : found;
      memBooks.set(normalized.id, normalized);
      return normalized;
    }
    return memBooks.get(id);
  } catch {
    return memBooks.get(id);
  }
}

export async function saveBook(book: BookRecord): Promise<void> {
  const cleanedTitle = sanitizeBookTitle(book.title) || book.title;
  const titledBook = cleanedTitle !== book.title ? { ...book, title: cleanedTitle } : book;
  const sanitizedBook: BookRecord =
    titledBook.rawPdfBlob && titledBook.rawPdfBlob.size < 64
      ? { ...titledBook, rawPdfBlob: undefined }
      : titledBook;
  memBooks.set(sanitizedBook.id, sanitizedBook);
  try {
    await runTx(STORES.BOOKS, 'readwrite', (s) => s.put(sanitizedBook));
  } catch (err) {
    if (
      sanitizedBook.rawPdfBlob &&
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
    ) {
      const compact: BookRecord = { ...sanitizedBook, rawPdfBlob: undefined };
      try {
        await runTx(STORES.BOOKS, 'readwrite', (s) => s.put(compact));
      } catch {
        // Already preserved in memBooks
      }
      return;
    }
    if (!isIndexedDbUsable() || (err instanceof DOMException && err.name === 'SecurityError')) {
      return;
    }
    // Non-fatal fallback in restricted iframe storage contexts
    if (indexedDbBlocked) return;
  }
}

export async function deleteBook(bookId: string): Promise<void> {
  memBooks.delete(bookId);
  memProgress.delete(bookId);
  for (const [bmId, bm] of memBookmarks.entries()) {
    if (bm.bookId === bookId) memBookmarks.delete(bmId);
  }
  for (const [key, entry] of memTranslations.entries()) {
    if (entry.bookId === bookId) memTranslations.delete(key);
  }

  try {
    const db = await openMasterDb();
    const stores: string[] = [STORES.BOOKS, STORES.PROGRESS, STORES.BOOKMARKS];
    if (db.objectStoreNames.contains(STORES.TRANSLATIONS)) {
      stores.push(STORES.TRANSLATIONS);
    }
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(stores, 'readwrite');
        tx.objectStore(STORES.BOOKS).delete(bookId);
        tx.objectStore(STORES.PROGRESS).delete(bookId);

        const bmStore = tx.objectStore(STORES.BOOKMARKS);
        const bmReq = bmStore.index('bookId').openCursor(IDBKeyRange.only(bookId));
        bmReq.onsuccess = () => {
          const cursor = bmReq.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };

        if (stores.includes(STORES.TRANSLATIONS)) {
          const transStore = tx.objectStore(STORES.TRANSLATIONS);
          const transReq = transStore.index('bookId').openCursor(IDBKeyRange.only(bookId));
          transReq.onsuccess = () => {
            const cursor = transReq.result;
            if (cursor) {
              cursor.delete();
              cursor.continue();
            }
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Fallback memory stores already updated
  }
}

export async function getAllProgress(): Promise<Record<string, ReadingProgress>> {
  try {
    const list = await runTx<ReadingProgress[]>(STORES.PROGRESS, 'readonly', (s) => s.getAll());
    const map: Record<string, ReadingProgress> = {};
    for (const item of list) {
      map[item.bookId] = item;
      memProgress.set(item.bookId, item);
    }
    return map;
  } catch {
    const map: Record<string, ReadingProgress> = {};
    for (const [k, v] of memProgress.entries()) {
      map[k] = v;
    }
    return map;
  }
}

export async function saveProgress(progress: ReadingProgress): Promise<void> {
  memProgress.set(progress.bookId, progress);
  try {
    await runTx(STORES.PROGRESS, 'readwrite', (s) => s.put(progress));
  } catch {
    // Fallback already stored in memProgress
  }
}

export async function clearAllProgress(): Promise<void> {
  memProgress.clear();
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.PROGRESS)) return;
    await runTx(STORES.PROGRESS, 'readwrite', (s) => s.clear());
  } catch {
    // Fallback memory store already cleared
  }
}

export async function getAllBookmarks(): Promise<BookmarkRecord[]> {
  try {
    const list = await runTx<BookmarkRecord[]>(STORES.BOOKMARKS, 'readonly', (s) => s.getAll());
    list.forEach((b) => memBookmarks.set(b.id, b));
    return list.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return Array.from(memBookmarks.values()).sort((a, b) => b.createdAt - a.createdAt);
  }
}

export async function saveBookmark(bookmark: BookmarkRecord): Promise<void> {
  memBookmarks.set(bookmark.id, bookmark);
  try {
    await runTx(STORES.BOOKMARKS, 'readwrite', (s) => s.put(bookmark));
  } catch {
    // Fallback already stored in memBookmarks
  }
}

export async function deleteBookmark(id: string): Promise<void> {
  memBookmarks.delete(id);
  try {
    await runTx(STORES.BOOKMARKS, 'readwrite', (s) => s.delete(id));
  } catch {
    // Fallback already updated
  }
}

export async function getAllVocabulary(): Promise<VocabularyRecord[]> {
  try {
    const list = await runTx<VocabularyRecord[]>(STORES.VOCABULARY, 'readonly', (s) => s.getAll());
    list.forEach((v) => memVocab.set(v.id, v));
    return list.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return Array.from(memVocab.values()).sort((a, b) => b.createdAt - a.createdAt);
  }
}

export async function saveVocabulary(item: VocabularyRecord): Promise<void> {
  memVocab.set(item.id, item);
  try {
    await runTx(STORES.VOCABULARY, 'readwrite', (s) => s.put(item));
  } catch {
    // Fallback already stored in memVocab
  }
}

export async function toggleVocabularyMastered(id: string): Promise<VocabularyRecord | undefined> {
  let existing: VocabularyRecord | undefined;
  try {
    existing = await runTx<VocabularyRecord | undefined>(STORES.VOCABULARY, 'readonly', (s) =>
      s.get(id)
    );
  } catch {
    existing = memVocab.get(id);
  }
  if (!existing) existing = memVocab.get(id);
  if (!existing) return undefined;
  const updated: VocabularyRecord = { ...existing, mastered: !existing.mastered };
  await saveVocabulary(updated);
  return updated;
}

export async function deleteVocabulary(id: string): Promise<void> {
  memVocab.delete(id);
  try {
    await runTx(STORES.VOCABULARY, 'readwrite', (s) => s.delete(id));
  } catch {
    // Fallback already updated
  }
}

export async function getAllTranslatedCache(): Promise<Record<string, string[]>> {
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.TRANSLATIONS)) return {};
    const list = await runTx<PersistedTranslationEntry[]>(STORES.TRANSLATIONS, 'readonly', (s) =>
      s.getAll()
    );
    const map: Record<string, string[]> = {};
    for (const item of list) {
      if (item && typeof item.key === 'string' && Array.isArray(item.paragraphs)) {
        map[item.key] = item.paragraphs;
        memTranslations.set(item.key, item);
      }
    }
    return map;
  } catch {
    const map: Record<string, string[]> = {};
    for (const [k, item] of memTranslations.entries()) {
      map[k] = item.paragraphs;
    }
    return map;
  }
}

export async function saveTranslatedCacheEntry(
  key: string,
  bookId: string,
  paragraphs: string[]
): Promise<void> {
  if (!key || !Array.isArray(paragraphs) || paragraphs.length === 0) return;
  const entry: PersistedTranslationEntry = {
    key,
    bookId,
    paragraphs,
    updatedAt: Date.now(),
  };
  memTranslations.set(key, entry);
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.TRANSLATIONS)) return;
    await runTx(STORES.TRANSLATIONS, 'readwrite', (s) => s.put(entry));
  } catch {
    // Non-fatal quota or transient IndexedDB write failure
  }
}

export async function saveTranslatedCacheBatch(
  entries: Array<{ key: string; bookId: string; paragraphs: string[] }>
): Promise<void> {
  if (!entries || entries.length === 0) return;
  const now = Date.now();
  for (const entry of entries) {
    if (entry.key && Array.isArray(entry.paragraphs) && entry.paragraphs.length > 0) {
      memTranslations.set(entry.key, {
        key: entry.key,
        bookId: entry.bookId,
        paragraphs: entry.paragraphs,
        updatedAt: now,
      });
    }
  }
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.TRANSLATIONS)) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORES.TRANSLATIONS, 'readwrite');
        const store = tx.objectStore(STORES.TRANSLATIONS);
        for (const entry of entries) {
          if (!entry.key || !Array.isArray(entry.paragraphs) || entry.paragraphs.length === 0) {
            continue;
          }
          store.put({
            key: entry.key,
            bookId: entry.bookId,
            paragraphs: entry.paragraphs,
            updatedAt: now,
          } satisfies PersistedTranslationEntry);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Non-fatal
  }
}

const MAX_INDEXEDDB_AUDIO_ENTRIES = 450;

export async function getCachedNeuralAudioEntry(
  key: string
): Promise<{ bytes: ArrayBuffer; contentType: string; engine: 'gemini' | 'fallback' } | null> {
  if (!key) return null;
  const memHit = memAudioCache.get(key);
  if (!isIndexedDbUsable()) {
    return memHit
      ? {
          bytes: memHit.bytes,
          contentType: memHit.contentType,
          engine: memHit.engine,
        }
      : null;
  }
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) return null;
    const entry = await runTx<PersistedAudioCacheEntry | undefined>(
      STORES.AUDIO_CACHE,
      'readonly',
      (s) => s.get(key)
    );
    if (!entry || !(entry.bytes instanceof ArrayBuffer) || entry.bytes.byteLength < 64) {
      return memHit
        ? {
            bytes: memHit.bytes,
            contentType: memHit.contentType,
            engine: memHit.engine,
          }
        : null;
    }
    return {
      bytes: entry.bytes,
      contentType: entry.contentType || 'audio/mpeg',
      engine: entry.engine === 'gemini' ? 'gemini' : 'fallback',
    };
  } catch {
    return memHit
      ? {
          bytes: memHit.bytes,
          contentType: memHit.contentType,
          engine: memHit.engine,
        }
      : null;
  }
}

export async function saveCachedNeuralAudioEntry(
  key: string,
  bytes: ArrayBuffer,
  contentType: string,
  engine: 'gemini' | 'fallback'
): Promise<void> {
  if (!key || !(bytes instanceof ArrayBuffer) || bytes.byteLength < 64) {
    return;
  }
  const cloned = bytes.slice(0);
  memAudioCache.set(key, {
    key,
    bytes: cloned,
    contentType: contentType || 'audio/mpeg',
    engine,
    updatedAt: Date.now(),
  });
  if (!isIndexedDbUsable()) return;

  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) return;
    await runTx(STORES.AUDIO_CACHE, 'readwrite', (s) =>
      s.put({
        key,
        bytes: cloned,
        contentType: contentType || 'audio/mpeg',
        engine,
        updatedAt: Date.now(),
      } satisfies PersistedAudioCacheEntry)
    );

    const count = await runTx<number>(STORES.AUDIO_CACHE, 'readonly', (s) => s.count());
    if (count > MAX_INDEXEDDB_AUDIO_ENTRIES) {
      const toRemove = count - MAX_INDEXEDDB_AUDIO_ENTRIES;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORES.AUDIO_CACHE, 'readwrite');
          const index = tx.objectStore(STORES.AUDIO_CACHE).index('updatedAt');
          let removed = 0;
          const req = index.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor && removed < toRemove) {
              cursor.delete();
              removed++;
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  } catch {
    // Non-fatal IndexedDB quota or transient error
  }
}

export async function getOfflineAudioCacheCount(): Promise<number> {
  if (!isIndexedDbUsable()) return memAudioCache.size;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) return memAudioCache.size;
    return await runTx<number>(STORES.AUDIO_CACHE, 'readonly', (s) => s.count());
  } catch {
    return memAudioCache.size;
  }
}

export async function getCachedFontTtf(key: string): Promise<ArrayBuffer | null> {
  if (!key) return null;
  const memHit = memFonts.get(key);
  if (!isIndexedDbUsable()) {
    return memHit ? memHit.bytes.slice(0) : null;
  }
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.FONTS)) {
      return memHit ? memHit.bytes.slice(0) : null;
    }
    const entry = await runTx<PersistedFontCacheEntry | undefined>(
      STORES.FONTS,
      'readonly',
      (s) => s.get(key)
    );
    if (!entry || !(entry.bytes instanceof ArrayBuffer) || entry.bytes.byteLength < 1024) {
      return memHit ? memHit.bytes.slice(0) : null;
    }
    memFonts.set(key, entry);
    return entry.bytes.slice(0);
  } catch {
    return memHit ? memHit.bytes.slice(0) : null;
  }
}

export async function getGenericIdbRecord<T extends { key: string }>(
  storeName: (typeof CACHE_STORES)[keyof typeof CACHE_STORES],
  key: string
): Promise<T | null> {
  if (!key) return null;
  let memBucket = memGenericCaches.get(storeName);
  if (!memBucket) {
    memBucket = new Map<string, unknown>();
    memGenericCaches.set(storeName, memBucket);
  }
  const memHit = memBucket.get(key) as T | undefined;

  if (!isIndexedDbUsable()) {
    return memHit ?? null;
  }
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(storeName)) {
      return memHit ?? null;
    }
    const found = await runTx<T | undefined>(storeName, 'readonly', (s) => s.get(key));
    if (found) {
      memBucket.set(key, found);
      return found;
    }
    return memHit ?? null;
  } catch {
    return memHit ?? null;
  }
}

export async function putGenericIdbRecord<T extends { key: string; updatedAt: number }>(
  storeName: (typeof CACHE_STORES)[keyof typeof CACHE_STORES],
  record: T,
  maxEntries = 180
): Promise<void> {
  if (!record?.key) return;
  let memBucket = memGenericCaches.get(storeName);
  if (!memBucket) {
    memBucket = new Map<string, unknown>();
    memGenericCaches.set(storeName, memBucket);
  }
  memBucket.delete(record.key);
  memBucket.set(record.key, record);
  while (memBucket.size > maxEntries) {
    const oldest = memBucket.keys().next().value;
    if (!oldest) break;
    memBucket.delete(oldest);
  }

  if (!isIndexedDbUsable()) return;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(storeName)) return;
    await runTx(storeName, 'readwrite', (s) => s.put(record));

    const total = await runTx<number>(storeName, 'readonly', (s) => s.count());
    if (total > maxEntries) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          const idx = store.indexNames.contains('updatedAt') ? store.index('updatedAt') : null;
          let toDelete = total - maxEntries;
          const req = idx ? idx.openCursor() : store.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor || toDelete <= 0) return;
            cursor.delete();
            toDelete--;
            cursor.continue();
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  } catch {
    // Non-fatal IndexedDB quota or sandbox error; preserved in memGenericCaches
  }
}

export const VOICE_PROFILE_PREFS_IDB_KEY = '__bhashabook_voice_profile_prefs_v1__';

export interface PersistedVoicePreferences {
  key: string;
  personaId: string;
  personaName: string;
  pitch: number;
  rate: number;
  volume: number;
  studioCategory: 'teacher' | 'narrator' | 'energetic';
  studioTone: 'calm' | 'balanced' | 'teacher';
  voiceMode: 'neural' | 'system';
  selectedVoiceURI: string;
  updatedAt: number;
}

export async function savePersistedVoiceProfilePrefs(
  prefs: Omit<PersistedVoicePreferences, 'key' | 'updatedAt'>
): Promise<void> {
  const clampedRate = Number.isFinite(prefs.rate)
    ? Math.max(MIN_SPEECH_RATE, Math.min(MAX_SPEECH_RATE, prefs.rate))
    : 1.0;
  const clampedVol = Number.isFinite(prefs.volume)
    ? Math.max(0, Math.min(1, prefs.volume))
    : 1.0;
  await putGenericIdbRecord<PersistedVoicePreferences>(
    CACHE_STORES.SEARCH_CACHE,
    {
      key: VOICE_PROFILE_PREFS_IDB_KEY,
      personaId: (prefs.personaId || 'meera').trim() || 'meera',
      personaName: (prefs.personaName || 'Meera').trim() || 'Meera',
      pitch: 1.0,
      rate: clampedRate,
      volume: clampedVol,
      studioCategory: prefs.studioCategory || 'teacher',
      studioTone: prefs.studioTone || 'teacher',
      voiceMode: 'neural',
      selectedVoiceURI: '',
      updatedAt: Date.now(),
    },
    180
  );
}

export async function loadPersistedVoiceProfilePrefs(): Promise<PersistedVoicePreferences | null> {
  const found = await getGenericIdbRecord<PersistedVoicePreferences>(
    CACHE_STORES.SEARCH_CACHE,
    VOICE_PROFILE_PREFS_IDB_KEY
  );
  if (!found) return null;
  return {
    ...found,
    personaId: (found.personaId || 'meera').trim() || 'meera',
    personaName: (found.personaName || 'Meera').trim() || 'Meera',
    pitch: 1.0,
    rate: Number.isFinite(found.rate)
      ? Math.max(MIN_SPEECH_RATE, Math.min(MAX_SPEECH_RATE, found.rate))
      : 1.0,
    volume: Number.isFinite(found.volume) ? Math.max(0, Math.min(1, found.volume)) : 1.0,
    voiceMode: 'neural',
    selectedVoiceURI: '',
  };
}

export async function saveCachedFontTtf(
  key: string,
  bytes: ArrayBuffer,
  family: string,
  weight: number
): Promise<void> {
  if (!key || !(bytes instanceof ArrayBuffer) || bytes.byteLength < 1024) return;
  const cloned = bytes.slice(0);
  const entry: PersistedFontCacheEntry = {
    key,
    family,
    weight,
    bytes: cloned,
    updatedAt: Date.now(),
  };
  memFonts.set(key, entry);
  if (!isIndexedDbUsable()) return;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.FONTS)) return;
    await runTx(STORES.FONTS, 'readwrite', (s) => s.put(entry));
  } catch {
    // Non-fatal IndexedDB quota or transient error; kept in memFonts
  }
}

export interface BhashaBookBackupPayload {
  app: 'BhashaBook';
  version: number;
  exportedAt: string;
  progress: ReadingProgress[];
  bookmarks: BookmarkRecord[];
  vocabulary: VocabularyRecord[];
}

export async function exportBackupJson(): Promise<string> {
  const [progressMap, bookmarks, vocabulary] = await Promise.all([
    getAllProgress(),
    getAllBookmarks(),
    getAllVocabulary(),
  ]);

  const payload: BhashaBookBackupPayload = {
    app: 'BhashaBook',
    version: 1,
    exportedAt: new Date().toISOString(),
    progress: Object.values(progressMap),
    bookmarks,
    vocabulary,
  };

  return JSON.stringify(payload, null, 2);
}

export async function importBackupJson(jsonText: string): Promise<{
  progressCount: number;
  bookmarkCount: number;
  vocabularyCount: number;
}> {
  const parsed = JSON.parse(jsonText) as Partial<BhashaBookBackupPayload>;
  if (parsed.app !== 'BhashaBook') {
    throw new Error('Selected file is not a valid BhashaBook JSON backup.');
  }

  const progress = Array.isArray(parsed.progress) ? parsed.progress : [];
  const bookmarks = Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [];
  const vocabulary = Array.isArray(parsed.vocabulary) ? parsed.vocabulary : [];

  for (const p of progress) {
    if (p && typeof p.bookId === 'string') memProgress.set(p.bookId, p);
  }
  for (const b of bookmarks) {
    if (b && typeof b.id === 'string') memBookmarks.set(b.id, b);
  }
  for (const v of vocabulary) {
    if (v && typeof v.id === 'string') memVocab.set(v.id, v);
  }

  try {
    const db = await openMasterDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction([STORES.PROGRESS, STORES.BOOKMARKS, STORES.VOCABULARY], 'readwrite');
        const progStore = tx.objectStore(STORES.PROGRESS);
        const bmStore = tx.objectStore(STORES.BOOKMARKS);
        const vocabStore = tx.objectStore(STORES.VOCABULARY);

        for (const p of progress) {
          if (p && typeof p.bookId === 'string') progStore.put(p);
        }
        for (const b of bookmarks) {
          if (b && typeof b.id === 'string') bmStore.put(b);
        }
        for (const v of vocabulary) {
          if (v && typeof v.id === 'string') vocabStore.put(v);
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Memory backup still succeeded
  }

  return {
    progressCount: progress.length,
    bookmarkCount: bookmarks.length,
    vocabularyCount: vocabulary.length,
  };
}

const SEED_FLAG_KEY = 'bhashabook_seeded_v1';

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback === 'function') {
      (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(() => resolve(), { timeout: 120 });
    } else {
      setTimeout(resolve, 0);
    }
  });
}

export async function reconcileAndUpgradeStoredBooksInBackground(): Promise<boolean> {
  const existing = await getAllBooks();
  let changed = false;
  for (const book of existing) {
    await yieldToMainThread();
    try {
      let working = book;
      const isPlaceholderOnly = isDirectPrintPlaceholderBook(working);
      const hasMissingOrTinyBlob = !working.rawPdfBlob || working.rawPdfBlob.size < 64;
      const isLegacySynthetic =
        working.rawPdfBlob !== undefined &&
        working.rawPdfBlob.size >= 64 &&
        (await isLegacySyntheticBookPdf(working.rawPdfBlob));

      if (isPlaceholderOnly && (hasMissingOrTinyBlob || isLegacySynthetic) && working.sourceUrl) {
        if (working.rawPdfBlob) {
          working = { ...working, rawPdfBlob: undefined };
          await saveBook(working);
          changed = true;
        }
        continue;
      }

      const needsUpgrade = hasMissingOrTinyBlob || isLegacySynthetic;
      if (needsUpgrade && !isPlaceholderOnly) {
        working = ensureBookHasOriginalPdf({ ...working, rawPdfBlob: undefined });
        await saveBook(working);
        changed = true;
      }
      if (isBookMetadataIncomplete(working)) {
        const reconciled = await extractAndReconcileBookMetadata(working);
        if (reconciled.changed) {
          await saveBook(reconciled.book);
          changed = true;
        }
      }
    } catch {
      // Never let one corrupted cached book block starter library maintenance
    }
  }
  return changed;
}

export async function seedInitialBooksIfEmpty(): Promise<void> {
  const existing = await getAllBooks();
  if (existing.length > 0 || (!indexedDbBlocked && safeStorageGet(SEED_FLAG_KEY) === '1')) {
    return;
  }

  const gitanjaliChapters = [
    {
      index: 0,
      title: 'Song I — Thou Hast Made Me Endless',
      paragraphs: [
        'Thou hast made me endless, such is thy pleasure. This frail vessel thou emptiest again and again, and fillest it ever with fresh life.',
        'This little flute of a reed thou hast carried over hills and dales, and hast breathed through it melodies eternally new.',
        'At the immortal touch of thy hands my little heart loses its limits in joy and gives birth to utterance ineffable.',
        'Thy infinite gifts come to me only on these very small hands of mine. Ages pass, and still thou pourest, and still there is room to fill.',
      ],
    },
    {
      index: 1,
      title: 'Song XXXV — Where the Mind Is Without Fear',
      paragraphs: [
        'Where the mind is without fear and the head is held high; where knowledge is free; where the world has not been broken up into fragments by narrow domestic walls;',
        'Where words come out from the depth of truth; where tireless striving stretches its arms towards perfection;',
        'Where the clear stream of reason has not lost its way into the dreary desert sand of dead habit; where the mind is led forward by thee into ever-widening thought and action—',
        'Into that heaven of freedom, my Father, let my country awake.',
      ],
    },
    {
      index: 2,
      title: 'Song LX — On the Seashore of Endless Worlds',
      paragraphs: [
        'On the seashore of endless worlds children meet. The infinite sky is motionless overhead and the restless water is boisterous. On the seashore of endless worlds the children meet with shouts and dances.',
        'They build their houses with sand and they play with empty shells. With withered leaves they weave their boats and smilingly float them on the vast deep. Children have their play on the seashore of worlds.',
        'They know not how to swim, they know not how to cast nets. Pearl fishers dive for pearls, merchants sail in their ships, while children gather pebbles and scatter them again. They seek not for hidden treasures, they know not how to cast nets.',
      ],
    },
  ].map((ch, idx) => ({
    ...ch,
    wordCount: ch.paragraphs.join(' ').split(/\s+/).filter(Boolean).length,
    startPage: idx + 1,
    endPage: idx + 1,
  }));

  const meditationsChapters = [
    {
      index: 0,
      title: 'Book II — On Dawn and Duty',
      paragraphs: [
        'Begin the morning by saying to yourself: I shall meet with the busybody, the ungrateful, arrogant, deceitful, envious, unsocial. All these things happen to them by reason of their ignorance of what is good and evil.',
        'But I who have seen the nature of the good that it is beautiful, and of the bad that it is ugly, and the nature of him who does wrong, that it is akin to me, not only of the same blood or seed, but that it participates in the same intelligence and the same portion of the divinity, I can neither be injured by any of them, for no one can fix on me what is ugly, nor can I be angry with my kinsman, nor hate him.',
        'For we are made for cooperation, like feet, like hands, like eyelids, like the rows of the upper and lower teeth. To act against one another then is contrary to nature; and it is acting against one another to be vexed and to turn away.',
      ],
    },
    {
      index: 1,
      title: 'Book IV — The Inner Citadel',
      paragraphs: [
        'Men seek retreats for themselves, houses in the country, seashores, and mountains; and you too are wont to desire such things very much. But this is altogether a mark of the most common sort of men, for it is in your power whenever you shall choose to retire into yourself.',
        'For nowhere either with more quiet or more freedom from trouble does a man retire than into his own soul, particularly when he has within him such thoughts that by looking into them he is immediately in perfect tranquility.',
        'Constantly then give to yourself this retreat, and renew yourself; and let your principles be brief and fundamental, which, as soon as you shall recur to them, will be sufficient to cleanse the soul completely, and to send you back free from all discontent with the things to which you return.',
      ],
    },
  ].map((ch, idx) => ({
    ...ch,
    wordCount: ch.paragraphs.join(' ').split(/\s+/).filter(Boolean).length,
    startPage: idx + 1,
    endPage: idx + 1,
  }));

  const gitanjali: BookRecord = ensureBookHasOriginalPdf({
    id: 'seed-gitanjali-tagore',
    title: 'Gitanjali (Song Offerings)',
    author: 'Rabindranath Tagore',
    language: 'en',
    category: 'Indian Literature',
    format: 'pdf',
    coverSvgDataUrl: generateTypographicCoverSvg(
      'Gitanjali (Song Offerings)',
      'Rabindranath Tagore',
      'Indian Literature'
    ),
    chapters: gitanjaliChapters,
    totalWords: gitanjaliChapters.reduce((sum, c) => sum + c.wordCount, 0),
    createdAt: Date.now() - 2000,
  });

  const meditations: BookRecord = ensureBookHasOriginalPdf({
    id: 'seed-meditations-aurelius',
    title: 'Meditations (Selected Books)',
    author: 'Marcus Aurelius',
    language: 'en',
    category: 'Philosophy',
    format: 'pdf',
    coverSvgDataUrl: generateTypographicCoverSvg(
      'Meditations (Selected Books)',
      'Marcus Aurelius',
      'Philosophy'
    ),
    chapters: meditationsChapters,
    totalWords: meditationsChapters.reduce((sum, c) => sum + c.wordCount, 0),
    createdAt: Date.now() - 1000,
  });

  await saveBook(gitanjali);
  await saveBook(meditations);
  safeStorageSet(SEED_FLAG_KEY, '1');
}

export interface DbStorageCategoryStats {
  bookCount: number;
  booksTextBytes: number;
  booksPdfBytes: number;
  bookPdfDetails: Array<{ id: string; title: string; pdfBytes: number; hasTextChapters: boolean }>;
  translationEntries: number;
  translationBytes: number;
  audioClipCount: number;
  audioBytes: number;
  tempCacheEntries: number;
  tempCacheBytes: number;
}

function estimateRecordByteSize(value: unknown): number {
  if (!value || typeof value !== 'object') {
    return typeof value === 'string' ? value.length * 2 : 16;
  }
  const rec = value as Record<string, unknown>;
  let total = 0;
  if (rec.blob instanceof Blob) {
    total += rec.blob.size;
  }
  if (rec.bytes instanceof ArrayBuffer) {
    total += rec.bytes.byteLength;
  }
  if (rec.rawPdfBlob instanceof Blob) {
    total += rec.rawPdfBlob.size;
  }
  if (typeof rec.data === 'string') {
    total += rec.data.length * 2;
  } else if (rec.data && typeof rec.data === 'object') {
    try {
      total += JSON.stringify(rec.data).length * 2;
    } catch {
      total += 512;
    }
  }
  if (Array.isArray(rec.paragraphs)) {
    for (const p of rec.paragraphs) {
      total += typeof p === 'string' ? p.length * 2 : 32;
    }
  }
  if (typeof rec.text === 'string') {
    total += rec.text.length * 2;
  }
  return Math.max(64, total);
}

async function readAllStoreRecords<T = Record<string, unknown>>(storeName: string): Promise<T[]> {
  if (!isIndexedDbUsable()) return [];
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(storeName)) return [];
    const list = await runTx<T[]>(storeName, 'readonly', (s) => s.getAll());
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function getStorageCategoryStats(): Promise<DbStorageCategoryStats> {
  const [books, translations] = await Promise.all([getAllBooks(), getAllTranslatedCache()]);

  let booksTextBytes = 0;
  let booksPdfBytes = 0;
  const bookPdfDetails: DbStorageCategoryStats['bookPdfDetails'] = [];

  for (const b of books) {
    const pdfBytes = b.rawPdfBlob instanceof Blob ? b.rawPdfBlob.size : 0;
    const textBytes = Math.max(
      256,
      (b.chapters || []).reduce((acc, c) => acc + c.paragraphs.join('\n').length * 2, 0)
    );
    booksTextBytes += textBytes;
    booksPdfBytes += pdfBytes;
    if (pdfBytes > 0) {
      bookPdfDetails.push({
        id: b.id,
        title: b.title || 'Untitled Book',
        pdfBytes,
        hasTextChapters: Array.isArray(b.chapters) && b.chapters.some((ch) => (ch.paragraphs?.length || 0) > 0),
      });
    }
  }
  bookPdfDetails.sort((a, b) => b.pdfBytes - a.pdfBytes);

  const translationKeys = Object.keys(translations);
  let translationBytes = 0;
  for (const key of translationKeys) {
    for (const p of translations[key] || []) {
      translationBytes += (p?.length || 0) * 2;
    }
  }

  let audioClipCount = 0;
  let audioBytes = 0;
  if (isIndexedDbUsable()) {
    const audioRecords = await readAllStoreRecords<PersistedAudioCacheEntry>(STORES.AUDIO_CACHE);
    audioClipCount = audioRecords.length;
    for (const entry of audioRecords) {
      audioBytes += entry?.bytes instanceof ArrayBuffer ? entry.bytes.byteLength : 0;
    }
  } else {
    audioClipCount = memAudioCache.size;
    for (const entry of memAudioCache.values()) {
      audioBytes += entry.bytes?.byteLength || 0;
    }
  }

  let tempCacheEntries = 0;
  let tempCacheBytes = 0;
  const tempStores = [STORES.SEARCH_CACHE, STORES.PAGE_BITMAPS, STORES.OCR_CACHE] as const;

  for (const storeName of tempStores) {
    if (isIndexedDbUsable()) {
      const records = await readAllStoreRecords<Record<string, unknown>>(storeName);
      for (const rec of records) {
        if (storeName === STORES.SEARCH_CACHE && rec?.key === VOICE_PROFILE_PREFS_IDB_KEY) continue;
        tempCacheEntries++;
        tempCacheBytes += estimateRecordByteSize(rec);
      }
    } else {
      const bucket = memGenericCaches.get(storeName);
      if (bucket) {
        for (const [k, rec] of bucket.entries()) {
          if (storeName === STORES.SEARCH_CACHE && k === VOICE_PROFILE_PREFS_IDB_KEY) continue;
          tempCacheEntries++;
          tempCacheBytes += estimateRecordByteSize(rec);
        }
      }
    }
  }

  return {
    bookCount: books.length,
    booksTextBytes,
    booksPdfBytes,
    bookPdfDetails,
    translationEntries: translationKeys.length,
    translationBytes,
    audioClipCount,
    audioBytes,
    tempCacheEntries,
    tempCacheBytes,
  };
}

/**
 * Safely clears ONLY expendable temporary caches (search results, rendered page bitmap cache, OCR cache),
 * while strictly preserving original books, chapters, reading progress, bookmarks, vocabulary, translations,
 * cached audiobooks, and persisted voice preferences.
 */
export async function clearTemporaryCacheStores(): Promise<{ clearedEntries: number }> {
  let clearedEntries = 0;
  const savedVoicePrefs = await loadPersistedVoiceProfilePrefs();

  const tempStores = [STORES.SEARCH_CACHE, STORES.PAGE_BITMAPS, STORES.OCR_CACHE] as const;
  for (const storeName of tempStores) {
    const bucket = memGenericCaches.get(storeName);
    if (bucket) {
      for (const key of Array.from(bucket.keys())) {
        if (storeName === STORES.SEARCH_CACHE && key === VOICE_PROFILE_PREFS_IDB_KEY) continue;
        bucket.delete(key);
        clearedEntries++;
      }
    }

    if (isIndexedDbUsable()) {
      try {
        const db = await openMasterDb();
        if (db.objectStoreNames.contains(storeName)) {
          const existingCount = await runTx<number>(storeName, 'readonly', (s) => s.count());
          if (storeName === STORES.SEARCH_CACHE && savedVoicePrefs) {
            clearedEntries += Math.max(0, existingCount - 1);
          } else {
            clearedEntries += existingCount;
          }
          await runTx(storeName, 'readwrite', (s) => s.clear());
        }
      } catch {
        // ignore store clear errors
      }
    }
  }

  if (savedVoicePrefs) {
    await savePersistedVoiceProfilePrefs({
      personaId: savedVoicePrefs.personaId,
      personaName: savedVoicePrefs.personaName,
      pitch: savedVoicePrefs.pitch,
      rate: savedVoicePrefs.rate,
      volume: savedVoicePrefs.volume,
      studioCategory: savedVoicePrefs.studioCategory,
      studioTone: savedVoicePrefs.studioTone,
      voiceMode: savedVoicePrefs.voiceMode,
      selectedVoiceURI: savedVoicePrefs.selectedVoiceURI,
    });
  }

  return { clearedEntries };
}

export async function clearCachedAudioStore(): Promise<{ clearedClips: number }> {
  const previousCount = await getOfflineAudioCacheCount();
  memAudioCache.clear();
  if (isIndexedDbUsable()) {
    try {
      const db = await openMasterDb();
      if (db.objectStoreNames.contains(STORES.AUDIO_CACHE)) {
        await runTx(STORES.AUDIO_CACHE, 'readwrite', (s) => s.clear());
      }
    } catch {
      // ignore
    }
  }
  return { clearedClips: previousCount };
}

/**
 * Releases the large cached PDF binary blob for a specific book ONLY if extracted readable text
 * is already stored, freeing device space while keeping the book, chapters, bookmarks, and progress intact.
 */
export async function removeBookPdfBlobPreserveText(bookId: string): Promise<boolean> {
  if (!bookId) return false;
  const allBooks = await getAllBooks();
  const target = allBooks.find((b) => b.id === bookId);
  if (!target || !target.rawPdfBlob) return false;
  const hasChapters = Array.isArray(target.chapters) && target.chapters.some((c) => c.paragraphs.length > 0);
  if (!hasChapters) return false;
  const updated: BookRecord = {
    ...target,
    rawPdfBlob: undefined,
  };
  await saveBook(updated);
  return true;
}
