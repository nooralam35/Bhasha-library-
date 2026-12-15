import { detectDirectBookUrl, normalizeSearchText } from './searchRelevance';

export const SEARCH_HISTORY_STORAGE_KEY = 'bhashabook_world_search_history_v1';
export const MAX_SEARCH_HISTORY_ITEMS = 15;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

let inMemoryHistoryFallback: string[] = [];

function resolveBrowserStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeHistoryList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalizedDisplay = item.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalizedDisplay || normalizedDisplay.length > 160) continue;
    if (detectDirectBookUrl(normalizedDisplay)) continue;

    const dedupKey = normalizeSearchText(normalizedDisplay) || normalizedDisplay.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    cleaned.push(normalizedDisplay);
    if (cleaned.length >= MAX_SEARCH_HISTORY_ITEMS) break;
  }

  return cleaned;
}

function writeHistoryList(list: string[], customStorage?: StorageLike): string[] {
  const sanitized = sanitizeHistoryList(list);
  inMemoryHistoryFallback = sanitized;
  const storage = resolveBrowserStorage(customStorage);
  if (storage) {
    try {
      if (sanitized.length === 0) {
        storage.removeItem(SEARCH_HISTORY_STORAGE_KEY);
      } else {
        storage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(sanitized));
      }
    } catch {
      // Ignore quota / security errors; in-memory fallback remains accurate
    }
  }
  return sanitized;
}

export function getSearchHistory(customStorage?: StorageLike): string[] {
  const storage = resolveBrowserStorage(customStorage);
  if (!storage) {
    return [...inMemoryHistoryFallback];
  }
  try {
    const raw = storage.getItem(SEARCH_HISTORY_STORAGE_KEY);
    if (!raw) return customStorage ? [] : [...inMemoryHistoryFallback];
    const parsed = JSON.parse(raw) as unknown;
    const sanitized = sanitizeHistoryList(parsed);
    if (!customStorage) {
      inMemoryHistoryFallback = sanitized;
    }
    return sanitized;
  } catch {
    return customStorage ? [] : [...inMemoryHistoryFallback];
  }
}

export function saveSearchHistoryQuery(
  rawQuery: string,
  customStorage?: StorageLike
): string[] {
  const trimmed = (rawQuery || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length < 2 || trimmed.length > 160) {
    return getSearchHistory(customStorage);
  }
  if (detectDirectBookUrl(trimmed)) {
    return getSearchHistory(customStorage);
  }

  const current = getSearchHistory(customStorage);
  const targetKey = normalizeSearchText(trimmed) || trimmed.toLowerCase();
  const filtered = current.filter((item) => {
    const itemKey = normalizeSearchText(item) || item.toLowerCase();
    return itemKey !== targetKey;
  });

  return writeHistoryList([trimmed, ...filtered].slice(0, MAX_SEARCH_HISTORY_ITEMS), customStorage);
}

export function getSearchHistorySuggestions(
  inputQuery = '',
  customStorage?: StorageLike
): string[] {
  const history = getSearchHistory(customStorage);
  const nq = normalizeSearchText(inputQuery);
  if (!nq) return history;

  const startsWith: string[] = [];
  const contains: string[] = [];

  for (const item of history) {
    const normItem = normalizeSearchText(item);
    if (!normItem) continue;
    if (normItem.startsWith(nq)) {
      startsWith.push(item);
    } else if (normItem.includes(nq)) {
      contains.push(item);
    }
  }

  return [...startsWith, ...contains];
}

export function removeSearchHistoryEntry(
  entryToRemove: string,
  customStorage?: StorageLike
): string[] {
  const targetKey =
    normalizeSearchText(entryToRemove) || (entryToRemove || '').trim().toLowerCase();
  if (!targetKey) return getSearchHistory(customStorage);

  const current = getSearchHistory(customStorage);
  const updated = current.filter((item) => {
    const itemKey = normalizeSearchText(item) || item.toLowerCase();
    return itemKey !== targetKey && item !== entryToRemove;
  });

  return writeHistoryList(updated, customStorage);
}

export function clearSearchHistory(customStorage?: StorageLike): string[] {
  inMemoryHistoryFallback = [];
  const storage = resolveBrowserStorage(customStorage);
  if (storage) {
    try {
      storage.removeItem(SEARCH_HISTORY_STORAGE_KEY);
    } catch {
      // Ignore restricted storage errors
    }
  }
  return [];
}
