import { normalizeWorldLanguageCode } from '../../data/languages.ts';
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

export function mapGutendexBook(item: GutendexRawBook): WorldBookResult {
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
    coverUrl,
    language: normalizeWorldLanguageCode(item.languages?.[0]) || 'en',
    downloadCount: item.download_count || 0,
    description: item.summaries?.[0],
    authorDetails: lifespan ? `Lifespan: ${lifespan}` : undefined,
    previewUrl: `https://www.gutenberg.org/ebooks/${item.id}`,
  };
}

function buildGutendexSearchUrl(ctx: LibraryQueryContext): string {
  const params = new URLSearchParams();
  const q = ctx.query.trim();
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

export async function searchGutendex(
  ctx: LibraryQueryContext,
  timeoutMs = 4500
): Promise<WorldBookResult[]> {
  const data = await fetchJsonWithTimeout<GutendexApiResponse>(
    buildGutendexSearchUrl(ctx),
    timeoutMs,
    ctx.signal
  );
  return (data.results || []).slice(0, 24).map(mapGutendexBook);
}

export const gutendexAdapter: DigitalLibraryAdapter = {
  id: 'gutendex',
  sourceName: 'Gutendex',
  supportsEmptyBrowse: true,
  search: (ctx) => searchGutendex(ctx, 4500),
  suggest: async (ctx): Promise<UnifiedBookSuggestionCandidate[]> => {
    const books = await searchGutendex(ctx, 2400);
    return books.slice(0, 8).map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      category: b.subjects[0],
      subjects: b.subjects,
      coverUrl: b.coverUrl,
      source: 'Gutendex',
      popularity: b.downloadCount || 100,
    }));
  },
};
