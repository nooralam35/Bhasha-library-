const USER_AGENT = 'BhashaBook/2.0 (+global-open-library)';

const MAX_ARCHIVE_CONCURRENT = 2;
let archiveActiveCount = 0;
const archiveWaitQueue: Array<() => void> = [];

function isArchiveSearchUrl(url: string): boolean {
  return url.includes('archive.org/advancedsearch.php');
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

export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 5200,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const maxAttempts = isArchiveSearchUrl(url) ? 2 : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const releaseSlot = isArchiveSearchUrl(url)
      ? await acquireArchiveSlot(externalSignal)
      : null;
    const attemptTimeout = attempt > 1 ? Math.max(timeoutMs, 5800) : timeoutMs;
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
  timeoutMs = 5200,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<string> {
  const releaseSlot = isArchiveSearchUrl(url)
    ? await acquireArchiveSlot(externalSignal)
    : null;
  const { signal, cleanup } = createLinkedSignal(timeoutMs, externalSignal);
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

/**
 * Fetches text/XML/OPDS feeds directly first, falling back cleanly in browser contexts
 * through same-origin /api/proxy-book and lightweight public CORS proxies (allorigins / corsproxy.io).
 */
export async function fetchTextWithCorsFallback(
  url: string,
  timeoutMs = 4500,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<string> {
  try {
    return await fetchTextWithTimeout(url, timeoutMs, externalSignal, extraHeaders);
  } catch (primaryErr) {
    if (externalSignal?.aborted) throw primaryErr;
    const isBrowser = typeof window !== 'undefined' && typeof window.location !== 'undefined';
    if (!isBrowser) throw primaryErr;

    const candidates = [
      `/api/proxy-book?url=${encodeURIComponent(url)}`,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
      `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
    ];

    for (const proxyUrl of candidates) {
      if (externalSignal?.aborted) throw primaryErr;
      try {
        const text = await fetchTextWithTimeout(proxyUrl, timeoutMs, externalSignal, extraHeaders);
        if (text && text.trim().length > 0) return text;
      } catch {
        // Try next CORS fallback
      }
    }
    throw primaryErr;
  }
}

export async function fetchJsonWithCorsFallback<T>(
  url: string,
  timeoutMs = 4500,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  try {
    return await fetchJsonWithTimeout<T>(url, timeoutMs, externalSignal, extraHeaders);
  } catch (primaryErr) {
    if (externalSignal?.aborted) throw primaryErr;
    const isBrowser = typeof window !== 'undefined' && typeof window.location !== 'undefined';
    if (!isBrowser) throw primaryErr;

    const raw = await fetchTextWithCorsFallback(url, timeoutMs, externalSignal, {
      Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
      ...extraHeaders,
    });
    return JSON.parse(raw) as T;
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
