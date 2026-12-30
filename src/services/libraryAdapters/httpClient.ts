import { normalizeWorldLanguageCode } from '../../data/languages.ts';
import type { NormalizedWorldBook, WorldBookResult } from '../../types.ts';
import { sanitizeBookTitle } from '../../utils/bookTitle.ts';
import {
  classifyBookFormats,
  extractEditionLabel,
  resolveBookAccessInfo,
} from '../searchRelevance.ts';
import {
  DEFAULT_CLOUDFLARE_WORKER_URL,
  isHtmlFallbackResponse,
  markSameOriginApiUnavailable,
  resolveApiUrl,
} from '../platformConfig.ts';

const USER_AGENT = 'BhashaBook/2.0 (+global-open-library)';

export const DEFAULT_HTTP_TIMEOUT_MS = 6000;
export const DOWNLOAD_HTTP_TIMEOUT_MS = 35000;

const MAX_ARCHIVE_CONCURRENT = 2;
let archiveActiveCount = 0;
const archiveWaitQueue: Array<() => void> = [];

const MAX_NCBI_CONCURRENT = 2;
let ncbiActiveCount = 0;
const ncbiWaitQueue: Array<() => void> = [];

function isArchiveSearchUrl(url: string): boolean {
  return url.includes('archive.org/advancedsearch.php');
}

function isNcbiEutilsUrl(url: string): boolean {
  return url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/');
}

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.location !== 'undefined';
}

function isThirdPartyCorsProxy(url: string): boolean {
  return url.includes('api.allorigins.win/') || url.includes('corsproxy.io/');
}

function isAppProxyUrl(url: string): boolean {
  return url.startsWith('/api/proxy-book') || url.includes('/api/proxy-book?');
}

function isProxyUrl(url: string): boolean {
  return isAppProxyUrl(url) || isThirdPartyCorsProxy(url);
}

function clampTimeoutMs(timeoutMs?: number, maxTimeoutMs = DEFAULT_HTTP_TIMEOUT_MS): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Math.min(DEFAULT_HTTP_TIMEOUT_MS, maxTimeoutMs);
  }
  return Math.min(timeoutMs, maxTimeoutMs);
}

async function formatHttpResponseError(res: Response, candidateUrl: string): Promise<Error> {
  let detail = '';
  const ctype = (res.headers?.get?.('content-type') || '').toLowerCase();
  if (ctype.includes('application/json') && typeof res.json === 'function') {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (body?.error && typeof body.error === 'string') {
      detail = body.error.trim();
    }
  }
  if (detail) {
    return new Error(detail);
  }
  if (res.status === 401) {
    if (isThirdPartyCorsProxy(candidateUrl)) {
      return new Error('Public CORS proxy rejected request (HTTP 401).');
    }
    return new Error(
      'Source requires authorization (HTTP 401) — this edition may be borrow-only or restricted.'
    );
  }
  if (res.status === 403) {
    return new Error('Access denied by source archive (HTTP 403).');
  }
  if (res.status === 404) {
    return new Error('Book file not found at source archive (HTTP 404).');
  }
  return new Error(`HTTP ${res.status}`);
}

export function buildCorsProxyUrls(
  url: string,
  options?: { expectPdf?: boolean; includeLocalProxy?: boolean }
): string[] {
  const encoded = encodeURIComponent(url);
  if (options?.expectPdf && options?.includeLocalProxy) {
    const params = new URLSearchParams({ url, expect: 'pdf' });
    return [resolveApiUrl(`/api/proxy-book?${params.toString()}`)];
  }
  const chain = [
    `https://api.allorigins.win/raw?url=${encoded}`,
    `https://corsproxy.io/?url=${encoded}`,
  ];
  if (options?.includeLocalProxy) {
    const params = new URLSearchParams({ url });
    if (options.expectPdf) params.set('expect', 'pdf');
    chain.push(resolveApiUrl(`/api/proxy-book?${params.toString()}`));
  }
  return chain;
}

function looksLikeSpaShellHtml(bodyText: string): boolean {
  const lower = bodyText.slice(0, 1500).toLowerCase();
  return (
    (lower.includes('<!doctype html') || lower.includes('<html')) &&
    (lower.includes('id="root"') ||
      lower.includes("id='root'") ||
      lower.includes('/src/main.tsx') ||
      lower.includes('vite'))
  );
}

async function acquireArchiveSlot(externalSignal?: AbortSignal): Promise<() => void> {
  if (archiveActiveCount < MAX_ARCHIVE_CONCURRENT) {
    archiveActiveCount++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      archiveActiveCount = Math.max(0, archiveActiveCount - 1);
      const next = archiveWaitQueue.shift();
      if (next) next();
    };
  }

  return new Promise<() => void>((resolve, reject) => {
    if (externalSignal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      const idx = archiveWaitQueue.indexOf(grant);
      if (idx !== -1) archiveWaitQueue.splice(idx, 1);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const grant = () => {
      externalSignal?.removeEventListener('abort', onAbort);
      archiveActiveCount++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        archiveActiveCount = Math.max(0, archiveActiveCount - 1);
        const next = archiveWaitQueue.shift();
        if (next) next();
      });
    };
    externalSignal?.addEventListener('abort', onAbort, { once: true });
    archiveWaitQueue.push(grant);
  });
}

