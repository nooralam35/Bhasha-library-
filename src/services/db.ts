import { generateTypographicCoverSvg } from './coverCropper';
import {
  extractAndReconcileBookMetadata,
  isBookMetadataIncomplete,
  isDirectPrintPlaceholderBook,
} from './documentMetadata';
import { ensureBookHasOriginalPdf } from './parsers';
import { isLegacySyntheticBookPdf } from './pdfExporter';
import type {
  BookmarkRecord,
  BookRecord,
  ReadingProgress,
  VocabularyRecord,
} from '../types';

const DB_NAME = 'BhashaBook_Master_DB';
const DB_VERSION = 3;

const STORES = {
  BOOKS: 'books',
  PROGRESS: 'progress',
  BOOKMARKS: 'bookmarks',
  VOCABULARY: 'vocabulary',
  TRANSLATIONS: 'translations',
  AUDIO_CACHE: 'audio_cache',
} as const;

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

let dbPromise: Promise<IDBDatabase> | null = null;

function openMasterDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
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
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open BhashaBook_Master_DB'));
    };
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
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = operation(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function getAllBooks(): Promise<BookRecord[]> {
  const books = await runTx<BookRecord[]>(STORES.BOOKS, 'readonly', (s) => s.getAll());
  return books.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getBookById(id: string): Promise<BookRecord | undefined> {
  return runTx<BookRecord | undefined>(STORES.BOOKS, 'readonly', (s) => s.get(id));
}

export async function saveBook(book: BookRecord): Promise<void> {
  const sanitizedBook: BookRecord =
    book.rawPdfBlob && book.rawPdfBlob.size < 64
      ? { ...book, rawPdfBlob: undefined }
      : book;
  try {
    await runTx(STORES.BOOKS, 'readwrite', (s) => s.put(sanitizedBook));
  } catch (err) {
    if (
      sanitizedBook.rawPdfBlob &&
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
    ) {
      const compact: BookRecord = { ...sanitizedBook, rawPdfBlob: undefined };
      await runTx(STORES.BOOKS, 'readwrite', (s) => s.put(compact));
      return;
    }
    throw err;
  }
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = await openMasterDb();
  const stores: string[] = [STORES.BOOKS, STORES.PROGRESS, STORES.BOOKMARKS];
  if (db.objectStoreNames.contains(STORES.TRANSLATIONS)) {
    stores.push(STORES.TRANSLATIONS);
  }
  await new Promise<void>((resolve, reject) => {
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
  });
}

export async function getAllProgress(): Promise<Record<string, ReadingProgress>> {
  const list = await runTx<ReadingProgress[]>(STORES.PROGRESS, 'readonly', (s) => s.getAll());
  const map: Record<string, ReadingProgress> = {};
  for (const item of list) {
    map[item.bookId] = item;
  }
  return map;
}

export async function saveProgress(progress: ReadingProgress): Promise<void> {
  await runTx(STORES.PROGRESS, 'readwrite', (s) => s.put(progress));
}

export async function getAllBookmarks(): Promise<BookmarkRecord[]> {
  const list = await runTx<BookmarkRecord[]>(STORES.BOOKMARKS, 'readonly', (s) => s.getAll());
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveBookmark(bookmark: BookmarkRecord): Promise<void> {
  await runTx(STORES.BOOKMARKS, 'readwrite', (s) => s.put(bookmark));
}

export async function deleteBookmark(id: string): Promise<void> {
  await runTx(STORES.BOOKMARKS, 'readwrite', (s) => s.delete(id));
}

export async function getAllVocabulary(): Promise<VocabularyRecord[]> {
  const list = await runTx<VocabularyRecord[]>(STORES.VOCABULARY, 'readonly', (s) => s.getAll());
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveVocabulary(item: VocabularyRecord): Promise<void> {
  await runTx(STORES.VOCABULARY, 'readwrite', (s) => s.put(item));
}

export async function toggleVocabularyMastered(id: string): Promise<VocabularyRecord | undefined> {
  const existing = await runTx<VocabularyRecord | undefined>(STORES.VOCABULARY, 'readonly', (s) => s.get(id));
  if (!existing) return undefined;
  const updated: VocabularyRecord = { ...existing, mastered: !existing.mastered };
  await saveVocabulary(updated);
  return updated;
}

export async function deleteVocabulary(id: string): Promise<void> {
  await runTx(STORES.VOCABULARY, 'readwrite', (s) => s.delete(id));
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
      }
    }
    return map;
  } catch {
    return {};
  }
}

export async function saveTranslatedCacheEntry(
  key: string,
  bookId: string,
  paragraphs: string[]
): Promise<void> {
  if (!key || !Array.isArray(paragraphs) || paragraphs.length === 0) return;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.TRANSLATIONS)) return;
    await runTx(STORES.TRANSLATIONS, 'readwrite', (s) =>
      s.put({
        key,
        bookId,
        paragraphs,
        updatedAt: Date.now(),
      } satisfies PersistedTranslationEntry)
    );
  } catch {
    // Non-fatal quota or transient IndexedDB write failure
  }
}

