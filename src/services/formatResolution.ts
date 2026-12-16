import type { WorldBookFormats, WorldBookResult } from '../types';

export interface ResolvedWorldFormats extends WorldBookFormats {
  iaIdentifier?: string;
  coverUrl?: string;
  scanPageUrls?: string[];
}

const resolvedFormatsCache = new Map<string, ResolvedWorldFormats>();
const resolvedFormatsInFlight = new Map<string, Promise<ResolvedWorldFormats>>();

export async function resolveVerifiedFormatsDetailed(
  item: WorldBookResult,
  signal?: AbortSignal,
  fastMode = false
): Promise<ResolvedWorldFormats> {
  const fullKey = `${item.id}::full`;
  const modeKey = `${item.id}::${fastMode ? 'fast' : 'full'}`;

  const cached = resolvedFormatsCache.get(fullKey) || resolvedFormatsCache.get(modeKey);
  if (cached) return cached;

  // Instant 0ms fast path: non-IA items with direct PDF URL (arXiv, OAPEN, etc.)
  if (item.formats.pdf && !item.iaIdentifier) {
    const quick: ResolvedWorldFormats = {
      ...item.formats,
      coverUrl: item.coverUrl,
    };
    resolvedFormatsCache.set(fullKey, quick);
    return quick;
  }

  // Instant 0ms fast path for Read/Translate/Listen when non-IA open EPUB/TXT URL already exists
  if (fastMode && !item.iaIdentifier && (item.formats.epub || item.formats.txt)) {
    const quick: ResolvedWorldFormats = {
      ...item.formats,
      coverUrl: item.coverUrl,
    };
    resolvedFormatsCache.set(modeKey, quick);
    return quick;
  }

  const fallbackResult: ResolvedWorldFormats = {
    ...item.formats,
    iaIdentifier: item.iaIdentifier,
    coverUrl: item.coverUrl,
  };
  const hasAnyExistingFormat = Boolean(item.formats.pdf || item.formats.epub || item.formats.txt);

  let pending = resolvedFormatsInFlight.get(modeKey) || resolvedFormatsInFlight.get(fullKey);
  if (!pending) {
    pending = (async () => {
      try {
        const params = new URLSearchParams();
        if (item.iaIdentifier) params.set('ia', item.iaIdentifier);
        if (item.title) params.set('title', item.title);
        if (item.author) params.set('author', item.author);
        if (item.previewUrl) params.set('previewUrl', item.previewUrl);
        if (fastMode) params.set('mode', 'fast');

        const controller = new AbortController();
        const abortListener = () => controller.abort();
        signal?.addEventListener('abort', abortListener, { once: true });
        // Always enforce a bounded AbortController timeout (max 6s) so slow upstream metadata never stalls clicks
        const softTimer = setTimeout(
          () => controller.abort(),
          hasAnyExistingFormat ? 2600 : 6000
        );

        try {
          const res = await fetch(`/api/resolve-book-formats?${params.toString()}`, {
            signal: controller.signal,
          });
          if (res.ok) {
            const resolved = (await res.json()) as ResolvedWorldFormats;
            const merged: ResolvedWorldFormats = {
              epub: resolved.epub || item.formats.epub,
              txt: resolved.txt || item.formats.txt,
              pdf: resolved.pdf || item.formats.pdf,
              iaIdentifier: resolved.iaIdentifier || item.iaIdentifier,
              coverUrl: resolved.coverUrl || item.coverUrl,
              scanPageUrls: resolved.scanPageUrls,
            };
            resolvedFormatsCache.set(modeKey, merged);
            if (!fastMode) resolvedFormatsCache.set(fullKey, merged);
            return merged;
          }
        } finally {
          if (softTimer) clearTimeout(softTimer);
          signal?.removeEventListener('abort', abortListener);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
          throw err;
        }
      }
      return fallbackResult;
    })().finally(() => {
      resolvedFormatsInFlight.delete(modeKey);
    });

    resolvedFormatsInFlight.set(modeKey, pending);
  }

  return pending;
}

export function prewarmWorldBookFormats(item: WorldBookResult): void {
  if (!item?.id) return;
  const fullKey = `${item.id}::full`;
  if (resolvedFormatsCache.has(fullKey) || resolvedFormatsInFlight.has(fullKey)) {
    return;
  }
  if (!item.iaIdentifier && item.formats.pdf) {
    return;
  }
  void resolveVerifiedFormatsDetailed(item, undefined, false).catch(() => {});
}
