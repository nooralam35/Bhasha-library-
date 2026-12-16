const USER_AGENT = 'BhashaBook/2.0 (+global-open-library)';

export const DEFAULT_HTTP_TIMEOUT_MS = 6000;

const MAX_ARCHIVE_CONCURRENT = 2;
let archiveActiveCount = 0;
const archiveWaitQueue: Array<() => void> = [];

function isArchiveSearchUrl(url: string): boolean {
  return url.includes('archive.org/advancedsearch.php');
}

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.location !== 'undefined';
}

function isProxyUrl(url: string): boolean {
  return (
    url.startsWith('/api/proxy-book') ||
    url.includes('api.allorigins.win/') ||
    url.includes('corsproxy.io/')
  );
}

function clampTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return DEFAULT_HTTP_TIMEOUT_MS;
  }
  return Math.min(timeoutMs, DEFAULT_HTTP_TIMEOUT_MS);
}

export function buildCorsProxyUrls(
  url: string,
  options?: { expectPdf?: boolean; includeLocalProxy?: boolean }
): string[] {
  const encoded = encodeURIComponent(url);
  const urls = [
    `https://api.allorigins.win/raw?url=${encoded}`,
    `https://corsproxy.io/?url=${encoded}`,
  ];
  if (options?.includeLocalProxy) {
    const params = new URLSearchParams({ url });
    if (options.expectPdf) params.set('expect', 'pdf');
    urls.push(`/api/proxy-book?${params.toString()}`);
  }
  return urls;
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
  if (/HTTP 429/i.test(msg) && !url.includes('archive.org')) return false;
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

  const attemptTimeout = clampTimeoutMs(timeoutMs);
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
      const localProxy = proxyList.find((u) => u.startsWith('/api/proxy-book'));
      const publicProxies = proxyList.filter((u) => !u.startsWith('/api/proxy-book'));
      if (localProxy) candidates.push(localProxy);
      candidates.push(url, ...publicProxies);
    } else {
      candidates.push(url, ...proxyList);
    }
  } else {
    candidates.push(url);
  }

  let lastError: unknown = null;

  for (const candidateUrl of candidates) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const { signal, cleanup } = createLinkedSignal(attemptTimeout, externalSignal);
    try {
      const headers: Record<string, string> = candidateUrl.startsWith('/')
        ? { ...(extraHeaders || {}) }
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
        throw new Error(`HTTP ${res.status}`);
      }
      const len = res.headers?.get?.('content-length');
      if (len === '0') {
        throw new Error('Upstream returned empty (0-byte) response');
      }
      const ctype = (res.headers?.get?.('content-type') || '').toLowerCase();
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
      if (
        candidateUrl.startsWith('/api/proxy-book') &&
        ctype.includes('text/html') &&
        typeof res.clone === 'function'
      ) {
        const preview = await res.clone().text().catch(() => '');
        if (looksLikeSpaShellHtml(preview)) {
          throw new Error('Local proxy unavailable (SPA shell returned)');
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  throw lastError instanceof Error
    ? lastError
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

  const attemptTimeout = clampTimeoutMs(timeoutMs);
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
      const localProxy = proxyList.find((u) => u.startsWith('/api/proxy-book'));
      const publicProxies = proxyList.filter((u) => !u.startsWith('/api/proxy-book'));
      if (localProxy) candidates.push(localProxy);
      candidates.push(url, ...publicProxies);
    } else {
      candidates.push(url, ...proxyList);
    }
  } else {
    candidates.push(url);
  }

  let lastError: unknown = null;

  for (const candidateUrl of candidates) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const { signal, cleanup } = createLinkedSignal(attemptTimeout, externalSignal);
    try {
      const headers: Record<string, string> = candidateUrl.startsWith('/')
        ? { ...(extraHeaders || {}) }
        : { 'User-Agent': USER_AGENT, ...(extraHeaders || {}) };

      const res = await fetch(candidateUrl, {
        signal,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });
      if (!res.ok || res.status === 204) {
        throw new Error(`HTTP ${res.status}`);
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
      lastError = err;
      if (externalSignal?.aborted) throw err;
    } finally {
      cleanup();
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Unable to fetch verified PDF after CORS proxy retries: ${url}`);
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const maxAttempts = isArchiveSearchUrl(url) ? 2 : 1;
  const cappedTimeout = clampTimeoutMs(timeoutMs);
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const releaseSlot = isArchiveSearchUrl(url)
      ? await acquireArchiveSlot(externalSignal)
      : null;
    const attemptTimeout = attempt > 1 ? DEFAULT_HTTP_TIMEOUT_MS : cappedTimeout;
    const { signal, cleanup } = createLinkedSignal(attemptTimeout, externalSignal);
    try {
      const res = await fetch(url, {
        signal,
        headers: {
          Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
          'User-Agent': USER_AGENT,
          ...extraHeaders,
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      cleanup();
      releaseSlot?.();
      if (attempt < maxAttempts && shouldRetryTransientError(url, err, externalSignal)) {
        await waitBriefRetryDelay(180 * attempt, externalSignal);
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
    const res = await fetch(url, {
      signal,
      headers: {
        'User-Agent': USER_AGENT,
        ...extraHeaders,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    cleanup();
    releaseSlot?.();
  }
}

export function sanitizeExternalHttpUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function isValidBookFormatUrl(rawUrl?: string | null): rawUrl is string {
  return Boolean(sanitizeExternalHttpUrl(rawUrl));
}

export function hasWorkingBookLink(book: {
  formats?: { pdf?: string | null; epub?: string | null; txt?: string | null };
}): boolean {
  if (!book?.formats) return false;
  return (
    isValidBookFormatUrl(book.formats.pdf) ||
    isValidBookFormatUrl(book.formats.epub) ||
    isValidBookFormatUrl(book.formats.txt)
  );
}

export function toNormalizedWorldBook(book: {
  id: string;
  title: string;
  author: string;
  language?: string;
  publishedYear?: number;
  pageCount?: number;
  coverUrl?: string;
  sources?: string[];
  formats?: { pdf?: string; epub?: string; txt?: string };
}): {
  id: string;
  title: string;
  author: string;
  language: string;
  year: number | null;
  pages: number | null;
  coverUrl: string | null;
  sourceName: string;
  pdfUrl: string | null;
  epubUrl: string | null;
  textUrl: string | null;
} {
  return {
    id: book.id,
    title: cleanWhitespace(book.title) || 'Untitled Book',
    author: cleanWhitespace(book.author) || 'Unknown Author',
    language: cleanWhitespace(book.language) || 'en',
    year:
      typeof book.publishedYear === 'number' && Number.isFinite(book.publishedYear)
        ? book.publishedYear
        : null,
    pages:
      typeof book.pageCount === 'number' && Number.isFinite(book.pageCount) && book.pageCount > 0
        ? Math.round(book.pageCount)
        : null,
    coverUrl: sanitizeExternalHttpUrl(book.coverUrl) ?? null,
    sourceName: book.sources?.[0] || 'Open Archive',
    pdfUrl: sanitizeExternalHttpUrl(book.formats?.pdf) ?? null,
    epubUrl: sanitizeExternalHttpUrl(book.formats?.epub) ?? null,
    textUrl: sanitizeExternalHttpUrl(book.formats?.txt) ?? null,
  };
}

export function filterVerifiedWorkingResults<
  T extends { formats?: { pdf?: string | null; epub?: string | null; txt?: string | null } }
>(items: T[]): T[] {
  return items.filter(hasWorkingBookLink);
}

/**
 * Fetches text/XML/OPDS feeds directly first (6s timeout limit), falling back cleanly
 * through api.allorigins.win -> corsproxy.io -> same-origin /api/proxy-book.
 */
export async function fetchTextWithCorsFallback(
  url: string,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>,
  options?: { allowProxyInNonBrowser?: boolean; includeLocalProxy?: boolean }
): Promise<string> {
  const cappedTimeout = clampTimeoutMs(timeoutMs);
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

    for (const proxyUrl of candidates) {
      if (externalSignal?.aborted) throw primaryErr;
      try {
        const text = await fetchTextWithTimeout(proxyUrl, cappedTimeout, externalSignal, extraHeaders);
        if (text && text.trim().length > 0 && !looksLikeSpaShellHtml(text)) {
          return text;
        }
      } catch {
        // Try next CORS fallback
      }
    }
    throw primaryErr;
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
  const { signal, cleanup } = createLinkedSignal(cappedTimeout, externalSignal);
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
        'User-Agent': USER_AGENT,
        ...extraHeaders,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (primaryErr) {
    if (externalSignal?.aborted) throw primaryErr;
    const isBrowser = isBrowserRuntime();
    if (!isBrowser && !options?.allowProxyInNonBrowser) throw primaryErr;

    const candidates = buildCorsProxyUrls(url, {
      includeLocalProxy: options?.includeLocalProxy ?? isBrowser,
    });

    for (const proxyUrl of candidates) {
      if (externalSignal?.aborted) throw primaryErr;
      try {
        const raw = await fetchTextWithTimeout(proxyUrl, cappedTimeout, externalSignal, {
          Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
          ...extraHeaders,
        });
        if (!raw || !raw.trim() || looksLikeSpaShellHtml(raw)) continue;
        return JSON.parse(raw) as T;
      } catch {
        // Try next CORS fallback
      }
    }
    throw primaryErr;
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
