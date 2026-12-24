import {
  clearCachedAudioStore,
  clearTemporaryCacheStores,
  getStorageCategoryStats,
  removeBookPdfBlobPreserveText,
  type DbStorageCategoryStats,
} from './db';
import { safeStorage } from './safeStorage';

export interface StorageUsageReport extends DbStorageCategoryStats {
  browserQuotaBytes: number | null;
  browserUsageBytes: number | null;
  runtimeCacheNames: string[];
  totalTrackedAppBytes: number;
}

// Temporary runtime Cache API buckets safe to evict (never evict precached app shell or PDF.js workers!)
const SAFE_PRUNABLE_CACHE_NAMES = [
  'bhashabook-search-api-v1',
  'bhashabook-covers-v1',
  'bhashabook-tts-audio-v1',
];

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export async function inspectStorageUsage(): Promise<StorageUsageReport> {
  const dbStats = await getStorageCategoryStats();

  let browserQuotaBytes: number | null = null;
  let browserUsageBytes: number | null = null;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.estimate === 'function'
    ) {
      const est = await navigator.storage.estimate();
      browserQuotaBytes = typeof est.quota === 'number' ? est.quota : null;
      browserUsageBytes = typeof est.usage === 'number' ? est.usage : null;
    }
  } catch {
    // ignore storage estimate errors
  }

  let runtimeCacheNames: string[] = [];
  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const allKeys = await caches.keys();
      runtimeCacheNames = allKeys.filter((name) => SAFE_PRUNABLE_CACHE_NAMES.includes(name));
    }
  } catch {
    runtimeCacheNames = [];
  }

  const totalTrackedAppBytes =
    dbStats.booksTextBytes +
    dbStats.booksPdfBytes +
    dbStats.translationBytes +
    dbStats.audioBytes +
    dbStats.tempCacheBytes;

  return {
    ...dbStats,
    browserQuotaBytes,
    browserUsageBytes,
    runtimeCacheNames,
    totalTrackedAppBytes,
  };
}

/**
 * Safely cleans temporary caches (search cache, rendered page bitmap cache, OCR cache,
 * safeStorage world-search backup, and prunable non-essential CacheStorage buckets)
 * WITHOUT touching original books, reading progress, bookmarks, vocabulary, translations, or offline app shell.
 */
export async function clearTemporaryAppCaches(): Promise<{
  clearedIdbEntries: number;
  clearedRuntimeCaches: string[];
}> {
  const { clearedEntries } = await clearTemporaryCacheStores();

  try {
    safeStorage.removeItem('bhashabook_world_search_cache_v2');
  } catch {
    // ignore
  }

  const clearedRuntimeCaches: string[] = [];
  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const existing = await caches.keys();
      for (const cacheName of existing) {
        if (cacheName === 'bhashabook-search-api-v1' || cacheName === 'bhashabook-covers-v1') {
          const deleted = await caches.delete(cacheName);
          if (deleted) clearedRuntimeCaches.push(cacheName);
        }
      }
    }
  } catch {
    // ignore CacheStorage unavailability
  }

  return {
    clearedIdbEntries: clearedEntries,
    clearedRuntimeCaches,
  };
}

/**
 * Frees cached offline audio voice clips cleanly while keeping all original books & user data intact.
 */
export async function clearCachedVoiceClips(): Promise<{ clearedClips: number }> {
  const res = await clearCachedAudioStore();
  try {
    if (typeof caches !== 'undefined') {
      await caches.delete('bhashabook-tts-audio-v1');
    }
  } catch {
    // ignore
  }
  return res;
}

/**
 * Removes the raw PDF blob for an already-extracted book while keeping chapters, bookmarks,
 * vocabulary, and reading progress completely intact.
 */
export async function pruneBookPdfStorage(bookId: string): Promise<boolean> {
  return removeBookPdfBlobPreserveText(bookId);
}
