import type { WorldBookFormats, WorldBookResult } from '../types';
import { isHtmlFallbackResponse, resolveApiUrl } from './platformConfig';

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

  const itemPdf = item.formats?.pdf || item.normalized?.pdfUrl || undefined;
  const itemEpub = item.formats?.epub || item.normalized?.epubUrl || undefined;
  const itemTxt = item.formats?.txt || item.normalized?.textUrl || undefined;
  const itemCover = item.coverUrl || item.normalized?.coverUrl || undefined;

  // Instant 0ms fast path: non-IA items with direct PDF URL (arXiv, OAPEN, etc.)
  if (itemPdf && !item.iaIdentifier) {
    const quick: ResolvedWorldFormats = {
      pdf: itemPdf,
      epub: itemEpub,
      txt: itemTxt,
      coverUrl: itemCover,
    };
    resolvedFormatsCache.set(fullKey, quick);
    return quick;
  }

  // Instant 0ms fast path for Read/Translate/Listen when non-IA open EPUB/TXT URL already exists
  if (fastMode && !item.iaIdentifier && (itemEpub || itemTxt)) {
    const quick: ResolvedWorldFormats = {
      pdf: itemPdf,
      epub: itemEpub,
      txt: itemTxt,
      coverUrl: itemCover,
    };
    resolvedFormatsCache.set(modeKey, quick);
    return quick;
  }

  const fallbackResult: ResolvedWorldFormats = {
    pdf: itemPdf,
    epub: itemEpub,
    txt: itemTxt,
    iaIdentifier: item.iaIdentifier,
    coverUrl: itemCover,
  };
  const hasAnyExistingFormat = Boolean(itemPdf || itemEpub || itemTxt);

  let pending = resolvedFormatsInFlight.get(modeKey) || resolvedFormatsInFlight.get(fullKey);
  if (!pending) {
    pending = (async () => {
      try {
        const params = new URLSearchParams();
        if (item.iaIdentifier) params.set('ia', item.iaIdentifier);
        if (item.title) params.set('title', item.title);
        if (item.author) params.set('author', item.author);
        if (item.volumeInfo) params.set('volume', item.volumeInfo);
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
          const res = await fetch(resolveApiUrl(`/api/resolve-book-formats?${params.toString()}`), {
            signal: controller.signal,
          });
          if (res.ok && !isHtmlFallbackResponse(res)) {
            const resolved = (await res.json()) as ResolvedWorldFormats;
            const merged: ResolvedWorldFormats = {
              epub: resolved.epub || itemEpub,
              txt: resolved.txt || itemTxt,
              pdf: resolved.pdf || itemPdf,
              iaIdentifier: resolved.iaIdentifier || item.iaIdentifier,
              coverUrl: resolved.coverUrl || itemCover,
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
  if (!item.iaIdentifier && (item.formats?.pdf || item.normalized?.pdfUrl)) {
    return;
  }
  void resolveVerifiedFormatsDetailed(item, undefined, false).catch(() => {});
}