export async function saveTranslatedCacheBatch(
  entries: Array<{ key: string; bookId: string; paragraphs: string[] }>
): Promise<void> {
  if (!entries || entries.length === 0) return;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.TRANSLATIONS)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORES.TRANSLATIONS, 'readwrite');
      const store = tx.objectStore(STORES.TRANSLATIONS);
      const now = Date.now();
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
    });
  } catch {
    // Non-fatal
  }
}

const MAX_INDEXEDDB_AUDIO_ENTRIES = 450;

export async function getCachedNeuralAudioEntry(
  key: string
): Promise<{ bytes: ArrayBuffer; contentType: string; engine: 'gemini' | 'fallback' } | null> {
  if (!key || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) return null;
    const entry = await runTx<PersistedAudioCacheEntry | undefined>(
      STORES.AUDIO_CACHE,
      'readonly',
      (s) => s.get(key)
    );
    if (!entry || !(entry.bytes instanceof ArrayBuffer) || entry.bytes.byteLength < 64) {
      return null;
    }
    return {
      bytes: entry.bytes,
      contentType: entry.contentType || 'audio/mpeg',
      engine: entry.engine === 'gemini' ? 'gemini' : 'fallback',
    };
  } catch {
    return null;
  }
}

export async function saveCachedNeuralAudioEntry(
  key: string,
  bytes: ArrayBuffer,
  contentType: string,
  engine: 'gemini' | 'fallback'
): Promise<void> {
  if (!key || !(bytes instanceof ArrayBuffer) || bytes.byteLength < 64 || typeof indexedDB === 'undefined') {
    return;
  }
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) return;
    await runTx(STORES.AUDIO_CACHE, 'readwrite', (s) =>
      s.put({
        key,
        bytes: bytes.slice(0),
        contentType: contentType || 'audio/mpeg',
        engine,
        updatedAt: Date.now(),
      } satisfies PersistedAudioCacheEntry)
    );

    const count = await runTx<number>(STORES.AUDIO_CACHE, 'readonly', (s) => s.count());
    if (count > MAX_INDEXEDDB_AUDIO_ENTRIES) {
      const toRemove = count - MAX_INDEXEDDB_AUDIO_ENTRIES;
      await new Promise<void>((resolve) => {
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
      });
    }
  } catch {
    // Non-fatal IndexedDB quota or transient error
  }
}

export async function getOfflineAudioCacheCount(): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;
  try {
    const db = await openMasterDb();
    if (!db.objectStoreNames.contains(STORES.AUDIO_CACHE)) return 0;
    return await runTx<number>(STORES.AUDIO_CACHE, 'readonly', (s) => s.count());
  } catch {
    return 0;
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

  const db = await openMasterDb();
  await new Promise<void>((resolve, reject) => {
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
  });

  return {
    progressCount: progress.length,
    bookmarkCount: bookmarks.length,
    vocabularyCount: vocabulary.length,
  };
}

const SEED_FLAG_KEY = 'bhashabook_seeded_v1';

export async function seedInitialBooksIfEmpty(): Promise<void> {
  const existing = await getAllBooks();
  for (const book of existing) {
    let working = book;
    const isPlaceholderOnly = isDirectPrintPlaceholderBook(working);
    const hasMissingOrTinyBlob = !working.rawPdfBlob || working.rawPdfBlob.size < 64;
    const isLegacySynthetic =
      working.rawPdfBlob !== undefined &&
      working.rawPdfBlob.size >= 64 &&
      (await isLegacySyntheticBookPdf(working.rawPdfBlob));

    if (isPlaceholderOnly && (hasMissingOrTinyBlob || isLegacySynthetic) && working.sourceUrl) {
      // Never synthesize a fake 1-sentence stub PDF for quota-stripped direct print scans
      if (working.rawPdfBlob) {
        working = { ...working, rawPdfBlob: undefined };
        await saveBook(working);
      }
      continue;
    }

    const needsUpgrade = hasMissingOrTinyBlob || isLegacySynthetic;
    if (needsUpgrade && !isPlaceholderOnly) {
      working = ensureBookHasOriginalPdf({ ...working, rawPdfBlob: undefined });
      await saveBook(working);
    }
    if (isBookMetadataIncomplete(working)) {
      const reconciled = await extractAndReconcileBookMetadata(working);
      if (reconciled.changed) {
        await saveBook(reconciled.book);
      }
    }
  }

  if (existing.length > 0 || localStorage.getItem(SEED_FLAG_KEY) === '1') {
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
  localStorage.setItem(SEED_FLAG_KEY, '1');
}
