import type { WorldBookFormats, WorldBookResult } from '../types';
import { fetchJsonWithCorsFallback } from './libraryAdapters/httpClient';
import { isWeakExternalPdfUrl } from './searchRelevance';

export interface ResolvedWorldFormats extends WorldBookFormats {
  alternatePdfs?: string[];
  iaIdentifier?: string;
  coverUrl?: string;
  scanPageUrls?: string[];
}

const resolvedFormatsCache = new Map<string, ResolvedWorldFormats>();
const resolvedFormatsInFlight = new Map<string, Promise<ResolvedWorldFormats>>();

interface ClientIaMetadataResponse {
  d1?: string;
  d2?: string;
  dir?: string;
  workable_servers?: string[];
  alternate_locations?: {
    workable?: Array<{ server?: string; dir?: string }>;
  };
  metadata?: {
    'access-restricted-item'?: string;
    imagecount?: string | number;
    pages?: string | number;
    num_pages?: string | number;
  };
  files?: Array<{
    name?: string;
    format?: string;
    size?: string | number;
    private?: string | boolean;
  }>;
}

async function resolveIaFormatsClientFallback(
  iaIdentifier: string,
  signal?: AbortSignal
): Promise<Partial<ResolvedWorldFormats> | null> {
  if (!iaIdentifier || !/^[a-zA-Z0-9._-]+$/.test(iaIdentifier)) return null;
  try {
    const meta = await fetchJsonWithCorsFallback<ClientIaMetadataResponse>(
      `https://archive.org/metadata/${encodeURIComponent(iaIdentifier)}`,
      5500,
      signal
    );
    const restricted =
      String(meta.metadata?.['access-restricted-item'] || '').toLowerCase() === 'true';
    if (restricted) return null;

    const files = meta.files || [];
    const base = `https://archive.org/download/${encodeURIComponent(iaIdentifier)}`;
    const rawDir = (meta.dir || '').replace(/^\/+/, '');
    const workableBases: string[] = [];
    const pushMirror = (srv?: string, dirOverride?: string) => {
      const host = (srv || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      const dirPart = (dirOverride ?? rawDir).replace(/^\/+/, '');
      if (!host || !dirPart || !/^[a-z0-9.-]+archive\.org$/i.test(host)) return;
      const mirrorBase = `https://${host}/${dirPart}`;
      if (!workableBases.includes(mirrorBase)) workableBases.push(mirrorBase);
    };
    for (const alt of meta.alternate_locations?.workable || []) {
      pushMirror(alt.server, alt.dir);
    }
    for (const ws of meta.workable_servers || []) {
      pushMirror(ws);
    }
    pushMirror(meta.d1);
    pushMirror(meta.d2);
    workableBases.sort((a, b) => (/^https:\/\/dn/i.test(a) ? 0 : 1) - (/^https:\/\/dn/i.test(b) ? 0 : 1));

    const isPrivate = (f: { private?: string | boolean }) =>
      f.private === true || String(f.private || '').toLowerCase() === 'true';

    const pdfCandidates = files.filter((f) => {
      if (!f.name || isPrivate(f)) return false;
      const lower = f.name.toLowerCase();
      const fmt = (f.format || '').toLowerCase();
      if (lower.includes('_encrypted') || lower.endsWith('.lcpdf')) return false;
      if (f.size !== undefined && Number(f.size) === 0) return false;
      return (
        lower.endsWith('.pdf') ||
        fmt.includes('text pdf') ||
        fmt.includes('image container pdf') ||
        fmt === 'pdf'
      );
    });
    pdfCandidates.sort((a, b) => {
      const score = (f: { name?: string; format?: string; size?: string | number }) => {
        const n = (f.name || '').toLowerCase();
        const fmt = (f.format || '').toLowerCase();
        const sz = Number(f.size || 0);
        let s = !n.includes('_bw') && !fmt.includes('grayscale') ? 1000 : 0;
        if (!/(?:sample|excerpt|preview|cover|toc|index|errata|frontmatter)/i.test(n)) s += 800;
        if (fmt === 'text pdf' || fmt === 'pdf' || fmt.includes('image container pdf')) s += 400;
        if (Number.isFinite(sz) && sz > 0) s += Math.min(350, Math.round(sz / (1024 * 64)));
        return s;
      };
      return score(b) - score(a) || (a.name?.length || 0) - (b.name?.length || 0);
    });

    const chosenPdfRel = pdfCandidates[0]?.name
      ? encodeURIComponent(pdfCandidates[0].name).replace(/%2F/g, '/')
      : '';
    const pdf = chosenPdfRel ? `${base}/${chosenPdfRel}` : undefined;
    const alternatePdfs = chosenPdfRel
      ? workableBases.map((mBase) => `${mBase}/${chosenPdfRel}`).filter((u) => u !== pdf)
      : [];

    const epubFile = files.find((f) => {
      if (!f.name || isPrivate(f)) return false;
      const lower = f.name.toLowerCase();
      return !lower.includes('_encrypted') && (lower.endsWith('.epub') || (f.format || '').toLowerCase().includes('epub'));
    });
    const txtFile = files.find((f) => {
      if (!f.name || isPrivate(f)) return false;
      const lower = f.name.toLowerCase();
      const fmt = (f.format || '').toLowerCase();
      return (lower.endsWith('.txt') && !lower.includes('_meta')) || fmt.includes('djvutxt');
    });

    const rawPages = Number(
      meta.metadata?.imagecount || meta.metadata?.pages || meta.metadata?.num_pages || 0
    );
    const scanCount = Number.isFinite(rawPages) && rawPages > 0 ? Math.round(rawPages) : 24;
    const scanPageUrls = Array.from({ length: scanCount }, (_, i) => `${base}/page/n${i}_w900.jpg`);

    return {
      pdf,
      alternatePdfs: alternatePdfs.length > 0 ? alternatePdfs : undefined,
      epub: epubFile?.name ? `${base}/${encodeURIComponent(epubFile.name).replace(/%2F/g, '/')}` : undefined,
      txt: txtFile?.name ? `${base}/${encodeURIComponent(txtFile.name).replace(/%2F/g, '/')}` : undefined,
      iaIdentifier,
      coverUrl: `https://archive.org/services/img/${encodeURIComponent(iaIdentifier)}`,
      scanPageUrls,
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
  const hasStrongDirectPdf = Boolean(itemPdf && !isWeakExternalPdfUrl(itemPdf));

  // Instant 0ms fast path: non-IA items with a strong direct PDF URL (arXiv, OAPEN, Wikimedia, OpenStax, etc.)
  if (hasStrongDirectPdf && !item.iaIdentifier) {
    const quick: ResolvedWorldFormats = {
      pdf: itemPdf,
      epub: itemEpub,
      txt: itemTxt,
      coverUrl: itemCover,
    };
    resolvedFormatsCache.set(fullKey, quick);
    return quick;
  }

  // Preserve non-IA direct open EPUB/TXT repositories (Gutendex, Standard Ebooks, Wikisource, StoryWeaver, NCBI) in 0ms in fastMode
  // In full mode (!fastMode), check /api/resolve-book-formats so authentic IA scanned PDFs can also be discovered alongside EPUB/TXT.
  const isNonIaOpenTextRepo = Boolean(
    fastMode &&
      !item.iaIdentifier &&
      (itemEpub || itemTxt) &&
      !(item.sources || []).some((s) => /internet archive|open library/i.test(s))
  );
  if (isNonIaOpenTextRepo && !itemPdf) {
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
        // Allow server full IA metadata + workable dn* mirror resolution to finish cleanly
        const softTimer = setTimeout(
          () => controller.abort(),
          hasAnyExistingFormat ? 9000 : 10500
        );

        try {
          const res = await fetch(`/api/resolve-book-formats?${params.toString()}`, {
            signal: controller.signal,
          });
          if (res.ok) {
            const resolved = (await res.json()) as ResolvedWorldFormats;
            const mergedAlternates = Array.from(
              new Set([
                ...(resolved.alternatePdfs || []),
                ...(itemPdf && resolved.pdf && itemPdf !== resolved.pdf && !isWeakExternalPdfUrl(itemPdf)
                  ? [itemPdf]
                  : []),
              ])
            );
            const merged: ResolvedWorldFormats = {
              epub: resolved.epub || itemEpub,
              txt: resolved.txt || itemTxt,
              pdf: resolved.pdf || itemPdf,
              alternatePdfs: mergedAlternates.length > 0 ? mergedAlternates : undefined,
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

      // Client-side direct IA metadata fallback when /api/resolve-book-formats fails or times out
      if (item.iaIdentifier) {
        const clientResolved = await resolveIaFormatsClientFallback(item.iaIdentifier, signal);
        if (clientResolved) {
          const merged: ResolvedWorldFormats = {
            epub: clientResolved.epub || itemEpub,
            txt: clientResolved.txt || itemTxt,
            pdf: clientResolved.pdf || itemPdf,
            alternatePdfs: clientResolved.alternatePdfs,
            iaIdentifier: clientResolved.iaIdentifier || item.iaIdentifier,
            coverUrl: clientResolved.coverUrl || itemCover,
            scanPageUrls: clientResolved.scanPageUrls,
          };
          resolvedFormatsCache.set(modeKey, merged);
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
  if (
    !item.iaIdentifier &&
    item.formats?.pdf &&
    !isWeakExternalPdfUrl(item.formats.pdf)
  ) {
    return;
  }
  void resolveVerifiedFormatsDetailed(item, undefined, false).catch(() => {});
}
