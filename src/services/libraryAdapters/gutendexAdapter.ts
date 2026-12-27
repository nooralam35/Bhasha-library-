import {
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import { fetchJsonWithTimeout, sanitizeExternalHttpUrl } from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

interface GutendexRawAuthor {
  name: string;
  birth_year?: number | null;
  death_year?: number | null;
}

interface GutendexRawBook {
  id: number;
  title: string;
  authors?: GutendexRawAuthor[];
  subjects?: string[];
  bookshelves?: string[];
  summaries?: string[];
  languages?: string[];
  download_count?: number;
  formats?: Record<string, string>;
}

interface GutendexApiResponse {
  results?: GutendexRawBook[];
}

export function mapGutendexBook(
  item: GutendexRawBook,
  preferredLang?: string
): WorldBookResult {
  const fmts = item.formats || {};
  const epub = sanitizeExternalHttpUrl(
    fmts['application/epub+zip'] ||
      Object.entries(fmts).find(([k]) => k.includes('epub'))?.[1]
  );
  const txt = sanitizeExternalHttpUrl(
    fmts['text/plain; charset=utf-8'] ||
      fmts['text/plain; charset=us-ascii'] ||
      fmts['text/plain'] ||
      Object.entries(fmts).find(([k]) => k.startsWith('text/plain'))?.[1]
  );
  const pdf = sanitizeExternalHttpUrl(fmts['application/pdf']);
  const coverUrl = sanitizeExternalHttpUrl(fmts['image/jpeg'] || fmts['image/png']);

  const firstAuthor = item.authors?.[0];
  const lifespan =
    firstAuthor && (firstAuthor.birth_year || firstAuthor.death_year)
      ? `${firstAuthor.birth_year ?? '?'} – ${firstAuthor.death_year ?? ''}`.trim()
      : '';

  const mergedSubjects = [
    ...(item.subjects || []),
    ...(item.bookshelves || []).map((s) => s.replace(/^Category:\s*/i, '')),
  ].filter(Boolean);

  return {
    id: `gutendex-${item.id}`,
    title: item.title,
    author: firstAuthor?.name || 'Public Domain Author',
    subjects: Array.from(new Set(mergedSubjects)).slice(0, 8),
    sources: ['Gutendex'],
    formats: { epub, txt, pdf },
    publisher: 'Project Gutenberg',
    accessInfo: {
      accessType: 'free_open',
      licenseLabel: 'Public Domain · Project Gutenberg',
      isDownloadable: Boolean(epub || txt || pdf),
      legalAccessUrl: `https://www.gutenberg.org/ebooks/${item.id}`,
    },
    coverUrl,
    language: resolvePreferredBookLanguageCode(item.languages, preferredLang, item.title),
    downloadCount: item.download_count || 0,
    description: item.summaries?.[0],
    authorDetails: lifespan ? `Lifespan: ${lifespan}` : undefined,
    previewUrl: `https://www.gutenberg.org/ebooks/${item.id}`,
  };
}

function buildGutendexSearchUrl(ctx: LibraryQueryContext): string {
  const params = new URLSearchParams();
  const q = (
    ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
  ).trim();
  const catTopic = ctx.categoryKeywords[0] || ctx.categoryTerm.split(/\s+/)[0] || '';
  const pageNum = Math.max(1, ctx.page || 1);

  if (q) {
    params.set('search', q);
  } else if (catTopic) {
    params.set('topic', catTopic);
  }
  if (ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto') {
    const langShort = normalizeWorldLanguageCode(ctx.lang).split('-')[0];
    if (langShort) {
      params.set('languages', langShort);
    }
  }
  if (pageNum > 1) {
    params.set('page', String(pageNum));
  }

  return `https://gutendex.com/books/?${params.toString()}`;
}

function sanitizeGutendexArchiveTerm(raw: string): string {
  return (raw || '').replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function searchArchiveGutenbergMirror(
  ctx: LibraryQueryContext,
  timeoutMs = 4500
): Promise<WorldBookResult[]> {
  const cleanQ = sanitizeGutendexArchiveTerm(
    ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
  );
  const catKeywords = (ctx.categoryKeywords || [])
    .map((k) => sanitizeGutendexArchiveTerm(k))
    .filter(Boolean)
    .slice(0, 4)
    .map((k) => (/\s/.test(k) ? `"${k}"` : k));
  const parts = [`mediatype:(texts)`, `collection:(gutenberg)`, `NOT access-restricted-item:true`];
  if (cleanQ) {
    parts.push(`(title:(${cleanQ})^4 OR creator:(${cleanQ})^4 OR ${cleanQ})`);
  } else if (catKeywords.length > 0) {
    parts.push(`(${catKeywords.join(' OR ')})`);
  }
  if (ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto') {
    const shortLang = normalizeWorldLanguageCode(ctx.lang).split('-')[0];
    if (shortLang) parts.push(`language:(${shortLang})`);
  }

  const pageNum = Math.max(1, ctx.page || 1);
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
    parts.join(' AND ')
  )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=format&fl[]=year&sort[]=downloads+desc&rows=32&page=${pageNum}&output=json`;

  const data = await fetchJsonWithTimeout<{
    response?: {
      docs?: Array<{
        identifier?: string;
        title?: string;
        creator?: string | string[];
        subject?: string | string[];
        language?: string | string[];
        downloads?: number;
        format?: string[];
      }>;
    };
  }>(url, timeoutMs, ctx.signal);

  return (data.response?.docs || [])
    .filter((d): d is Required<Pick<typeof d, 'identifier' | 'title'>> & typeof d =>
      Boolean(d.identifier && d.title)
    )
    .map((d) => {
      const id = d.identifier;
      const fmtList = Array.isArray(d.format) ? d.format.map((f) => f.toLowerCase()) : [];
      const hasEpub = fmtList.some((f) => f.includes('epub'));
      const hasPdf = fmtList.some((f) => f.includes('pdf'));
      const hasTxt = fmtList.some((f) => f.includes('txt') || f.includes('text'));
      const authorRaw = Array.isArray(d.creator) ? d.creator[0] : d.creator;
      const subjRaw = Array.isArray(d.subject) ? d.subject : d.subject ? [d.subject] : [];
      const langRaw = Array.isArray(d.language) ? d.language[0] : d.language;
      return {
        id: `gutendex-ia-${id}`,
        title: d.title,
        author: authorRaw || 'Public Domain Author',
        subjects: subjRaw.slice(0, 6),
        sources: ['Gutendex'],
        formats: {
          epub: hasEpub
            ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.epub`
            : undefined,
          pdf: hasPdf
            ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`
            : undefined,
          txt: hasTxt
            ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}_djvu.txt`
            : undefined,
        },
        coverUrl: sanitizeExternalHttpUrl(`https://archive.org/services/img/${encodeURIComponent(id)}`),
        language: resolvePreferredBookLanguageCode(d.language, ctx.lang, d.title),
        downloadCount: d.downloads || 250,
        iaIdentifier: id,
        previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
      };
    });
}

export async function searchGutendex(
  ctx: LibraryQueryContext,
  timeoutMs = 6000
): Promise<WorldBookResult[]> {
  try {
    const data = await fetchJsonWithTimeout<GutendexApiResponse>(
      buildGutendexSearchUrl(ctx),
      timeoutMs,
      ctx.signal
    );
    return (data.results || []).map((item) => mapGutendexBook(item, ctx.lang));
  } catch (err) {
    if (ctx.signal?.aborted) throw err;
    return searchArchiveGutenbergMirror(ctx, 4200);
  }
}

export const gutendexAdapter: DigitalLibraryAdapter = {
  id: 'gutendex',
  sourceName: 'Gutendex',
  supportsEmptyBrowse: true,
  search: (ctx) => searchGutendex(ctx, 6000),
  suggest: async (ctx): Promise<UnifiedBookSuggestionCandidate[]> => {
    const books = await searchGutendex(ctx, 3200);
    return books.slice(0, 8).map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      category: b.subjects[0],
      subjects: b.subjects,
      coverUrl: b.coverUrl,
      source: 'Gutendex',
      formats: b.formats,
      previewUrl: b.previewUrl,
      language: b.language,
      book: b,
      popularity: b.downloadCount || 100,
    }));
  },
};
