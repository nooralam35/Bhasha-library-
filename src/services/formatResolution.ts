import type { WorldBookFormats, WorldBookResult } from '../types';
import {
  fetchApiWithFallback,
  isHtmlFallbackResponse,
} from './platformConfig';
import { isWeakExternalPdfUrl } from './searchRelevance';

export interface ResolvedWorldFormats extends WorldBookFormats {
  iaIdentifier?: string;
  coverUrl?: string;
  scanPageUrls?: string[];
  alternatePdfs?: string[];
}

function isDirectNonArchivePreview(previewUrl?: string): boolean {
  if (!previewUrl) return false;
  try {
    const host = new URL(previewUrl).hostname.toLowerCase();
    return (
      host.includes('gutenberg.org') ||
      host.includes('standardebooks.org') ||
      host.includes('wikisource.org') ||
      host.includes('arxiv.org') ||
      host.includes('openstax.org') ||
      host.includes('ncbi.nlm.nih.gov') ||
      host.includes('europepmc.org') ||
      host.includes('storyweaver.org.in') ||
      host.includes('prathambooks.org') ||
      host.includes('oapen.org') ||
      host.includes('doabooks.org') ||
      host.includes('libretexts.org') ||
      host.includes('ncert.nic.in') ||
      host.includes('ndl.iitkgp.ac.in') ||
      host.includes('ekumbh.aicte-india.org')
    );
  } catch {
    return false;
  }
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
      d1?: string;
      dir?: string;
      alternate_locations?: { workable?: Array<{ server?: string; dir?: string }> };
      metadata?: Record<string, unknown>;
      files?: Array<{ name?: string; format?: string }>;
    };
    const meta = data.metadata || {};
    const accessFlag = String(meta['access-restricted-item'] || '').toLowerCase();
    if (accessFlag === 'true') return null;

    const files = Array.isArray(data.files) ? data.files : [];
    const base = `https://archive.org/download/${encodeURIComponent(iaIdentifier)}`;
    let pdfName: string | undefined;
    let pdf: string | undefined;
    let epub: string | undefined;
    let txt: string | undefined;

    for (const f of files) {
      const name = String(f.name || '');
      const fmt = String(f.format || '').toLowerCase();
      if (!name || fmt.includes('acs') || fmt.includes('encrypted') || fmt.includes('lcp')) continue;
      if (!pdf && (/\.pdf$/i.test(name) || fmt.includes('pdf')) && !/_text\.pdf$/i.test(name)) {
        pdfName = name;
        pdf = `${base}/${encodeURIComponent(name).replace(/%2F/g, '/')}`;
      } else if (!epub && (/\.epub$/i.test(name) || fmt === 'epub')) {
        epub = `${base}/${encodeURIComponent(name).replace(/%2F/g, '/')}`;
      } else if (!txt && /_djvu\.txt$|\.txt$/i.test(name) && !/_files\.xml$/i.test(name)) {
        txt = `${base}/${encodeURIComponent(name).replace(/%2F/g, '/')}`;
      }
    }
    const alternatePdfs: string[] = [];
    if (pdfName) {
      const encPdf = encodeURIComponent(pdfName).replace(/%2F/g, '/');
      for (const alt of data.alternate_locations?.workable || []) {
        if (alt.server && alt.dir) {
          const dirClean = `/${alt.dir.replace(/^\/+|\/+$/g, '')}`;
          const candidate = `https://${alt.server}${dirClean}/${encPdf}`;
          if (!alternatePdfs.includes(candidate)) alternatePdfs.push(candidate);
        }
      }
      if (data.d1 && data.dir) {
        const dirClean = `/${data.dir.replace(/^\/+|\/+$/g, '')}`;
        const candidate = `https://${data.d1}${dirClean}/${encPdf}`;
        if (!alternatePdfs.includes(candidate)) alternatePdfs.push(candidate);
      }
    }
    const rawImgCount = Number(meta['imagecount'] || meta['pages'] || meta['num_pages'] || 0);
    const totalScanPages = Number.isFinite(rawImgCount) && rawImgCount > 0 ? Math.round(rawImgCount) : 0;
    const scanPageUrls =
      totalScanPages > 0
        ? Array.from({ length: totalScanPages }, (_, idx) => `${base}/page/n${idx}_w900.jpg`)
        : undefined;
    if (!pdf && !epub && !txt && !scanPageUrls) return null;
    return {
      pdf,
      epub,
      txt,
      iaIdentifier,
      coverUrl: `https://archive.org/services/img/${encodeURIComponent(iaIdentifier)}`,
      scanPageUrls,
      ...(alternatePdfs.length > 0 ? { alternatePdfs } : {}),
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

  const hasNonWeakDirectPdf = Boolean(itemPdf && !isWeakExternalPdfUrl(itemPdf));

  // Instant 0ms fast path: non-IA items with reliable direct PDF URL (arXiv, OAPEN, OpenStax, etc.)
  if (hasNonWeakDirectPdf && !item.iaIdentifier) {
    const quick: ResolvedWorldFormats = {
      pdf: itemPdf,
      epub: itemEpub,
      txt: itemTxt,
      coverUrl: itemCover,
    };
    resolvedFormatsCache.set(fullKey, quick);
    return quick;
  }

  // Instant 0ms fast path: direct non-IA repositories with native EPUB/TXT (Gutendex, Standard Ebooks, Wikisource, NCBI, StoryWeaver)
  if (
    !item.iaIdentifier &&
    (itemEpub || itemTxt) &&
    (fastMode || (!itemPdf && isDirectNonArchivePreview(item.previewUrl)))
  ) {
    const quick: ResolvedWorldFormats = {
      pdf: itemPdf,
      epub: itemEpub,
      txt: itemTxt,
      coverUrl: itemCover,
    };
    resolvedFormatsCache.set(modeKey, quick);
    if (!fastMode) resolvedFormatsCache.set(fullKey, quick);
    return quick;
  }

  const fallbackResult: ResolvedWorldFormats = {
    pdf: itemPdf,
    epub: itemEpub,
    txt: itemTxt,
    iaIdentifier: item.iaIdentifier,
    coverUrl: itemCover,
  };
  const hasAnyExistingFormat = Boolean(hasNonWeakDirectPdf || itemEpub || itemTxt);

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
        // Always enforce a bounded AbortController timeout tuned above cold IA sibling resolution
        const softTimer = setTimeout(
          () => controller.abort(),
          hasAnyExistingFormat ? 9000 : 10500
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
            scanPageUrls: directIa.scanPageUrls,
            alternatePdfs: directIa.alternatePdfs,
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
  const itemPdf = item.formats?.pdf || item.normalized?.pdfUrl;
  const hasDirectEpubOrTxt = Boolean(
    item.formats?.epub || item.normalized?.epubUrl || item.formats?.txt || item.normalized?.textUrl
  );
  if (!item.iaIdentifier && itemPdf && !isWeakExternalPdfUrl(itemPdf)) {
    return;
  }
  if (!item.iaIdentifier && hasDirectEpubOrTxt && !itemPdf && isDirectNonArchivePreview(item.previewUrl)) {
    return;
  }
  void resolveVerifiedFormatsDetailed(item, undefined, false).catch(() => {});
}