async function acquireNcbiSlot(externalSignal?: AbortSignal): Promise<() => void> {
  if (ncbiActiveCount < MAX_NCBI_CONCURRENT) {
    ncbiActiveCount++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      ncbiActiveCount = Math.max(0, ncbiActiveCount - 1);
      const next = ncbiWaitQueue.shift();
      if (next) next();
    };
  }

  return new Promise<() => void>((resolve, reject) => {
    if (externalSignal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      const idx = ncbiWaitQueue.indexOf(grant);
      if (idx !== -1) ncbiWaitQueue.splice(idx, 1);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const grant = () => {
      externalSignal?.removeEventListener('abort', onAbort);
      ncbiActiveCount++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        ncbiActiveCount = Math.max(0, ncbiActiveCount - 1);
        const next = ncbiWaitQueue.shift();
        if (next) next();
      });
    };
    externalSignal?.addEventListener('abort', onAbort, { once: true });
    ncbiWaitQueue.push(grant);
  });
}

function createLinkedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function shouldRetryTransientError(url: string, err: unknown, externalSignal?: AbortSignal): boolean {
  if (externalSignal?.aborted) return false;
  if (url.includes('api.core.ac.uk')) return false;
  const msg = err instanceof Error ? err.message : String(err);
  if (/HTTP 40[0134]/i.test(msg)) return false;
  if (/HTTP 429/i.test(msg) && !url.includes('archive.org') && !isNcbiEutilsUrl(url)) {
    return false;
  }
  return true;
}

