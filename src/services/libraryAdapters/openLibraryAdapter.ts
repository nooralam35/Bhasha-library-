import { normalizeWorldLanguageCode } from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import { parseBookSearchQuery } from '../searchRelevance.ts';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  fetchJsonWithTimeout,
  hasWorkingBookLink,
  sanitizeExternalHttpUrl,
} from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

const APP_TO_OPEN_LIBRARY_LANG: Record<string, string> = {
  en: 'eng',
  hi: 'hin',
  ur: 'urd',
  ar: 'ara',
  fa: 'per',
  bn: 'ben',
  ta: 'tam',
  te: 'tel',
  mr: 'mar',
  gu: 'guj',
  pa: 'pan',
  kn: 'kan',
  ml: 'mal',
  or: 'ori',
  as: 'asm',
  ne: 'nep',
  sa: 'san',
  fr: 'fre',
  de: 'ger',
  es: 'spa',
  pt: 'por',
  ru: 'rus',
  it: 'ita',
  nl: 'dut',
  pl: 'pol',
  uk: 'ukr',
  he: 'heb',
  el: 'gre',
  tr: 'tur',
  zh: 'chi',
  ja: 'jpn',
  ko: 'kor',
  id: 'ind',
  ms: 'may',
  th: 'tha',
  vi: 'vie',
  sv: 'swe',
  no: 'nor',
  da: 'dan',
  fi: 'fin',
  cs: 'cze',
  ro: 'rum',
  hu: 'hun',
  la: 'lat',
};

function resolveOpenLibraryLangCode(lang?: string): string | undefined {
  if (!lang || lang === 'all' || lang === 'auto') return undefined;
  const norm = normalizeWorldLanguageCode(lang);
  const short = norm.split('-')[0];
  return APP_TO_OPEN_LIBRARY_LANG[norm] || APP_TO_OPEN_LIBRARY_LANG[short];
}

interface OpenLibraryRawDoc {
  key: string;
  title: string;
  author_name?: string[];
  cover_i?: number;
  cover_edition_key?: string;
  edition_key?: string[];
  subject?: string[];
  language?: string[];
  ia?: string[];
  has_fulltext?: boolean;
  ebook_access?: string;
  edition_count?: number;
  number_of_pages_median?: number;
  first_publish_year?: number;
  ratings_average?: number;
}

interface OpenLibrarySearchResponse {
  docs?: OpenLibraryRawDoc[];
}

const SEARCH_FIELDS =
  'key,title,author_name,cover_i,cover_edition_key,edition_key,subject,language,ia,has_fulltext,ebook_access,edition_count,number_of_pages_median,first_publish_year,ratings_average';

const SUGGEST_FIELDS =
  'key,title,author_name,cover_i,cover_edition_key,edition_key,first_publish_year,ia,subject,edition_count';

function resolveOpenLibraryCover(
  doc: OpenLibraryRawDoc,
  size: 'S' | 'M' = 'M'
): string | undefined {
  const iaId = doc.ia?.[0];
  const olidForCover = doc.cover_edition_key || doc.edition_key?.[0];
  if (doc.cover_i) {
    return `https://covers.openlibrary.org/b/id/${doc.cover_i}-${size}.jpg`;
  }
  if (doc.cover_edition_key) {
    return `https://covers.openlibrary.org/b/olid/${encodeURIComponent(
      doc.cover_edition_key
    )}-${size}.jpg`;
  }
  if (iaId) {
    return `https://archive.org/services/img/${encodeURIComponent(iaId)}`;
  }
  if (olidForCover) {
    return `https://covers.openlibrary.org/b/olid/${encodeURIComponent(
      olidForCover
    )}-${size}.jpg`;
  }
  return undefined;
}

export function pickPreferredOpenLibraryIaId(iaList?: string[]): string | undefined {
  if (!iaList || iaList.length === 0) return undefined;
  return (
    iaList.find(
      (id) =>
        !/^bwb_/i.test(id) &&
        !/(?:^|[_-])(?:vol|pt|part|v)[._-]?\d+/i.test(id) &&
        !/study\d{2}/i.test(id) &&
        !/0[1-9](?:elio|uoft|iala|goog|rich)/i.test(id)
    ) ||
    iaList.find((id) => !/^bwb_/i.test(id) && !/(?:^|[_-])(?:vol|pt|part|v)[._-]?\d+/i.test(id)) ||
    iaList.find((id) => !/^bwb_/i.test(id)) ||
    iaList[0]
  );
}

export function mapOpenLibraryDoc(doc: OpenLibraryRawDoc): WorldBookResult {
  const iaId = pickPreferredOpenLibraryIaId(doc.ia);
  const accessRestricted =
    doc.ebook_access === 'borrowable' ||
    doc.ebook_access === 'printdisabled' ||
    doc.ebook_access === 'lending' ||
    doc.ebook_access === 'no_ebook';
  const publicStream = Boolean(
    iaId && !accessRestricted && (doc.ebook_access === 'public' || doc.has_fulltext)
  );

  return {
    id: `ol-${doc.key}`,
    title: doc.title,
    author: doc.author_name?.[0] || 'Open Library Author',
    subjects: (doc.subject || []).slice(0, 6),
    sources: ['Open Library'],
    formats:
      publicStream && iaId
        ? {
            epub: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.epub`,
            pdf: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.pdf`,
            txt: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}_djvu.txt`,
          }
        : {},
    coverUrl: sanitizeExternalHttpUrl(resolveOpenLibraryCover(doc, 'M')),
    language: normalizeWorldLanguageCode(doc.language?.[0]) || 'en',
    downloadCount: (doc.edition_count || 0) * 1200,
    iaIdentifier: iaId,
    pageCount: doc.number_of_pages_median,
    pageCountSource: doc.number_of_pages_median ? 'catalog-estimate' : undefined,
    publishedYear: doc.first_publish_year,
    rating:
      typeof doc.ratings_average === 'number'
        ? Math.round(doc.ratings_average * 10) / 10
        : undefined,
    previewUrl: sanitizeExternalHttpUrl(`https://openlibrary.org${doc.key}`),
  };
}

