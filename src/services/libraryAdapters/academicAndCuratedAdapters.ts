import type { WorldBookResult } from '../../types.ts';
import {
  cleanWhitespace,
  decodeBasicEntities,
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  parsePublishedYear,
  sanitizeExternalHttpUrl,
} from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

/* -------------------------------------------------------------------------- */
/*  OAPEN / DOAB + OpenAlex Open Access Books Adapter                         */
/* -------------------------------------------------------------------------- */

interface OapenRestItem {
  uuid?: string;
  name?: string;
  metadata?: Array<{ key: string; value: string }>;
  bitstreams?: Array<{
    bundleName?: string;
    mimeType?: string;
    retrieveLink?: string;
    name?: string;
  }>;
}

interface OpenAlexBookResponse {
  results?: Array<{
    id: string;
    title?: string;
    publication_year?: number;
    cited_by_count?: number;
    language?: string;
    primary_location?: {
      landing_page_url?: string;
      pdf_url?: string;
      source?: { display_name?: string };
    };
    open_access?: { oa_url?: string };
    authorships?: Array<{ author?: { display_name?: string } }>;
    topics?: Array<{ display_name?: string }>;
  }>;
}

function mapOapenRestItem(item: OapenRestItem): WorldBookResult | null {
  const meta = item.metadata || [];
  const getMeta = (k: string) => meta.find((m) => m.key === k)?.value;
  const pdfStream = (item.bitstreams || []).find(
    (b) =>
      b.bundleName === 'ORIGINAL' &&
      (b.mimeType === 'application/pdf' || b.name?.toLowerCase().endsWith('.pdf'))
  );
  if (!pdfStream?.retrieveLink) return null;

  const title = getMeta('dc.title') || item.name || 'Open Access Monograph';
  const author = getMeta('dc.contributor.author') || 'OAPEN / DOAB Author';
  const rawPdf = pdfStream.retrieveLink.startsWith('http')
    ? pdfStream.retrieveLink
    : `https://library.oapen.org${pdfStream.retrieveLink}`;
  const pdfUrl = sanitizeExternalHttpUrl(rawPdf);
  if (!pdfUrl) return null;

  const subjects = meta
    .filter((m) => m.key === 'dc.subject.other' || m.key === 'dc.subject.classification')
    .map((m) => m.value)
    .slice(0, 5);

  return {
    id: `oapen-${item.uuid || title}`,
    title,
    author,
    subjects: subjects.length ? subjects : ['Academic Open Access'],
    sources: ['OAPEN / DOAB'],
    formats: { pdf: pdfUrl },
    language: (getMeta('dc.language.iso') || 'en').slice(0, 2).toLowerCase(),
    downloadCount: 250,
    description: getMeta('dc.description.abstract'),
    publisher: getMeta('dc.publisher'),
  };
}