async function waitBriefRetryDelay(ms: number, externalSignal?: AbortSignal): Promise<void> {
  if (externalSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      externalSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    externalSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface CorsFallbackFetchOptions {
  timeoutMs?: number;
  externalSignal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  expectPdf?: boolean;
  expectJson?: boolean;
  allowProxyInNonBrowser?: boolean;
  includeLocalProxy?: boolean;
  preferLocalProxyFirst?: boolean;
}

/**
 * Fetches any external URL with a strict 6s per-attempt AbortController timeout and an automatic
 * CORS fallback proxy chain: direct -> api.allorigins.win -> corsproxy.io (-> /api/proxy-book in browser).
 * Rejects 0-byte payloads and HTML/JSON error/SPA-shell responses when expecting PDF/JSON/data.
 */
export async function fetchResponseWithCorsFallback(
  url: string,
  options: CorsFallbackFetchOptions = {}
): Promise<Response> {
  const {
    timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    externalSignal,
    extraHeaders,
    expectPdf = false,
    expectJson = false,
    allowProxyInNonBrowser = false,
    includeLocalProxy = isBrowserRuntime(),
    preferLocalProxyFirst = false,
  } = options;

  const attemptTimeout = clampTimeoutMs(timeoutMs, 45000);
  const canUseCorsProxies =
    /^https?:\/\//i.test(url) &&
    !isProxyUrl(url) &&
    (isBrowserRuntime() || allowProxyInNonBrowser);

  const candidates: string[] = [];
  if (canUseCorsProxies) {
    const proxyList = buildCorsProxyUrls(url, {
      expectPdf,
      includeLocalProxy: includeLocalProxy && isBrowserRuntime(),
    });
    if (preferLocalProxyFirst && includeLocalProxy && isBrowserRuntime()) {
      const localProxies = proxyList.filter((u) => isAppProxyUrl(u));
      const otherProxies = proxyList.filter((u) => !isAppProxyUrl(u));
      candidates.push(...localProxies, url, ...otherProxies);
    } else {
      candidates.push(url, ...proxyList);
    }
  } else {
    candidates.push(url);
  }

  let lastDirectError: unknown = null;
  let lastLocalProxyError: unknown = null;
  let lastFallbackError: unknown = null;
  const browser = isBrowserRuntime();

  for (let i = 0; i < candidates.length; i++) {
    const candidateUrl = candidates[i];
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const { signal, cleanup } = createLinkedSignal(attemptTimeout, externalSignal);
    try {
      const isProxyOrSameOrigin = candidateUrl.startsWith('/') || isAppProxyUrl(candidateUrl);
      const headers: Record<string, string> = isProxyOrSameOrigin
        ? {
            ...(expectJson ? { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' } : {}),
            ...(extraHeaders || {}),
          }
        : browser
        ? {
            ...(expectJson ? { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' } : {}),
            // Only send custom headers (like Range) to proxy/same-origin to avoid third-party CORS OPTIONS preflight failures
          }
        : {
            'User-Agent': USER_AGENT,
            ...(expectJson ? { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' } : {}),
            ...(extraHeaders || {}),
          };

      const res = await fetch(candidateUrl, {
        signal,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });
      if (!res.ok || res.status === 204) {
        throw await formatHttpResponseError(res, candidateUrl);
      }
      const len = res.headers?.get?.('content-length');
      if (len === '0') {
        throw new Error('Upstream returned empty (0-byte) response');
      }
      const ctype = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (isAppProxyUrl(candidateUrl) && (isHtmlFallbackResponse(res) || ctype.includes('text/html'))) {
        const preview = typeof res.clone === 'function' ? await res.clone().text().catch(() => '') : '';
        if (!preview || looksLikeSpaShellHtml(preview)) {
          if (candidateUrl.startsWith('/api/proxy-book')) {
            markSameOriginApiUnavailable();
            const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${candidateUrl}`;
            if (!candidates.includes(edgeCandidate)) {
              candidates.splice(i + 1, 0, edgeCandidate);
            }
          }
          throw new Error('Local proxy unavailable (SPA shell returned)');
        }
      }
      if (
        expectPdf &&
        (ctype.includes('text/html') ||
          ctype.includes('application/xhtml') ||
          ctype.includes('application/json'))
      ) {
        throw new Error(`Expected PDF binary but received ${ctype || 'non-PDF payload'}`);
      }
      if (expectJson && ctype.includes('text/html')) {
        throw new Error('Expected JSON payload but received HTML page');
      }
      return res;
    } catch (err) {
      if (isAppProxyUrl(candidateUrl)) {
        const isTransportDrop =
          err instanceof Error && /Failed to fetch|NetworkError|Load failed/i.test(err.message);
        if (candidateUrl.startsWith('/api/proxy-book') && isTransportDrop) {
          const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${candidateUrl}`;
          if (!candidates.includes(edgeCandidate)) {
            candidates.splice(i + 1, 0, edgeCandidate);
          }
        }
        const isNextSpaFallback =
          err instanceof Error && /Local proxy unavailable/i.test(err.message);
        if (
          !(
            isNextSpaFallback &&
            lastLocalProxyError instanceof Error &&
            !/Local proxy unavailable/i.test(lastLocalProxyError.message)
          )
        ) {
          lastLocalProxyError = err;
        }
      } else if (isThirdPartyCorsProxy(candidateUrl)) {
        lastFallbackError = err;
      } else {
        lastDirectError = err;
      }
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  const hasUsableLocalProxyError =
    lastLocalProxyError instanceof Error &&
    !/Local proxy unavailable/i.test(lastLocalProxyError.message);
  const directWasGenericCorsNetworkFailure =
    lastDirectError instanceof Error &&
    /Failed to fetch|NetworkError|Load failed/i.test(lastDirectError.message);
  const finalError =
    (hasUsableLocalProxyError ? lastLocalProxyError : null) ??
    (directWasGenericCorsNetworkFailure && lastLocalProxyError ? lastLocalProxyError : null) ??
    lastDirectError ??
    lastLocalProxyError ??
    lastFallbackError;
  throw finalError instanceof Error
    ? finalError
    : new Error(`Failed to fetch resource after CORS fallback chain: ${url}`);
}

/**
 * Fetches a PDF resource via direct -> api.allorigins.win -> corsproxy.io (-> /api/proxy-book)
 * using a 6-second AbortController timeout per attempt and verifies the %PDF- header bytes.
 */
export async function fetchVerifiedPdfWithCorsFallback(
  url: string,
  options: Omit<CorsFallbackFetchOptions, 'expectPdf'> = {}
): Promise<{ arrayBuffer: ArrayBuffer; resolvedUrl: string }> {
  const {
    timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    externalSignal,
    extraHeaders,
    allowProxyInNonBrowser = false,
    includeLocalProxy = isBrowserRuntime(),
    preferLocalProxyFirst = false,
  } = options;

  const attemptTimeout = clampTimeoutMs(timeoutMs, 45000);
  const canUseCorsProxies =
    /^https?:\/\//i.test(url) &&
    !isProxyUrl(url) &&
    (isBrowserRuntime() || allowProxyInNonBrowser);

  const candidates: string[] = [];
  if (canUseCorsProxies) {
    const proxyList = buildCorsProxyUrls(url, {
      expectPdf: true,
      includeLocalProxy: includeLocalProxy && isBrowserRuntime(),
    });
    if (preferLocalProxyFirst && includeLocalProxy && isBrowserRuntime()) {
      const localProxies = proxyList.filter((u) => isAppProxyUrl(u));
      const otherProxies = proxyList.filter((u) => !isAppProxyUrl(u));
      candidates.push(...localProxies, url, ...otherProxies);
    } else {
      candidates.push(url, ...proxyList);
    }
  } else {
    candidates.push(url);
  }

  let lastDirectError: unknown = null;
  let lastLocalProxyError: unknown = null;
  let lastFallbackError: unknown = null;
  const browser = isBrowserRuntime();

  for (let i = 0; i < candidates.length; i++) {
    const candidateUrl = candidates[i];
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const { signal, cleanup } = createLinkedSignal(attemptTimeout, externalSignal);
    try {
      const isProxyOrSameOrigin = candidateUrl.startsWith('/') || isAppProxyUrl(candidateUrl);
      const headers: Record<string, string> = isProxyOrSameOrigin
        ? { ...(extraHeaders || {}) }
        : browser
        ? {}
        : { 'User-Agent': USER_AGENT, ...(extraHeaders || {}) };

      const res = await fetch(candidateUrl, {
        signal,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });
      if (!res.ok || res.status === 204) {
        throw await formatHttpResponseError(res, candidateUrl);
      }
      const len = res.headers?.get?.('content-length');
      if (len === '0') {
        throw new Error('Upstream returned empty (0-byte) PDF');
      }
      const ctype = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (
        ctype.includes('text/html') ||
        ctype.includes('application/xhtml') ||
        ctype.includes('application/json')
      ) {
        if (candidateUrl.startsWith('/api/proxy-book') && ctype.includes('text/html')) {
          markSameOriginApiUnavailable();
          const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${candidateUrl}`;
          if (!candidates.includes(edgeCandidate)) {
            candidates.splice(i + 1, 0, edgeCandidate);
          }
        }
        throw new Error(`Expected PDF binary but received ${ctype}`);
      }
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength < 64) {
        throw new Error(`Downloaded PDF is incomplete (${buffer.byteLength} bytes)`);
      }
      const head = new TextDecoder('ascii').decode(buffer.slice(0, 1024));
      if (!head.includes('%PDF-')) {
        throw new Error('Downloaded resource does not start with a valid %PDF- signature');
      }
      return { arrayBuffer: buffer, resolvedUrl: candidateUrl };
    } catch (err) {
      if (isAppProxyUrl(candidateUrl)) {
        const isTransportDrop =
          err instanceof Error && /Failed to fetch|NetworkError|Load failed/i.test(err.message);
        if (candidateUrl.startsWith('/api/proxy-book') && isTransportDrop) {
          const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${candidateUrl}`;
          if (!candidates.includes(edgeCandidate)) {
            candidates.splice(i + 1, 0, edgeCandidate);
          }
        }
        const isNextSpaFallback =
          err instanceof Error && /Local proxy unavailable/i.test(err.message);
        if (
          !(
            isNextSpaFallback &&
            lastLocalProxyError instanceof Error &&
            !/Local proxy unavailable/i.test(lastLocalProxyError.message)
          )
        ) {
          lastLocalProxyError = err;
        }
      } else if (isThirdPartyCorsProxy(candidateUrl)) {
        lastFallbackError = err;
      } else {
        lastDirectError = err;
      }
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  const hasUsableLocalProxyError =
    lastLocalProxyError instanceof Error &&
    !/Local proxy unavailable/i.test(lastLocalProxyError.message);
  const directWasGenericCorsNetworkFailure =
    lastDirectError instanceof Error &&
    /Failed to fetch|NetworkError|Load failed/i.test(lastDirectError.message);
  const finalError =
    (hasUsableLocalProxyError ? lastLocalProxyError : null) ??
    (directWasGenericCorsNetworkFailure && lastLocalProxyError ? lastLocalProxyError : null) ??
    lastDirectError ??
    lastLocalProxyError ??
    lastFallbackError;
  throw finalError instanceof Error
    ? finalError
    : new Error(`Unable to fetch verified PDF after CORS proxy retries: ${url}`);
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const isArchive = isArchiveSearchUrl(url);
  const isNcbi = isNcbiEutilsUrl(url);
  const maxAttempts = isArchive || isNcbi ? 2 : 1;
  const cappedTimeout = clampTimeoutMs(timeoutMs);
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const releaseSlot = isArchive
      ? await acquireArchiveSlot(externalSignal)
      : isNcbi
      ? await acquireNcbiSlot(externalSignal)
      : null;
    const attemptTimeout = attempt > 1 ? DEFAULT_HTTP_TIMEOUT_MS : cappedTimeout;
    const { signal, cleanup } = createLinkedSignal(attemptTimeout, externalSignal);
    try {
      const headers: Record<string, string> = isBrowserRuntime()
        ? { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8', ...extraHeaders }
        : {
            Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
            'User-Agent': USER_AGENT,
            ...extraHeaders,
          };
      const res = await fetch(url, {
        signal,
        headers,
      });
      if (!res.ok) throw await formatHttpResponseError(res, url);
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      cleanup();
      releaseSlot?.();
      if (attempt < maxAttempts && shouldRetryTransientError(url, err, externalSignal)) {
        await waitBriefRetryDelay((isNcbi ? 350 : 180) * attempt, externalSignal);
        continue;
      }
      if (
        isBrowserRuntime() &&
        !externalSignal?.aborted &&
        /^https?:\/\//i.test(url) &&
        !isProxyUrl(url)
      ) {
        return await fetchJsonWithCorsFallback<T>(url, cappedTimeout, externalSignal, extraHeaders);
      }
      throw err;
    } finally {
      cleanup();
      releaseSlot?.();
    }
  }

  throw lastError;
}

export async function fetchTextWithTimeout(
  url: string,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<string> {
  const releaseSlot = isArchiveSearchUrl(url)
    ? await acquireArchiveSlot(externalSignal)
    : null;
  const { signal, cleanup } = createLinkedSignal(clampTimeoutMs(timeoutMs), externalSignal);
  try {
    const headers: Record<string, string> | undefined = isBrowserRuntime()
      ? extraHeaders
      : { 'User-Agent': USER_AGENT, ...extraHeaders };
    const res = await fetch(url, {
      signal,
      headers,
    });
    if (!res.ok) throw await formatHttpResponseError(res, url);
    return await res.text();
  } finally {
    cleanup();
    releaseSlot?.();
  }
}

const BLOCKED_PLACEHOLDER_HOST_RE =
  /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[0-1])\.\d+\.\d+|(?:placeholder|dummy|mock|fake|broken|sample)\.[a-z0-9.-]+|.*\.local|.*\.invalid)$/i;

const LITERAL_JUNK_STRING_RE = /^(?:null|undefined|none|n\/a|na|false|#|placeholder|mock|dummy|fake)$/i;

const SYNTHETIC_BOOK_TITLE_RE = /^(?:placeholder|mock|dummy|fake|sample|test)\s+(?:book|title|entry|result)$/i;

const BLOCKED_JUNK_PATH_RE = /\/(?:null|undefined|none|placeholder|mock-book|fake-book|broken-link|404|not-found)(?:\/|$)/i;

export function sanitizeExternalHttpUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001f\s]/.test(trimmed) || LITERAL_JUNK_STRING_RE.test(trimmed)) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    if (parsed.username || parsed.password) {
      return undefined;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.') || BLOCKED_PLACEHOLDER_HOST_RE.test(host)) {
      return undefined;
    }
    const pathLower = parsed.pathname.toLowerCase();
    if (BLOCKED_JUNK_PATH_RE.test(pathLower)) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeBookFormatUrl(
  rawUrl?: string | null,
  kind?: 'pdf' | 'epub' | 'txt'
): string | undefined {
  const safe = sanitizeExternalHttpUrl(rawUrl);
  if (!safe) return undefined;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();
    const fullLower = safe.toLowerCase();

    // Reject HTML landing/viewer/borrow URLs disguised as downloadable files
    if (
      host.endsWith('archive.org') &&
      (pathLower.startsWith('/details/') || pathLower.startsWith('/stream/'))
    ) {
      return undefined;
    }
    if (
      host.endsWith('openlibrary.org') &&
      (pathLower.startsWith('/works/') || pathLower.startsWith('/books/'))
    ) {
      return undefined;
    }
    if (host.endsWith('arxiv.org') && pathLower.startsWith('/abs/')) {
      return undefined;
    }
    if (host.endsWith('storyweaver.org.in') && /^\/[a-z]{2}\/stories\//i.test(pathLower)) {
      return undefined;
    }
    if (host.endsWith('standardebooks.org') && pathLower.startsWith('/ebooks/') && !pathLower.includes('/downloads/') && !pathLower.endsWith('.epub')) {
      return undefined;
    }
    if (
      (host.includes('books.google.') || host.includes('googleusercontent.com')) &&
      pathLower === '/books' &&
      !fullLower.includes('download') &&
      !fullLower.includes('output=pdf') &&
      !fullLower.includes('output=epub') &&
      !fullLower.includes('output=text')
    ) {
      return undefined;
    }
    if ((pathLower === '/' || pathLower === '') && (!parsed.search || parsed.search.length <= 1)) {
      return undefined;
    }
    if (/^\/(?:borrow|login|signin|signup|register|account)(?:\/|$)/i.test(pathLower)) {
      return undefined;
    }
    if ((kind === 'pdf' || kind === 'epub') && /\.(?:html?|xhtml|php)(?:$|\?)/i.test(pathLower) && !fullLower.includes('download')) {
      return undefined;
    }
    return safe;
  } catch {
    return undefined;
  }
}

export function isValidBookFormatUrl(
  rawUrl?: string | null,
  kind?: 'pdf' | 'epub' | 'txt'
): rawUrl is string {
  return Boolean(sanitizeBookFormatUrl(rawUrl, kind));
}

export function hasWorkingBookLink(book: {
  formats?: { pdf?: string | null; epub?: string | null; txt?: string | null };
  pdfUrl?: string | null;
  epubUrl?: string | null;
  textUrl?: string | null;
}): boolean {
  const pdfCandidate = book?.formats?.pdf ?? book?.pdfUrl;
  const epubCandidate = book?.formats?.epub ?? book?.epubUrl;
  const txtCandidate = book?.formats?.txt ?? book?.textUrl;
  return (
    isValidBookFormatUrl(pdfCandidate, 'pdf') ||
    isValidBookFormatUrl(epubCandidate, 'epub') ||
    isValidBookFormatUrl(txtCandidate, 'txt')
  );
}

export function toNormalizedWorldBook(
  book: {
    id: string;
    title: string;
    author: string;
    language?: string;
    publishedYear?: number;
    year?: number | null;
    pageCount?: number;
    pages?: number | null;
    coverUrl?: string | null;
    sources?: string[];
    sourceName?: string;
    category?: string;
    subjects?: string[];
    formats?: { pdf?: string | null; epub?: string | null; txt?: string | null };
    normalized?: NormalizedWorldBook;
    pdfUrl?: string | null;
    epubUrl?: string | null;
    textUrl?: string | null;
  },
  preferredCategory?: string
): NormalizedWorldBook {
  const rawYear = book.publishedYear ?? book.year;
  const maxValidYear = new Date().getUTCFullYear() + 1;
  const year =
    typeof rawYear === 'number' &&
    Number.isFinite(rawYear) &&
    Math.round(rawYear) >= 1000 &&
    Math.round(rawYear) <= maxValidYear
      ? Math.round(rawYear)
      : null;

  const rawPages = book.pageCount ?? book.pages;
  const pages =
    typeof rawPages === 'number' && Number.isFinite(rawPages) && rawPages > 0 && rawPages <= 50000
      ? Math.round(rawPages)
      : null;

  const cleanPreferredCat =
    preferredCategory && preferredCategory !== 'All Books' ? cleanWhitespace(preferredCategory) : '';
  const firstSubject = Array.isArray(book.subjects)
    ? book.subjects.map((s) => cleanWhitespace(s)).find(Boolean) || ''
    : '';
  const category = cleanWhitespace(book.category) || firstSubject || cleanPreferredCat || 'General';

  return {
    id: cleanWhitespace(book.id),
    title: sanitizeBookTitle(cleanWhitespace(book.title)) || 'Untitled Book',
    author: cleanWhitespace(book.author) || 'Unknown Author',
    language: normalizeWorldLanguageCode(cleanWhitespace(book.language)) || 'en',
    year,
    pages,
    coverUrl: sanitizeExternalHttpUrl(book.coverUrl ?? book.normalized?.coverUrl) ?? null,
    sourceName:
      cleanWhitespace(book.sources?.[0]) ||
      cleanWhitespace(book.sourceName) ||
      cleanWhitespace(book.normalized?.sourceName) ||
      'Open Archive',
    category,
    pdfUrl: sanitizeBookFormatUrl(book.formats?.pdf ?? book.normalized?.pdfUrl ?? book.pdfUrl, 'pdf') ?? null,
    epubUrl: sanitizeBookFormatUrl(book.formats?.epub ?? book.normalized?.epubUrl ?? book.epubUrl, 'epub') ?? null,
    textUrl: sanitizeBookFormatUrl(book.formats?.txt ?? book.normalized?.textUrl ?? book.textUrl, 'txt') ?? null,
  };
}

export function normalizeAndValidateWorldBook(
  book: WorldBookResult,
  preferredCategory?: string
): WorldBookResult | null {
  if (!book || typeof book !== 'object') return null;
  const cleanId = cleanWhitespace(book.id);
  const rawTitle = cleanWhitespace(book.title);
  if (!cleanId || !rawTitle || LITERAL_JUNK_STRING_RE.test(rawTitle) || SYNTHETIC_BOOK_TITLE_RE.test(rawTitle)) {
    return null;
  }

  const normalized = toNormalizedWorldBook(book, preferredCategory);
  if (!normalized.pdfUrl && !normalized.epubUrl && !normalized.textUrl) {
    return null;
  }
  if (!normalized.title || normalized.title === 'Untitled Book') {
    return null;
  }

  const cleanSubjects = Array.from(
    new Set(
      (book.subjects || [])
        .map((s) => cleanWhitespace(s))
        .filter((s) => s.length > 0 && !LITERAL_JUNK_STRING_RE.test(s))
    )
  ).slice(0, 8);

  const formatsOut = {
    ...(normalized.pdfUrl ? { pdf: normalized.pdfUrl } : {}),
    ...(normalized.epubUrl ? { epub: normalized.epubUrl } : {}),
    ...(normalized.textUrl ? { txt: normalized.textUrl } : {}),
  };

  const enrichedBase: WorldBookResult = {
    ...book,
    id: normalized.id,
    title: normalized.title,
    author: normalized.author,
    language: normalized.language,
    publishedYear: normalized.year ?? undefined,
    pageCount: normalized.pages ?? undefined,
    coverUrl: normalized.coverUrl ?? undefined,
    category: normalized.category,
    subjects: cleanSubjects.length > 0 ? cleanSubjects : [normalized.category],
    sources: book.sources?.length ? [...book.sources] : ['Direct Web'],
    formats: formatsOut,
    previewUrl: sanitizeExternalHttpUrl(book.previewUrl),
    downloadCount:
      typeof book.downloadCount === 'number' && Number.isFinite(book.downloadCount) && book.downloadCount >= 0
        ? book.downloadCount
        : 0,
    edition: extractEditionLabel(normalized.title, book.edition),
    normalized,
  };

  const fmtSummary = classifyBookFormats(enrichedBase);
  const accessInfo = resolveBookAccessInfo(enrichedBase);

  return {
    ...enrichedBase,
    availableFormats: fmtSummary.availableFormats,
    scanInfo: enrichedBase.scanInfo
      ? {
          ...enrichedBase.scanInfo,
          isScanned: enrichedBase.scanInfo.isScanned || fmtSummary.isScanned,
          hasSearchableText:
            enrichedBase.scanInfo.hasSearchableText || fmtSummary.hasSearchableText,
        }
      : fmtSummary.isScanned || fmtSummary.hasSearchableText
      ? {
          isScanned: fmtSummary.isScanned,
          hasSearchableText: fmtSummary.hasSearchableText,
          ocrAvailable: fmtSummary.hasSearchableText,
        }
      : undefined,
    accessInfo,
  };
}

export function prepareNormalizedBookHandoff(
  book: WorldBookResult,
  preferredCategory?: string,
  enrichedPageCount?: number
): WorldBookResult {
  const withPages: WorldBookResult =
    enrichedPageCount && enrichedPageCount > 0
      ? {
          ...book,
          pageCount: enrichedPageCount,
          pageCountSource: 'pdf-header',
        }
      : book;
  const validated = normalizeAndValidateWorldBook(withPages, preferredCategory);
  if (validated) return validated;

  const normalized = toNormalizedWorldBook(withPages, preferredCategory);
  return {
    ...withPages,
    category: withPages.category || normalized.category,
    formats: {
      ...(normalized.pdfUrl ? { pdf: normalized.pdfUrl } : withPages.formats?.pdf ? { pdf: withPages.formats.pdf } : {}),
      ...(normalized.epubUrl ? { epub: normalized.epubUrl } : withPages.formats?.epub ? { epub: withPages.formats.epub } : {}),
      ...(normalized.textUrl
        ? { txt: normalized.textUrl }
        : withPages.formats?.txt
        ? { txt: withPages.formats.txt }
        : {}),
    },
    normalized,
  };
}

export function filterVerifiedWorkingResults<T extends WorldBookResult>(
  items: T[],
  preferredCategory?: string
): WorldBookResult[] {
  const out: WorldBookResult[] = [];
  for (const item of items) {
    const normalizedItem = normalizeAndValidateWorldBook(item, preferredCategory);
    if (normalizedItem) out.push(normalizedItem);
  }
  return out;
}

function isPermanentClientHttpError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /HTTP 40[0134]\b|does not start with|authori[sz]ation|access denied|not found/i.test(msg);
}

async function runCorsAttemptWithBackoff<T>(
  fn: () => Promise<T>,
  options: {
    url: string;
    maxAttempts?: number;
    baseDelayMs?: number;
    externalSignal?: AbortSignal;
  }
): Promise<T> {
  const { url, maxAttempts = 2, baseDelayMs = 150, externalSignal } = options;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (
        externalSignal?.aborted ||
        attempt >= maxAttempts ||
        isPermanentClientHttpError(err) ||
        isAppProxyUrl(url)
      ) {
        throw err;
      }
      const backoffMs = Math.min(800, baseDelayMs * Math.pow(2, attempt - 1));
      await waitBriefRetryDelay(backoffMs, externalSignal);
    }
  }
  throw lastErr;
}

/**
 * Fetches text/XML/OPDS feeds directly first (6s timeout limit), falling back cleanly
 * through api.allorigins.win -> corsproxy.io (-> same-origin /api/proxy-book) with exponential backoff retry.
 */
export async function fetchTextWithCorsFallback(
  url: string,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>,
  options?: { allowProxyInNonBrowser?: boolean; includeLocalProxy?: boolean }
): Promise<string> {
  const cappedTimeout = clampTimeoutMs(timeoutMs);
  const perAttemptTimeout = Math.min(cappedTimeout, 2600);
  try {
    const text = await fetchTextWithTimeout(url, cappedTimeout, externalSignal, extraHeaders);
    if (!looksLikeSpaShellHtml(text)) {
      return text;
    }
    throw new Error('Received SPA HTML shell instead of feed text');
  } catch (primaryErr) {
    if (externalSignal?.aborted) throw primaryErr;
    const isBrowser = isBrowserRuntime();
    if (!isBrowser && !options?.allowProxyInNonBrowser) throw primaryErr;

    const candidates = buildCorsProxyUrls(url, {
      includeLocalProxy: options?.includeLocalProxy ?? isBrowser,
    });

    let lastLocalProxyError: unknown = null;
    for (let i = 0; i < candidates.length; i++) {
      const proxyUrl = candidates[i];
      if (externalSignal?.aborted) throw primaryErr;
      try {
        const text = await runCorsAttemptWithBackoff(
          async () => {
            const payload = await fetchTextWithTimeout(
              proxyUrl,
              perAttemptTimeout,
              externalSignal,
              extraHeaders
            );
            if (!payload || !payload.trim() || looksLikeSpaShellHtml(payload)) {
              if (proxyUrl.startsWith('/api/proxy-book')) {
                markSameOriginApiUnavailable();
                const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${proxyUrl}`;
                if (!candidates.includes(edgeCandidate)) {
                  candidates.splice(i + 1, 0, edgeCandidate);
                }
              }
              throw new Error('Empty or SPA shell response from CORS proxy');
            }
            return payload;
          },
          { url: proxyUrl, maxAttempts: 2, baseDelayMs: 150, externalSignal }
        );
        return text;
      } catch (proxyErr) {
        if (proxyUrl.startsWith('/api/proxy-book')) {
          const isTransportDrop =
            proxyErr instanceof Error && /Failed to fetch|NetworkError|Load failed/i.test(proxyErr.message);
          if (isTransportDrop) {
            const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${proxyUrl}`;
            if (!candidates.includes(edgeCandidate)) {
              candidates.splice(i + 1, 0, edgeCandidate);
            }
          }
        }
        if (isAppProxyUrl(proxyUrl)) {
          lastLocalProxyError = proxyErr;
        }
      }
    }
    throw lastLocalProxyError ?? primaryErr;
  }
}

export async function fetchJsonWithCorsFallback<T>(
  url: string,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>,
  options?: { allowProxyInNonBrowser?: boolean; includeLocalProxy?: boolean }
): Promise<T> {
  const cappedTimeout = clampTimeoutMs(timeoutMs);
  const perAttemptTimeout = Math.min(cappedTimeout, 2600);
  const { signal, cleanup } = createLinkedSignal(cappedTimeout, externalSignal);
  try {
    const jsonHeaders: Record<string, string> = isBrowserRuntime()
      ? { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8', ...extraHeaders }
      : {
          Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
          'User-Agent': USER_AGENT,
          ...extraHeaders,
        };
    const res = await fetch(url, {
      signal,
      headers: jsonHeaders,
    });
    if (!res.ok) throw await formatHttpResponseError(res, url);
    return (await res.json()) as T;
  } catch (primaryErr) {
    if (externalSignal?.aborted) throw primaryErr;
    const isBrowser = isBrowserRuntime();
    if (!isBrowser && !options?.allowProxyInNonBrowser) throw primaryErr;

    const candidates = buildCorsProxyUrls(url, {
      includeLocalProxy: options?.includeLocalProxy ?? isBrowser,
    });

    let lastLocalProxyError: unknown = null;
    for (let i = 0; i < candidates.length; i++) {
      const proxyUrl = candidates[i];
      if (externalSignal?.aborted) throw primaryErr;
      try {
        const parsed = await runCorsAttemptWithBackoff(
          async () => {
            const raw = await fetchTextWithTimeout(proxyUrl, perAttemptTimeout, externalSignal, {
              Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
              ...extraHeaders,
            });
            if (!raw || !raw.trim() || looksLikeSpaShellHtml(raw)) {
              if (proxyUrl.startsWith('/api/proxy-book')) {
                markSameOriginApiUnavailable();
                const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${proxyUrl}`;
                if (!candidates.includes(edgeCandidate)) {
                  candidates.splice(i + 1, 0, edgeCandidate);
                }
              }
              throw new Error('Empty or SPA shell JSON response from CORS proxy');
            }
            return JSON.parse(raw) as T;
          },
          { url: proxyUrl, maxAttempts: 2, baseDelayMs: 150, externalSignal }
        );
        return parsed;
      } catch (proxyErr) {
        if (proxyUrl.startsWith('/api/proxy-book')) {
          const isTransportDrop =
            proxyErr instanceof Error && /Failed to fetch|NetworkError|Load failed/i.test(proxyErr.message);
          if (isTransportDrop) {
            const edgeCandidate = `${DEFAULT_CLOUDFLARE_WORKER_URL}${proxyUrl}`;
            if (!candidates.includes(edgeCandidate)) {
              candidates.splice(i + 1, 0, edgeCandidate);
            }
          }
        }
        if (isAppProxyUrl(proxyUrl)) {
          lastLocalProxyError = proxyErr;
        }
      }
    }
    throw lastLocalProxyError ?? primaryErr;
  } finally {
    cleanup();
  }
}

export function cleanWhitespace(text?: string | null): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

export function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

export function parsePublishedYear(raw?: string | number | null): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const match = String(raw).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  if (!match) return undefined;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : undefined;
}
