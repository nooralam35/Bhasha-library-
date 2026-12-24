import { CACHE_STORES, getGenericIdbRecord, putGenericIdbRecord } from './db';
import { safeStorage } from './safeStorage';

/**
 * High-speed generic in-memory O(1) LRU cache with optional per-entry TTL.
 */
export class MemoryLruCache<V> {
  private readonly store = new Map<string, { value: V; updatedAt: number; expiresAt?: number }>();
  private readonly maxEntries: number;
  private readonly onEvict?: (key: string, value: V) => void;

  constructor(maxEntries = 100, onEvict?: (key: string, value: V) => void) {
    this.maxEntries = Math.max(1, maxEntries);
    this.onEvict = onEvict;
  }

  get(key: string): V | null {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (hit.expiresAt !== undefined && Date.now() > hit.expiresAt) {
      this.store.delete(key);
      this.onEvict?.(key, hit.value);
      return null;
    }
    this.store.delete(key);
    this.store.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V, ttlMs?: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    const now = Date.now();
    this.store.set(key, {
      value,
      updatedAt: now,
      expiresAt: ttlMs && ttlMs > 0 ? now + ttlMs : undefined,
    });
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (!oldestKey) break;
      const evicted = this.store.get(oldestKey);
      this.store.delete(oldestKey);
      if (evicted) {
        this.onEvict?.(oldestKey, evicted.value);
      }
    }
  }

  delete(key: string): void {
    const existing = this.store.get(key);
    if (existing) {
      this.store.delete(key);
      this.onEvict?.(key, existing.value);
    }
  }

  clear(): void {
    for (const [k, entry] of Array.from(this.store.entries())) {
      this.store.delete(k);
      this.onEvict?.(k, entry.value);
    }
  }

  get size(): number {
    return this.store.size;
  }
}

export interface PersistentLayerAdapter<T> {
  get: (key: string) => Promise<{ data: T; expiresAt?: number } | null>;
  getSync?: (key: string) => { data: T; expiresAt?: number } | null;
  set: (key: string, data: T, expiresAt?: number) => Promise<void>;
}

/**
 * Multi-layer cache (Layer 1: instantaneous Memory LRU, Layer 2: persistent IndexedDB / fallback).
 * Always promotes L2 hits directly into L1 so repeat lookups settle in <0.1ms.
 */
export class MultiLayerCache<T> {
  readonly memory: MemoryLruCache<T>;
  private readonly l2: PersistentLayerAdapter<T>;
  private readonly defaultTtlMs?: number;

  constructor(options: {
    maxMemoryEntries?: number;
    defaultTtlMs?: number;
    l2: PersistentLayerAdapter<T>;
    onEvictMemory?: (key: string, value: T) => void;
  }) {
    this.memory = new MemoryLruCache<T>(options.maxMemoryEntries ?? 80, options.onEvictMemory);
    this.defaultTtlMs = options.defaultTtlMs;
    this.l2 = options.l2;
  }

  getSync(key: string): T | null {
    const l1 = this.memory.get(key);
    if (l1 !== null) return l1;
    if (typeof this.l2.getSync === 'function') {
      try {
        const l2Sync = this.l2.getSync(key);
        if (!l2Sync) return null;
        if (l2Sync.expiresAt !== undefined && Date.now() > l2Sync.expiresAt) {
          return null;
        }
        const remainingTtl =
          l2Sync.expiresAt !== undefined ? Math.max(1000, l2Sync.expiresAt - Date.now()) : this.defaultTtlMs;
        this.memory.set(key, l2Sync.data, remainingTtl);
        return l2Sync.data;
      } catch {
        return null;
      }
    }
    return null;
  }

  async get(key: string): Promise<T | null> {
    const l1 = this.memory.get(key);
    if (l1 !== null) return l1;

    try {
      const l2Record = await this.l2.get(key);
      if (!l2Record) return null;
      if (l2Record.expiresAt !== undefined && Date.now() > l2Record.expiresAt) {
        return null;
      }
      const remainingTtl =
        l2Record.expiresAt !== undefined ? Math.max(1000, l2Record.expiresAt - Date.now()) : this.defaultTtlMs;
      this.memory.set(key, l2Record.data, remainingTtl);
      return l2Record.data;
    } catch {
      return null;
    }
  }

  /**
   * Returns cached L1/L2 value even if its online freshness TTL expired — used when offline
   * or when slow-network upstream calls fail so previously viewed results remain usable.
   */
  async getOfflineStale(key: string): Promise<T | null> {
    const l1 = this.memory.get(key);
    if (l1 !== null) return l1;
    try {
      const l2Record = await this.l2.get(key);
      if (!l2Record) return null;
      this.memory.set(key, l2Record.data, this.defaultTtlMs);
      return l2Record.data;
    } catch {
      return null;
    }
  }