async function fetchOpenLibraryBatch(
  params: URLSearchParams,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<OpenLibraryRawDoc[]> {
  const data = await fetchJsonWithTimeout<OpenLibrarySearchResponse>(
    `https://openlibrary.org/search.json?${params.toString()}`,
    timeoutMs,
    signal
  );
  return data.docs || [];
}

export async function searchOpenLibrary(
  ctx: LibraryQueryContext,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS
): Promise<WorldBookResult[]> {
  const parsed = parseBookSearchQuery(ctx.query);
  const isExpanded = Boolean(ctx.expansion?.isExpandedEducationQuery && ctx.expansion.coreQuery);
  const q = isExpanded ? ctx.expansion!.coreQuery : parsed.cleaned;
  const expandedMain = isExpanded
    ? (ctx.expansion!.expandedQueries[0] || ctx.expansion!.coreQuery).replace(/"/g, '').trim()
    : q;
  const titleQ = isExpanded ? ctx.expansion!.coreQuery : parsed.titleQuery || q;
  const cat = ctx.categoryTerm.trim();
  const pageNum = Math.max(1, ctx.page || 1);
  const olLang = resolveOpenLibraryLangCode(ctx.lang);

  const catOrQuery = cat
    ? cat
        .split(/\s+/)
        .map((w) => w.trim())
        .filter(Boolean)
        .slice(0, 4)
        .join(' OR ')
    : '';

  const mainParams = new URLSearchParams();
  mainParams.set('q', expandedMain || q || catOrQuery || 'world classics');
  mainParams.set('has_fulltext', 'true');
  mainParams.set('limit', '24');
  mainParams.set('page', String(pageNum));
  mainParams.set('fields', SEARCH_FIELDS);
  if (olLang) {
    mainParams.set('language', olLang);
  }

  const batches: Array<Promise<OpenLibraryRawDoc[]>> = [
    fetchOpenLibraryBatch(mainParams, timeoutMs, ctx.signal),
  ];

  if (titleQ) {
    const titleParams = new URLSearchParams();
    titleParams.set('title', titleQ);
    if (parsed.authorQuery) {
      titleParams.set('author', parsed.authorQuery);
    }
    titleParams.set('has_fulltext', 'true');
    titleParams.set('limit', '16');
    titleParams.set('page', String(pageNum));
    titleParams.set('fields', SEARCH_FIELDS);
    if (olLang) {
      titleParams.set('language', olLang);
    }
    batches.push(fetchOpenLibraryBatch(titleParams, timeoutMs, ctx.signal));
  }

  const settled = await Promise.allSettled(batches);
  const dedupedDocs = new Map<string, OpenLibraryRawDoc>();
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const doc of res.value) {
      if (doc.key && doc.title && !dedupedDocs.has(doc.key)) {
        dedupedDocs.set(doc.key, doc);
      }
    }
  }

  return Array.from(dedupedDocs.values())
    .map(mapOpenLibraryDoc)
    .filter((book) => hasWorkingBookLink(book));
}

export const openLibraryAdapter: DigitalLibraryAdapter = {
  id: 'openLibrary',
  sourceName: 'Open Library',
  supportsEmptyBrowse: true,
  search: (ctx) => searchOpenLibrary(ctx, DEFAULT_HTTP_TIMEOUT_MS),
  suggest: async (ctx): Promise<UnifiedBookSuggestionCandidate[]> => {
    const parsed = parseBookSearchQuery(ctx.query);
    const q = parsed.cleaned;
    const titleQ = parsed.titleQuery || q;
    const cat = ctx.categoryTerm.trim();
    const olLang = resolveOpenLibraryLangCode(ctx.lang);

    const titleParams = new URLSearchParams({
      title: titleQ,
      limit: '10',
      fields: SUGGEST_FIELDS,
    });
    if (parsed.authorQuery) {
      titleParams.set('author', parsed.authorQuery);
    }
    const generalParams = new URLSearchParams({
      q: q || cat,
      limit: '8',
      fields: SUGGEST_FIELDS,
    });
    if (olLang) {
      titleParams.set('language', olLang);
      generalParams.set('language', olLang);
    }

    const settled = await Promise.allSettled([
      fetchOpenLibraryBatch(titleParams, 2400, ctx.signal),
      fetchOpenLibraryBatch(generalParams, 2400, ctx.signal),
    ]);

    const candidates: UnifiedBookSuggestionCandidate[] = [];
    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      for (const doc of res.value) {
        if (!doc.title) continue;
        candidates.push({
          id: `ol-${doc.key}`,
          title: doc.title,
          author: doc.author_name?.[0] || 'Open Library Author',
          category: doc.subject?.[0],
          subjects: doc.subject || [],
          coverUrl: sanitizeExternalHttpUrl(resolveOpenLibraryCover(doc, 'S')),
          publishedYear: doc.first_publish_year,
          source: 'Open Library',
          iaIdentifier: doc.ia?.[0],
          popularity: (doc.edition_count || 1) * 500,
        });
      }
    }
    return candidates;
  },
};
