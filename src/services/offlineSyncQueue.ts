import { safeStorage } from './safeStorage';

export type SyncTaskKind = 'progress' | 'library' | 'translation' | 'pro';

export interface PendingSyncItem<TPayload = unknown> {
  entityKey: string;
  kind: SyncTaskKind;
  userId: string;
  payloadHash: string;
  payload: TPayload;
  queuedAt: number;
  attempts: number;
  lastError?: string;
}

export interface SyncQueueFlushHandlers {
  progress?: (userId: string, payload: unknown) => Promise<void>;
  library?: (userId: string, payload: unknown) => Promise<void>;
  translation?: (userId: string, payload: unknown) => Promise<void>;
  pro?: (userId: string, payload: unknown) => Promise<void>;
}

const QUEUE_STORAGE_KEY = 'bhashabook_offline_sync_queue_v1';
const DIGEST_STORAGE_KEY = 'bhashabook_synced_digests_v1';
const MAX_QUEUE_ITEMS = 120;
const MAX_DIGEST_ENTRIES = 250;

const listeners = new Set<() => void>();
let flushInProgress = false;

export function computePayloadDigest(value: unknown): string {
  const json = stableStringify(value);
  let hash = 2166136261;
  for (let i = 0; i < json.length; i++) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${json.length}:${(hash >>> 0).toString(16)}`;
}

function stableStringify(val: unknown): string {
  if (val === null || val === undefined) return String(val);
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map((item) => stableStringify(item)).join(',')}]`;
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

function readQueue(): PendingSyncItem[] {
  const raw = safeStorage.getJson<PendingSyncItem[]>(QUEUE_STORAGE_KEY, []);
  return Array.isArray(raw) ? raw.filter((item) => item && typeof item.entityKey === 'string') : [];
}

function writeQueue(items: PendingSyncItem[]): void {
  const bounded = items
    .slice()
    .sort((a, b) => b.queuedAt - a.queuedAt)
    .slice(0, MAX_QUEUE_ITEMS);
  safeStorage.setJson(QUEUE_STORAGE_KEY, bounded);
  notifyQueueListeners();
}

function readDigestMap(): Record<string, string> {
  const raw = safeStorage.getJson<Record<string, string>>(DIGEST_STORAGE_KEY, {});
  return raw && typeof raw === 'object' ? raw : {};
}

function writeDigestMap(map: Record<string, string>): void {
  const keys = Object.keys(map);
  if (keys.length > MAX_DIGEST_ENTRIES) {
    const trimmed: Record<string, string> = {};
    for (const k of keys.slice(keys.length - MAX_DIGEST_ENTRIES)) {
      trimmed[k] = map[k];
    }
    safeStorage.setJson(DIGEST_STORAGE_KEY, trimmed);
    return;
  }
  safeStorage.setJson(DIGEST_STORAGE_KEY, map);
}

function notifyQueueListeners(): void {
  for (const l of listeners) {
    try {
      l();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeSyncQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPendingSyncItems(userId?: string): PendingSyncItem[] {
  const all = readQueue();
  return userId ? all.filter((i) => i.userId === userId) : all;
}

export function getPendingSyncCount(userId?: string): number {
  return getPendingSyncItems(userId).length;
}

export function isSyncFlushActive(): boolean {
  return flushInProgress;
}

/**
 * Checks whether a payload matches the last confirmed cloud sync digest
 * so unchanged state never triggers duplicate network writes.
 */
export function hasMatchingSyncedDigest(entityKey: string, payload: unknown): boolean {
  const digests = readDigestMap();
  const nextDigest = computePayloadDigest(payload);
  return digests[entityKey] === nextDigest;
}

export function recordSyncedDigest(entityKey: string, payload: unknown): void {
  const digests = readDigestMap();
  digests[entityKey] = computePayloadDigest(payload);
  writeDigestMap(digests);
}

export function clearSyncedDigestsForUser(userId?: string): void {
  if (!userId) {
    safeStorage.removeItem(DIGEST_STORAGE_KEY);
    return;
  }
  const digests = readDigestMap();
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(digests)) {
    if (!key.startsWith(`${userId}::`)) {
      next[key] = value;
    }
  }
  writeDigestMap(next);
}

/**
 * Enqueues or updates a pending cloud mutation, deduplicating by entityKey
 * and skipping if the exact same digest is already synced.
 */
export function enqueueSyncTask<TPayload>(params: {
  entityKey: string;
  kind: SyncTaskKind;
  userId: string;
  payload: TPayload;
  force?: boolean;
}): { queued: boolean; deduplicated: boolean } {
  const payloadHash = computePayloadDigest(params.payload);
  if (!params.force && hasMatchingSyncedDigest(params.entityKey, params.payload)) {
    return { queued: false, deduplicated: true };
  }

  const queue = readQueue();
  const existingIdx = queue.findIndex(
    (item) => item.entityKey === params.entityKey && item.userId === params.userId
  );

  if (existingIdx >= 0) {
    const existing = queue[existingIdx];
    if (!params.force && existing.payloadHash === payloadHash) {
      return { queued: true, deduplicated: true };
    }
    queue[existingIdx] = {
      ...existing,
      kind: params.kind,
      payloadHash,
      payload: params.payload,
      queuedAt: Date.now(),
      attempts: 0,
      lastError: undefined,
    };
  } else {
    queue.push({
      entityKey: params.entityKey,
      kind: params.kind,
      userId: params.userId,
      payloadHash,
      payload: params.payload,
      queuedAt: Date.now(),
      attempts: 0,
    });
  }

  writeQueue(queue);
  return { queued: true, deduplicated: false };
}

export function markSyncEntityCompleted(entityKey: string, userId: string, payload: unknown): void {
  recordSyncedDigest(entityKey, payload);
  const queue = readQueue();
  const filtered = queue.filter(
    (item) => !(item.entityKey === entityKey && item.userId === userId)
  );
  if (filtered.length !== queue.length) {
    writeQueue(filtered);
  }
}

export function clearPendingSyncQueue(userId?: string): void {
  if (!userId) {
    writeQueue([]);
    return;
  }
  const remaining = readQueue().filter((item) => item.userId !== userId);
  writeQueue(remaining);
}

/**
 * Replays queued changes once connectivity returns, deduplicated and in safe batches
 * without blocking or throwing if offline mid-flush.
 */
export async function flushSyncQueue(params: {
  userId: string;
  isOnline?: boolean;
  handlers: SyncQueueFlushHandlers;
}): Promise<{ synced: number; failed: number; remaining: number }> {
  const online =
    typeof params.isOnline === 'boolean'
      ? params.isOnline
      : typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true;

  if (!online || !params.userId || flushInProgress) {
    return {
      synced: 0,
      failed: 0,
      remaining: getPendingSyncCount(params.userId),
    };
  }

  const pendingForUser = getPendingSyncItems(params.userId).sort((a, b) => a.queuedAt - b.queuedAt);
  if (pendingForUser.length === 0) {
    return { synced: 0, failed: 0, remaining: 0 };
  }

  flushInProgress = true;
  notifyQueueListeners();

  let synced = 0;
  let failed = 0;

  try {
    for (const item of pendingForUser) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        break;
      }

      const handler = params.handlers[item.kind];
      if (!handler) {
        continue;
      }

      try {
        await handler(params.userId, item.payload);
        markSyncEntityCompleted(item.entityKey, params.userId, item.payload);
        synced++;
      } catch (err) {
        failed++;
        const queue = readQueue();
        const idx = queue.findIndex(
          (q) => q.entityKey === item.entityKey && q.userId === params.userId
        );
        if (idx >= 0) {
          queue[idx] = {
            ...queue[idx],
            attempts: (queue[idx].attempts || 0) + 1,
            lastError: err instanceof Error ? err.message : String(err),
          };
          writeQueue(queue);
        }
      }
    }
  } finally {
    flushInProgress = false;
    notifyQueueListeners();
  }

  return {
    synced,
    failed,
    remaining: getPendingSyncCount(params.userId),
  };
}