export const oapenAdapter: DigitalLibraryAdapter = {
  id: 'oapen',
  sourceName: 'OAPEN / DOAB',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const term = [ctx.query.trim(), ctx.categoryTerm.trim()].filter(Boolean).join(' ').trim();
    const oapenTerm = term || 'open access';
    const oapenUrl = `https://library.oapen.org/rest/search?query=${encodeURIComponent(
      oapenTerm
    )}&expand=metadata,bitstreams&limit=14&offset=${(pageNum - 1) * 14}`;

    // Try OAPEN REST directly first; fall back seamlessly to OpenAlex Open Access Books
    try {
      const items = await fetchJsonWithTimeout<OapenRestItem[]>(oapenUrl, 2800, ctx.signal);
      if (Array.isArray(items) && items.length > 0) {
        const mapped = items.map(mapOapenRestItem).filter((x): x is WorldBookResult => Boolean(x));
        if (mapped.length > 0) return mapped;
      }
    } catch {
      // OAPEN REST frequently blocks cloud IPs; fall back to OpenAlex Open Access Books
    }

    const searchParam = ctx.query.trim() || ctx.categoryTerm.trim() || 'history science philosophy';
    const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(
      searchParam
    )}&filter=is_oa:true,type:book&per-page=12&page=${pageNum}`;

    const oaData = await fetchJsonWithTimeout<OpenAlexBookResponse>(oaUrl, 4000, ctx.signal);
    return (oaData.results || [])
      .filter((w) => w.title)
      .map((w) => {
        const oaPdf = sanitizeExternalHttpUrl(w.primary_location?.pdf_url);
        const oaLanding = sanitizeExternalHttpUrl(
          w.open_access?.oa_url || w.primary_location?.landing_page_url || w.id
        );
        const pdfFromOaUrl =
          oaPdf || (oaLanding && /\.pdf(\?|$)/i.test(oaLanding) ? oaLanding : undefined);
        const authors = (w.authorships || [])
          .map((a) => a.author?.display_name)
          .filter((n): n is string => Boolean(n))
          .slice(0, 3);
        const topics = (w.topics || [])
          .map((t) => t.display_name)
          .filter((n): n is string => Boolean(n))
          .slice(0, 5);

        return {
          id: `doab-${(w.id || w.title!).split('/').pop()}`,
          title: cleanWhitespace(w.title),
          author: authors.join(', ') || 'Open Access Scholar',
          subjects: topics.length ? topics : ['Open Access Book', 'DOAB'],
          sources: ['OAPEN / DOAB'],
          formats: pdfFromOaUrl ? { pdf: pdfFromOaUrl } : {},
          language: (w.language || 'en').slice(0, 2).toLowerCase(),
          downloadCount: Math.max(120, w.cited_by_count || 120),
          publishedYear: w.publication_year,
          previewUrl: oaLanding,
          publisher: w.primary_location?.source?.display_name || 'Open Access Monograph',
        };
      });
  },
};

/* -------------------------------------------------------------------------- */
/*  Standard Ebooks Curated Catalog Adapter                                   */
/* -------------------------------------------------------------------------- */

function parseStandardEbooksHtml(html: string): WorldBookResult[] {
  const results: WorldBookResult[] = [];
  const seenSlugs = new Set<string>();
  const blockRegex = /<li[^>]*typeof="schema:Book"[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(html)) !== null && results.length < 15) {
    const block = match[1];
    const hrefMatch = block.match(/href="(\/ebooks\/[^"]+)"/);
    if (!hrefMatch) continue;
    const slug = hrefMatch[1].replace(/\/$/, '');
    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const titleMatch =
      block.match(/property="schema:name"[^>]*>([\s\S]*?)<\/span>/i) ||
      block.match(/<p[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/i);
    const authorMatch = block.match(/typeof="schema:Person"[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
    const imgMatch = block.match(/src="([^"]+\.(?:jpg|webp|png))"/i);

    const title = decodeBasicEntities(
      cleanWhitespace((titleMatch?.[1] || slug.split('/').pop()?.replace(/-/g, ' ') || '').replace(/<[^>]+>/g, ''))
    );
    if (!title) continue;

    const author = decodeBasicEntities(
      cleanWhitespace((authorMatch?.[1] || 'Standard Ebooks').replace(/<[^>]+>/g, ''))
    );
    const fileSlug = slug.replace(/^\/ebooks\//, '').replace(/\//g, '_');
    const epubUrl = `https://standardebooks.org${slug}/downloads/${fileSlug}.epub`;
    const coverUrl = imgMatch?.[1]
      ? sanitizeExternalHttpUrl(
          imgMatch[1].startsWith('http')
            ? imgMatch[1]
            : `https://standardebooks.org${imgMatch[1]}`
        )
      : undefined;

    results.push({
      id: `se-${fileSlug}`,
      title,
      author,
      subjects: ['Classic Literature', 'Curated Edition'],
      sources: ['Standard Ebooks'],
      formats: { epub: epubUrl },
      coverUrl,
      language: 'en',
      downloadCount: 500,
      previewUrl: `https://standardebooks.org${slug}`,
    });
  }

  return results;
}

export const standardEbooksAdapter: DigitalLibraryAdapter = {
  id: 'standardEbooks',
  sourceName: 'Standard Ebooks',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const term = [ctx.query.trim(), ctx.query.trim() ? '' : ctx.categoryTerm.trim()]
      .filter(Boolean)
      .join(' ')
      .trim();
    const htmlUrl = term
      ? `https://standardebooks.org/ebooks?query=${encodeURIComponent(term)}&page=${pageNum}`
      : `https://standardebooks.org/ebooks?page=${pageNum}`;

    const html = await fetchTextWithTimeout(htmlUrl, 4200, ctx.signal, {
      Accept: 'text/html,application/xhtml+xml',
    });
    return parseStandardEbooksHtml(html);
  },
};

/* -------------------------------------------------------------------------- */
/*  Google Books Public Volumes Adapter (Server-Optional API Key Support)     */
/* -------------------------------------------------------------------------- */

interface GoogleBooksVolume {
  id: string;
  volumeInfo?: {
    title?: string;
    authors?: string[];
    publisher?: string;
    description?: string;
    categories?: string[];
    language?: string;
    pageCount?: number;
    publishedDate?: string;
    averageRating?: number;
    previewLink?: string;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
  };
  accessInfo?: {
    epub?: { isAvailable?: boolean; downloadLink?: string };
    pdf?: { isAvailable?: boolean; downloadLink?: string };
  };
}

function getServerGoogleBooksKey(): string {
  if (typeof process === 'undefined' || !process.env) return '';
  return (process.env.GOOGLE_BOOKS_API_KEY || '').trim();
}

