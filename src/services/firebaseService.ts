import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  onAuthStateChanged,
  OperationType,
  signInUser,
  signOutUser,
} from '../firebase';
import {
  ADMIN_PRIMARY_EMAIL,
  applyEmailVerificationCode,
  completePasswordResetWithCode,
  deleteCloudStoreBook,
  ensureAndLoadUserProfile,
  initAuthPersistence,
  inspectPasswordResetCode,
  isAdminUser,
  isUserVerifiedForCloudSync,
  loadCloudLibraryBooks,
  loadCloudProgressList,
  loadCloudStoreCatalog,
  loadCloudTranslations,
  logAnalyticsEventToCloud,
  refreshCurrentUser,
  registerWithEmailPassword,
  resendVerificationForCurrentUser,
  sendPasswordResetEmailForUser,
  signInWithEmailPassword,
  signInWithGoogle,
  signInWithGoogleCredential,
  signOutAccount,
  syncLibraryBookToCloud,
  syncReadingProgressToCloud,
  syncTranslationToCloud,
  syncVerifiedProSubscriptionToCloud,
  toSafeFirestoreDocId,
  updateUserDisplayName,
  upsertCloudStoreBook,
  type CloudLibraryBookMeta,
  type CloudProgressPayload,
  type CloudUserProfile,
} from './firebaseSync';
import type { User } from 'firebase/auth';
import type { ProPlanTier, RevenueAnalyticsEvent } from '../types';
import { resolveApiUrl } from './platformConfig';

export const DEFAULT_CLOUD_TIMEOUT_MS = 6000;
export const MAX_SEARCH_QUERY_LENGTH = 240;
export const MAX_JSON_PAYLOAD_BYTES = 64 * 1024;

export type FirebaseSyncStatus = 'synced' | 'syncing' | 'offline';

export class CloudRequestTimeoutError extends Error {
  readonly code = 'ETIMEDOUT';
  readonly timeoutMs: number;
  constructor(message = 'Request timed out after 6 seconds.', timeoutMs = DEFAULT_CLOUD_TIMEOUT_MS) {
    super(message);
    this.name = 'CloudRequestTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class ClientRateLimitError extends Error {
  readonly code = 'ERATELIMIT';
  readonly retryAfterMs: number;
  constructor(message = 'Too many requests. Please wait a moment.', retryAfterMs = 1000) {
    super(message);
    this.name = 'ClientRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class InputValidationError extends Error {
  readonly code = 'EVALIDATION';
  constructor(message: string) {
    super(message);
    this.name = 'InputValidationError';
  }
}

export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof CloudRequestTimeoutError) return true;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message) : '';
  return name === 'CloudRequestTimeoutError' || /\btimed?\s*out\b/i.test(msg);
}

// ── Connection Status Helpers ───────────────────────────────────────────────

export function deriveFirebaseSyncStatus(params: {
  authUser: User | null | undefined;
  authReady: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncError?: string | null;
}): FirebaseSyncStatus {
  if (!params.isOnline) return 'offline';
  if (params.isSyncing) return 'syncing';
  if (!params.authReady || !isUserVerifiedForCloudSync(params.authUser)) {
    return 'offline';
  }
  if (params.lastSyncError) {
    return 'offline';
  }
  return 'synced';
}

export function getConnectionStatusLabel(status: FirebaseSyncStatus): string {
  switch (status) {
    case 'synced':
      return 'Synced';
    case 'syncing':
      return 'Syncing...';
    case 'offline':
    default:
      return 'Offline Local Mode';
  }
}

// ── Input, URL & JSON Payload Validation ────────────────────────────────────

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.localhost')
  ) {
    return true;
  }
  // Private IPv4 literal check
  const v4 = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  return false;
}

export function validateHttpUrl(rawUrl: string): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new InputValidationError('Please enter a valid HTTP or HTTPS book URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InputValidationError('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new InputValidationError('Only HTTP and HTTPS URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new InputValidationError('Embedded URL credentials are not permitted.');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new InputValidationError('Private or local network URLs are not permitted.');
  }
  return parsed.toString();
}