  async set(key: string, value: T, ttlMs = this.defaultTtlMs): Promise<void> {
    this.memory.set(key, value, ttlMs);
    const expiresAt = ttlMs && ttlMs > 0 ? Date.now() + ttlMs : undefined;
    try {
      await this.l2.set(key, value, expiresAt);
    } catch {
      // L1 memory remains valid even if L2 storage is restricted or full
    }
  }
}

// Fast deterministic Blob fingerprint (size + 128B head & tail FNV-1a hash) surviving page reloads
const blobFingerprintMemo = new WeakMap<Blob, string>();

export async function computeBlobFingerprint(blob: Blob): Promise<string> {
  const existing = blobFingerprintMemo.get(blob);
  if (existing) return existing;

  let hash = 2166136261;
  const mixBytes = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) {
      hash ^= bytes[i];
      hash = Math.imul(hash, 16777619);
    }
  };

  try {
    const headLen = Math.min(128, blob.size);
    const headBuf = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
    mixBytes(headBuf);
    if (blob.size > 256) {
      const tailBuf = new Uint8Array(await blob.slice(blob.size - 128, blob.size).arrayBuffer());
      mixBytes(tailBuf);
    }
  } catch {
    // fallback to size-only signature
  }

  const fp = `${blob.size.toString(36)}:${(hash >>> 0).toString(36)}`;
  blobFingerprintMemo.set(blob, fp);
  return fp;
}

// 1. Search Results Multi-Layer Cache (L1 Memory LRU + L2 IndexedDB / SafeStorage fallback)
interface IdSearchRecord<T> {
  key: string;
  data: T;
  updatedAt: number;
  expiresAt?: number;
}

const SEARCH_CACHE_SAFESTORAGE_KEY = 'bhashabook_world_search_cache_v2';
const MAX_SAFESTORAGE_SEARCH_ENTRIES = 24;

function compactSearchRecordForSafeStorage<T>(data: T): T {
  if (!data || typeof data !== 'object') return data;
  const candidate = data as Record<string, unknown>;
  if (!Array.isArray(candidate.results) || candidate.results.length <= 24) {
    return data;
  }
  return {
    ...candidate,
    results: candidate.results.slice(0, 24),
  } as T;
}

