import type { WorldBookFormats, WorldBookResult } from '../types';
import {
  fetchApiWithFallback,
  isHtmlFallbackResponse,
} from './platformConfig';

export interface ResolvedWorldFormats extends WorldBookFormats {
  iaIdentifier?: string;
  coverUrl?: string;
  scanPageUrls?: string[];
  alternatePdfs?: string[];
}

const resolvedFormatsCache = new Map<string, ResolvedWorldFormats>();
const resolvedFormatsInFlight = new Map<string, Promise<ResolvedWorldFormats>>();

async function resolveIaFormatsClientFallback(
  iaIdentifier: string,
  signal?: AbortSignal
): Promise<ResolvedWorldFormats | null> {
  if (!iaIdentifier || !/^[a-zA-Z0-9._-]+$/.test(iaIdentifier)) return null;
  try {
    const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(iaIdentifier)}`, {
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      metadata?: Record<string, unknown>;
      files?: Array<{ name?: string; format?: string }>;
    };
    const meta = data.metadata || {};
    const accessFlag = String(meta['access-restricted-item'] || '').toLowerCase();
    if (accessFlag === 'true') return null;

    const files = Array.isArray(data.files) ? data.files : [];
    const base = `https://archive.org/download/${encodeURIComponent(iaIdentifier)}`;
    let pdf: string | undefined;
    let epub: string | undefined;
    let txt: string | undefined;

    for (const f of files) {
      const name = String(f.name || '');
      const fmt = String(f.format || '').toLowerCase();
      if (!name || fmt.includes('acs') || fmt.includes('encrypted') || fmt.includes('lcp')) continue;
      if (!pdf && (/\.pdf$/i.test(name) || fmt.includes('pdf')) && !/_text\.pdf$/i.test(name)) {
        pdf = `${base}/${encodeURIComponent(name)}`;
      } else if (!epub && (/\.epub$/i.test(name) || fmt === 'epub')) {
        epub = `${base}/${encodeURIComponent(name)}`;
      } else if (!txt && /_djvu\.txt$|\.txt$/i.test(name) && !/_files\.xml$/i.test(name)) {
        txt = `${base}/${encodeURIComponent(name)}`;
      }
    }
    if (!pdf && !epub && !txt) return null;
    return {
      pdf,
      epub,
      txt,
      iaIdentifier,
      coverUrl: `https://archive.org/services/img/${encodeURIComponent(iaIdentifier)}`,
    };
  } catch {
    return null;
  }
}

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
          const res = await fetchApiWithFallback(`/api/resolve-book-formats?${params.toString()}`, {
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
              alternatePdfs: resolved.alternatePdfs,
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

      if (item.iaIdentifier) {
        const directIa = await resolveIaFormatsClientFallback(item.iaIdentifier, signal);
        if (directIa) {
          const merged: ResolvedWorldFormats = {
            epub: directIa.epub || itemEpub,
            txt: directIa.txt || itemTxt,
            pdf: directIa.pdf || itemPdf,
            iaIdentifier: directIa.iaIdentifier || item.iaIdentifier,
            coverUrl: directIa.coverUrl || itemCover,
          };
          resolvedFormatsCache.set(modeKey, merged);
          if (!fastMode) resolvedFormatsCache.set(fullKey, merged);
          return merged;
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