export const googleBooksAdapter: DigitalLibraryAdapter = {
  id: 'googleBooks',
  sourceName: 'Google Books',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const q = ctx.query.trim();
    const cat = ctx.categoryTerm.trim();
    const term = q ? (cat ? `intitle:${q} ${cat}` : q) : cat || 'classics';
    const apiKey = getServerGoogleBooksKey();
    const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';
    const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
      term
    )}&filter=free-ebooks&startIndex=${(pageNum - 1) * 16}&maxResults=16${keyParam}`;

    try {
      const data = await fetchJsonWithTimeout<{ items?: GoogleBooksVolume[] }>(
        url,
        3800,
        ctx.signal
      );
      return (data.items || [])
        .filter((v) => v.volumeInfo?.title)
        .map((v) => {
          const info = v.volumeInfo!;
          const thumb = sanitizeExternalHttpUrl(
            (info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '').replace(
              /^http:\/\//i,
              'https://'
            )
          );
          return {
            id: `gb-${v.id}`,
            title: info.title!,
            author: info.authors?.join(', ') || 'Google Books Open',
            subjects: info.categories || ['Public Domain'],
            sources: ['Google Books'],
            formats: {
              pdf: sanitizeExternalHttpUrl(v.accessInfo?.pdf?.downloadLink),
              epub: sanitizeExternalHttpUrl(v.accessInfo?.epub?.downloadLink),
            },
            coverUrl: thumb,
            language: (info.language || 'en').slice(0, 2).toLowerCase(),
            downloadCount: 450,
            pageCount: info.pageCount,
            pageCountSource: info.pageCount ? 'catalog-estimate' : undefined,
            publishedYear: parsePublishedYear(info.publishedDate),
            rating: info.averageRating,
            previewUrl: sanitizeExternalHttpUrl(info.previewLink),
            description: info.description,
            publisher: info.publisher,
          };
        });
    } catch {
      return [];
    }
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (!q) return [];
    const apiKey = getServerGoogleBooksKey();
    const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';
    const cat = ctx.categoryTerm.trim();
    const gbUrl = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
      `intitle:${q}${cat ? ` subject:${cat}` : ''}`
    )}&maxResults=8${keyParam}`;

    try {
      const data = await fetchJsonWithTimeout<{ items?: GoogleBooksVolume[] }>(
        gbUrl,
        2200,
        ctx.signal
      );
      return (data.items || [])
        .filter((v) => v.volumeInfo?.title)
        .map((v) => {
          const info = v.volumeInfo!;
          const thumb = sanitizeExternalHttpUrl(
            (info.imageLinks?.smallThumbnail || info.imageLinks?.thumbnail || '').replace(
              /^http:\/\//i,
              'https://'
            )
          );
          return {
            id: `gb-${v.id}`,
            title: info.title!,
            author: info.authors?.[0] || 'Google Books',
            category: info.categories?.[0],
            subjects: info.categories || [],
            coverUrl: thumb,
            publishedYear: parsePublishedYear(info.publishedDate),
            source: 'Google Books',
            popularity: 300,
          };
        });
    } catch {
      return [];
    }
  },
};

/* -------------------------------------------------------------------------- */
/*  Wikisource Public Domain Texts Adapter                                    */
/* -------------------------------------------------------------------------- */

interface WikisourceSearchResponse {
  query?: {
    search?: Array<{
      pageid: number;
      title: string;
      wordcount?: number;
      snippet?: string;
    }>;
  };
}

function stripSearchHtmlTags(html?: string): string {
  return decodeBasicEntities(cleanWhitespace((html || '').replace(/<[^>]+>/g, ' ')));
}

export const wikisourceAdapter: DigitalLibraryAdapter = {
  id: 'wikisource',
  sourceName: 'Wikisource',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const q = ctx.query.trim();
    const cat = ctx.categoryTerm.trim();
    const term = q || cat || 'literature history';
    const url = `https://en.wikisource.org/w/api.php?action=query&list=search&srnamespace=0&srsearch=${encodeURIComponent(
      term
    )}&sroffset=${(pageNum - 1) * 10}&srlimit=10&format=json`;

    const data = await fetchJsonWithTimeout<WikisourceSearchResponse>(url, 3800, ctx.signal);
    return (data.query?.search || [])
      .filter((item) => item.title && !item.title.includes('/'))
      .map((item) => {
        const wikiSlug = encodeURIComponent(item.title.replace(/ /g, '_'));
        return {
          id: `wikisource-${item.pageid}`,
          title: item.title,
          author: 'Wikisource Archive',
          subjects: ['Wikisource', 'Public Domain'],
          sources: ['Wikisource'],
          formats: {},
          language: 'en',
          downloadCount: Math.max(120, Math.round((item.wordcount || 500) / 10)),
          previewUrl: `https://en.wikisource.org/wiki/${wikiSlug}`,
          description: stripSearchHtmlTags(item.snippet),
        };
      });
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (q.length < 2) return [];
    const url = `https://en.wikisource.org/w/api.php?action=query&list=search&srnamespace=0&srsearch=${encodeURIComponent(
      `intitle:${q}`
    )}&srlimit=6&format=json`;

    const data = await fetchJsonWithTimeout<WikisourceSearchResponse>(url, 2200, ctx.signal);
    return (data.query?.search || [])
      .filter((item) => item.title && !item.title.includes('/'))
      .map((item) => ({
        id: `wikisource-${item.pageid}`,
        title: item.title,
        author: 'Wikisource Archive',
        category: 'Wikisource · Public Domain',
        subjects: ['Wikisource', 'Public Domain'],
        source: 'Wikisource',
        popularity: Math.max(100, Math.round((item.wordcount || 400) / 8)),
      }));
  },
};