export function createSearchMultiLayerCache<T>(
  ttlMs = 300_000,
  safeStorageKey = SEARCH_CACHE_SAFESTORAGE_KEY
): MultiLayerCache<T> {
  const readSafeStorageMap = (): Record<string, IdSearchRecord<T>> => {
    try {
      const parsed = safeStorage.getJson<Record<string, IdSearchRecord<T>>>(safeStorageKey, {});
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };

  const writeSafeStorageEntry = (key: string, data: T, expiresAt?: number) => {
    try {
      const current = readSafeStorageMap();
      const now = Date.now();
      const freshEntries = Object.entries(current).filter(
        ([k, rec]) =>
          k !== key &&
          rec &&
          typeof rec === 'object' &&
          (rec.expiresAt === undefined || rec.expiresAt > now)
      );
      freshEntries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
      const compactData = compactSearchRecordForSafeStorage(data);
      const bounded: Record<string, IdSearchRecord<T>> = {
        [key]: { key, data: compactData, updatedAt: now, expiresAt },
      };
      for (const [k, rec] of freshEntries.slice(0, MAX_SAFESTORAGE_SEARCH_ENTRIES - 1)) {
        bounded[k] = rec;
      }
      safeStorage.setJson(safeStorageKey, bounded);
    } catch {
      // Never throw under sandboxed iframe restrictions or full storage quota
    }
  };

  return new MultiLayerCache<T>({
    maxMemoryEntries: 80,
    defaultTtlMs: ttlMs,
    l2: {
      getSync(key) {
        const safeMap = readSafeStorageMap();
        const fallbackRec = safeMap[key];
        if (!fallbackRec) return null;
        return { data: fallbackRec.data, expiresAt: fallbackRec.expiresAt };
      },
      async get(key) {
        try {
          const rec = await getGenericIdbRecord<IdSearchRecord<T>>(CACHE_STORES.SEARCH_CACHE, key);
          if (rec) return { data: rec.data, expiresAt: rec.expiresAt };
        } catch {
          // Fall back to SafeStorage (localStorage -> Memory Map)
        }
        const safeMap = readSafeStorageMap();
        const fallbackRec = safeMap[key];
        if (!fallbackRec) return null;
        return { data: fallbackRec.data, expiresAt: fallbackRec.expiresAt };
      },
      async set(key, data, expiresAt) {
        writeSafeStorageEntry(key, data, expiresAt);
        try {
          await putGenericIdbRecord<IdSearchRecord<T>>(
            CACHE_STORES.SEARCH_CACHE,
            { key, data, updatedAt: Date.now(), expiresAt },
            80
          );
        } catch {
          // SafeStorage + L1 memory remain intact even when IndexedDB is blocked
        }
      },
    },
  });
}

// 2. OCR Text Multi-Layer Cache (L1 Memory LRU + L2 IndexedDB)
interface IdOcrRecord<T> {
  key: string;
  items: T;
  updatedAt: number;
}

const ocrLruCache = new MultiLayerCache<unknown[]>({
  maxMemoryEntries: 120,
  defaultTtlMs: 7 * 24 * 60 * 60 * 1000,
  l2: {
    async get(key) {
      const rec = await getGenericIdbRecord<IdOcrRecord<unknown[]>>(CACHE_STORES.OCR_CACHE, key);
      return rec && Array.isArray(rec.items) ? { data: rec.items } : null;
    },
    async set(key, items) {
      await putGenericIdbRecord<IdOcrRecord<unknown[]>>(
        CACHE_STORES.OCR_CACHE,
        { key, items, updatedAt: Date.now() },
        240
      );
    },
  },
});

export function buildOcrCacheKey(
  imageSignature: string,
  sourceLang: string,
  targetLang: string,
  mode: string,
  simpleOutput: boolean
): string {
  return `ocr::${imageSignature}::${sourceLang || 'auto'}::${targetLang}::${mode}::${simpleOutput ? '1' : '0'}::v3`;
}

export function buildBlobScanOcrCacheKey(
  blobFingerprint: string,
  pageNumber: number,
  sourceLang: string,
  targetLang: string,
  mode: string,
  keepTechTerms: boolean,
  simpleOutput: boolean
): string {
  return `scan-blob-v4::${blobFingerprint}::p${Math.max(1, Math.round(pageNumber))}::${
    sourceLang || 'auto'
  }::${targetLang}::${mode}::${keepTechTerms ? '1' : '0'}::${simpleOutput ? '1' : '0'}`;
}

export function getSyncCachedOcrResult<T>(key: string): T[] | null {
  return ocrLruCache.getSync(key) as T[] | null;
}

export async function getCachedOcrResult<T>(key: string): Promise<T[] | null> {
  return (await ocrLruCache.get(key)) as T[] | null;
}

export async function setCachedOcrResult<T>(key: string, items: T[]): Promise<void> {
  if (!key || !Array.isArray(items) || items.length === 0) return;
  await ocrLruCache.set(key, items);
}

// 3. Rendered PDF Page Bitmap L2 Persistent Store (hydrated on miss into pdfPageCache L1 Canvas LRU)
export interface PersistedPageBitmapRecord {
  key: string;
  blob: Blob;
  width: number;
  height: number;
  logicalWidth: number;
  pageNumber: number;
  zoomKey: string;
  isBlankPage?: boolean;
  updatedAt: number;
}

export async function getPersistedPageBitmapRecord(
  key: string
): Promise<PersistedPageBitmapRecord | null> {
  const rec = await getGenericIdbRecord<PersistedPageBitmapRecord>(CACHE_STORES.PAGE_BITMAPS, key);
  if (!rec || !(rec.blob instanceof Blob) || rec.blob.size < 32) return null;
  return rec;
}

export async function savePersistedPageBitmapRecord(
  record: PersistedPageBitmapRecord
): Promise<void> {
  if (!record?.key || !(record.blob instanceof Blob) || record.blob.size < 32) return;
  await putGenericIdbRecord<PersistedPageBitmapRecord>(
    CACHE_STORES.PAGE_BITMAPS,
    record,
    90
  );
}

// 4. Translation Chunk L2 IndexedDB Bridge (backing translator.ts fast L1 Memory LRU)
interface IdTranslationChunkRecord {
  key: string;
  bookId: string;
  paragraphs: string[];
  updatedAt: number;
}

export async function getPersistedTranslationChunk(key: string): Promise<string | null> {
  const rec = await getGenericIdbRecord<IdTranslationChunkRecord>(CACHE_STORES.TRANSLATIONS, key);
  if (!rec || !Array.isArray(rec.paragraphs) || typeof rec.paragraphs[0] !== 'string') return null;
  return rec.paragraphs[0];
}

export async function savePersistedTranslationChunk(key: string, translated: string): Promise<void> {
  if (!key || !translated) return;
  await putGenericIdbRecord<IdTranslationChunkRecord>(
    CACHE_STORES.TRANSLATIONS,
    {
      key,
      bookId: '__chunk__',
      paragraphs: [translated],
      updatedAt: Date.now(),
    },
    600
  );
}