export function validateSearchQuery(rawQuery: string, options?: { allowEmpty?: boolean }): string {
  if (typeof rawQuery !== 'string') {
    throw new InputValidationError('Search query must be a string.');
  }
  const cleaned = rawQuery.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!options?.allowEmpty && cleaned.length === 0) {
    throw new InputValidationError('Search query cannot be empty.');
  }
  if (cleaned.length > MAX_SEARCH_QUERY_LENGTH) {
    throw new InputValidationError(`Search query must be under ${MAX_SEARCH_QUERY_LENGTH} characters.`);
  }
  return cleaned;
}

function containsUnsafeKeys(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsUnsafeKeys(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || key.startsWith('$')) {
      return true;
    }
    if (containsUnsafeKeys((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

export function validateJsonPayload<T extends Record<string, unknown>>(
  payload: T,
  maxBytes = MAX_JSON_PAYLOAD_BYTES
): T {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new InputValidationError('Request payload must be a JSON object.');
  }
  if (containsUnsafeKeys(payload)) {
    throw new InputValidationError('Request payload contains disallowed property keys.');
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    throw new InputValidationError('Request payload is not valid JSON.');
  }
  const byteLength =
    typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(serialized).length : serialized.length;
  if (byteLength > maxBytes) {
    throw new InputValidationError(`Request payload exceeds ${maxBytes} bytes.`);
  }
  return payload;
}

// ── Rate Limiter & 6s Timeout Helpers ───────────────────────────────────────

interface RateBucketState {
  timestamps: number[];
  lastCallAt: number;
}

export class ClientRateLimiter {
  private buckets = new Map<string, RateBucketState>();

  consume(
    key: string,
    opts: { minIntervalMs?: number; maxPerWindow?: number; windowMs?: number } = {}
  ): void {
    const minIntervalMs = opts.minIntervalMs ?? 120;
    const maxPerWindow = opts.maxPerWindow ?? 30;
    const windowMs = opts.windowMs ?? 60_000;
    const now = Date.now();

    const state = this.buckets.get(key) || { timestamps: [], lastCallAt: 0 };
    if (minIntervalMs > 0 && state.lastCallAt > 0 && now - state.lastCallAt < minIntervalMs) {
      throw new ClientRateLimitError(
        'Please wait a moment before repeating this action.',
        minIntervalMs - (now - state.lastCallAt)
      );
    }

    const recent = state.timestamps.filter((ts) => now - ts < windowMs);
    if (recent.length >= maxPerWindow) {
      const retryAfterMs = Math.max(250, windowMs - (now - recent[0]));
      throw new ClientRateLimitError(
        'Rate limit reached for cloud requests. Please try again shortly.',
        retryAfterMs
      );
    }

    recent.push(now);
    this.buckets.set(key, { timestamps: recent, lastCallAt: now });
  }

  reset(key?: string): void {
    if (key) {
      this.buckets.delete(key);
    } else {
      this.buckets.clear();
    }
  }
}

export const defaultClientRateLimiter = new ClientRateLimiter();

export async function withTimeout<T>(
  operation: Promise<T> | (() => Promise<T>),
  timeoutMs = DEFAULT_CLOUD_TIMEOUT_MS,
  timeoutMessage = `Network request timed out after ${Math.round(timeoutMs / 1000)}s.`
): Promise<T> {
  const promise = typeof operation === 'function' ? operation() : operation;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          reject(new CloudRequestTimeoutError(timeoutMessage, timeoutMs));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_CLOUD_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new CloudRequestTimeoutError(
        `Cloud request timed out (${Math.round(timeoutMs / 1000)}s limit).`,
        timeoutMs
      );
    }
    throw err;
  } finally {
    clearTimeout(timerId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

// ── Endpoint Resolver & Abortable Backend Calls ─────────────────────────────

export function resolveCloudEndpointUrl(
  functionName: 'searchBooksProxy' | 'fetchBookFile' | 'verifySubscription' | 'logRevenueEvent',
  overrideBaseUrl?: string
): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const customBase = (overrideBaseUrl ?? env?.VITE_FIREBASE_FUNCTIONS_URL ?? '').trim().replace(/\/+$/, '');
  if (customBase && /^https?:\/\//i.test(customBase)) {
    try {
      const parsed = new URL(customBase);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const cleanPath = parsed.pathname.replace(/\/+$/, '');
        return `${parsed.origin}${cleanPath}/${functionName}`;
      }
    } catch {
      // Ignore malformed custom base URL and fall back to same-origin Express /api/*
    }
  }
  return resolveApiUrl(`/api/${functionName}`);
}

export function createAbortableBookSearch() {
  let currentController: AbortController | null = null;
  return {
    abort() {
      if (currentController) {
        currentController.abort();
        currentController = null;
      }
    },
    async run(
      params: {
        q: string;
        category?: string;
        lang?: string;
        page?: number;
        sources?: string[];
      },
      options?: { timeoutMs?: number }
    ): Promise<Response> {
      currentController?.abort();
      const controller = new AbortController();
      currentController = controller;
      return searchBooksProxyWithService(params, {
        signal: controller.signal,
        timeoutMs: options?.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS,
      });
    },
  };
}

export async function searchBooksProxyWithService(
  params: {
    q: string;
    category?: string;
    lang?: string;
    page?: number;
    sources?: string[];
  },
  options: { signal?: AbortSignal; timeoutMs?: number; skipRateLimit?: boolean } = {}
): Promise<Response> {
  const cleanQuery = validateSearchQuery(params.q || '', { allowEmpty: true });
  if (!options.skipRateLimit) {
    defaultClientRateLimiter.consume('searchBooksProxy', {
      minIntervalMs: 120,
      maxPerWindow: 40,
      windowMs: 60_000,
    });
  }

  const sp = new URLSearchParams();
  if (cleanQuery) sp.set('q', cleanQuery);
  if (params.category) sp.set('category', String(params.category).trim().slice(0, 80));
  if (params.lang) sp.set('lang', String(params.lang).trim().slice(0, 24));
  if (typeof params.page === 'number' && Number.isFinite(params.page)) {
    sp.set('page', String(Math.max(1, Math.min(20, Math.floor(params.page)))));
  }
  if (params.sources && params.sources.length > 0) {
    sp.set('sources', params.sources.slice(0, 12).join(','));
  }

  const endpoint = `${resolveCloudEndpointUrl('searchBooksProxy')}?${sp.toString()}`;
  return fetchWithTimeout(
    endpoint,
    {
      method: 'GET',
      signal: options.signal,
    },
    options.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS
  );
}

export function buildValidatedBookFileProxyUrl(rawBookUrl: string): string {
  const safeTarget = validateHttpUrl(rawBookUrl);
  const endpoint = resolveCloudEndpointUrl('fetchBookFile');
  return `${endpoint}?url=${encodeURIComponent(safeTarget)}`;
}

export async function fetchBookFileViaService(
  rawBookUrl: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<Response> {
  defaultClientRateLimiter.consume('fetchBookFile', {
    minIntervalMs: 250,
    maxPerWindow: 25,
    windowMs: 60_000,
  });
  const proxyUrl = buildValidatedBookFileProxyUrl(rawBookUrl);
  return fetchWithTimeout(
    proxyUrl,
    { method: 'GET', signal: options.signal },
    options.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS
  );
}

export interface VerifySubscriptionRequest {
  plan: Exclude<ProPlanTier, 'free'>;
  method: 'upi' | 'razorpay';
  paymentRef: string;
  razorpayOrderId?: string;
  razorpaySignature?: string;
}

export interface VerifySubscriptionResponse {
  verified: boolean;
  uid?: string | null;
  plan?: Exclude<ProPlanTier, 'free'>;
  paymentRef?: string;
  proofToken?: string;
  verifiedAt?: number;
  error?: string;
}

export async function verifySubscriptionWithService(
  payload: VerifySubscriptionRequest,
  options: { idToken?: string; signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<VerifySubscriptionResponse> {
  defaultClientRateLimiter.consume('verifySubscription', {
    minIntervalMs: 500,
    maxPerWindow: 10,
    windowMs: 60_000,
  });

  if (payload.plan !== 'monthly' && payload.plan !== 'yearly') {
    throw new InputValidationError('Subscription plan must be monthly or yearly.');
  }
  if (payload.method !== 'upi' && payload.method !== 'razorpay') {
    throw new InputValidationError('Payment method must be upi or razorpay.');
  }
  const cleanRef = String(payload.paymentRef || '').trim().slice(0, 120);
  if (!cleanRef) {
    throw new InputValidationError('Payment reference ID is required.');
  }

  const sanitizedBody = validateJsonPayload({
    plan: payload.plan,
    method: payload.method,
    paymentRef: cleanRef,
    ...(payload.razorpayOrderId
      ? { razorpayOrderId: String(payload.razorpayOrderId).trim().slice(0, 120) }
      : {}),
    ...(payload.razorpaySignature
      ? { razorpaySignature: String(payload.razorpaySignature).trim().slice(0, 256) }
      : {}),
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const resp = await fetchWithTimeout(
    resolveCloudEndpointUrl('verifySubscription'),
    {
      method: 'POST',
      headers,
      body: JSON.stringify(sanitizedBody),
      signal: options.signal,
    },
    options.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS
  );

  const data = (await resp.json().catch(() => ({}))) as VerifySubscriptionResponse;
  if (!resp.ok || !data.verified) {
    return {
      verified: false,
      error: data.error || `Verification failed (HTTP ${resp.status})`,
    };
  }
  return data;
}

export async function logRevenueEventWithService(
  event: RevenueAnalyticsEvent,
  options: { idToken?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; id?: string }> {
  defaultClientRateLimiter.consume('logRevenueEvent', {
    minIntervalMs: 80,
    maxPerWindow: 60,
    windowMs: 60_000,
  });

  const payload = validateJsonPayload({
    id: String(event.id || '').trim().slice(0, 120),
    type: event.type,
    ...(event.platform ? { platform: String(event.platform).trim().slice(0, 32) } : {}),
    ...(event.bookId ? { bookId: String(event.bookId).trim().slice(0, 128) } : {}),
    ...(event.bookTitle ? { bookTitle: String(event.bookTitle).trim().slice(0, 240) } : {}),
    ...(event.source ? { source: String(event.source).trim().slice(0, 64) } : {}),
    ...(event.plan ? { plan: event.plan } : {}),
    timestamp: Number(event.timestamp) || Date.now(),
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const resp = await fetchWithTimeout(
    resolveCloudEndpointUrl('logRevenueEvent'),
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    options.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS
  );

  if (!resp.ok) {
    return { ok: false };
  }
  const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; id?: string };
  return { ok: Boolean(data.ok), id: data.id };
}

export async function syncReadingProgressWithTimeout(
  user: User,
  payload: CloudProgressPayload,
  timeoutMs = DEFAULT_CLOUD_TIMEOUT_MS
): Promise<void> {
  if (!isUserVerifiedForCloudSync(user)) return;
  await withTimeout(
    syncReadingProgressToCloud(user, payload),
    timeoutMs,
    'Reading progress sync timed out after 6s.'
  );
}

export {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  onAuthStateChanged,
  OperationType,
  ADMIN_PRIMARY_EMAIL,
  applyEmailVerificationCode,
  completePasswordResetWithCode,
  deleteCloudStoreBook,
  ensureAndLoadUserProfile,
  initAuthPersistence,
  inspectPasswordResetCode,
  isAdminUser,
  isUserVerifiedForCloudSync,
  loadCloudLibraryBooks,
  loadCloudProgressList,
  loadCloudStoreCatalog,
  loadCloudTranslations,
  logAnalyticsEventToCloud,
  refreshCurrentUser,
  registerWithEmailPassword,
  resendVerificationForCurrentUser,
  sendPasswordResetEmailForUser,
  signInUser,
  signInWithEmailPassword,
  signInWithGoogle,
  signInWithGoogleCredential,
  signOutAccount,
  signOutUser,
  syncLibraryBookToCloud,
  syncReadingProgressToCloud,
  syncTranslationToCloud,
  syncVerifiedProSubscriptionToCloud,
  toSafeFirestoreDocId,
  updateUserDisplayName,
  upsertCloudStoreBook,
  type CloudLibraryBookMeta,
  type CloudProgressPayload,
  type CloudUserProfile,
};
