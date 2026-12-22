import { findWorldLanguage, normalizeWorldLanguageCode } from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import { cleanBookSearchInput } from '../searchRelevance.ts';
import {
  cleanWhitespace,
  DEFAULT_HTTP_TIMEOUT_MS,
  fetchJsonWithTimeout,
  hasWorkingBookLink,
  parsePublishedYear,
  sanitizeExternalHttpUrl,
} from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

interface WikimediaImageInfo {
  url?: string;
  descriptionurl?: string;
  thumburl?: string;
  size?: number;
  width?: number;
  height?: number;
  mime?: string;
  pagecount?: number;
  extmetadata?: {
    Artist?: { value?: string };
    ImageDescription?: { value?: string };
    DateTimeOriginal?: { value?: string };
    DateTime?: { value?: string };
  };
}

interface WikimediaPage {
  pageid: number;
  title: string;
  imageinfo?: WikimediaImageInfo[];
}

interface WikimediaCommonsResponse {
  query?: {
    pages?: Record<string, WikimediaPage>;
  };
}

function stripTags(raw?: string): string {
  return cleanWhitespace((raw || '').replace(/<[^>]+>/g, ' '));
}

function cleanWikimediaBookTitle(rawTitle: string): string {
  return cleanWhitespace(
    rawTitle
      .replace(/^File:/i, '')
      .replace(/\.(?:pdf|djvu)$/i, '')
      .replace(/[_]+/g, ' ')
  );
}

function inferLanguageHint(lang?: string, title = '', desc = ''): string {
  if (lang && lang !== 'all' && lang !== 'auto') {
    return normalizeWorldLanguageCode(lang) || 'en';
  }
  const combined = `${title} ${desc}`;
  if (/[\u0900-\u097F]/.test(combined)) return 'hi';
  if (/[\u0600-\u06FF]/.test(combined)) return 'ur';
  if (/[\u0980-\u09FF]/.test(combined)) return 'bn';
  if (/[\u0B80-\u0BFF]/.test(combined)) return 'ta';
  const langMatch = combined.match(/\b(hindi|urdu|sanskrit|arabic|bengali|marathi|tamil|telugu|french|german|spanish|russian)\b/i);
  if (langMatch) {
    const code = normalizeWorldLanguageCode(langMatch[1]);
    if (code) return code;
  }
  return 'en';
}

function mapWikimediaPageToBook(page: WikimediaPage, lang?: string): WorldBookResult | null {
  const info = page.imageinfo?.[0];
  if (!info?.url) return null;
  const mime = (info.mime || '').toLowerCase();
  const isPdf = mime === 'application/pdf' || /\.pdf(?:\?|$)/i.test(info.url);
  if (!isPdf) return null;

  const title = cleanWikimediaBookTitle(page.title);
  if (!title || title.length < 2) return null;

  const authorRaw = stripTags(info.extmetadata?.Artist?.value);
  const descRaw = stripTags(info.extmetadata?.ImageDescription?.value);
  const dateRaw = stripTags(
    info.extmetadata?.DateTimeOriginal?.value || info.extmetadata?.DateTime?.value
  );

  const safePdfUrl = sanitizeExternalHttpUrl(info.url);
  if (!safePdfUrl) return null;

  const safeThumb = sanitizeExternalHttpUrl(info.thumburl);
  const safeDescUrl = sanitizeExternalHttpUrl(info.descriptionurl);
  const pageCount =
    typeof info.pagecount === 'number' && info.pagecount > 0 && info.pagecount <= 50000
      ? Math.round(info.pagecount)
      : undefined;

  return {
    id: `wmcommons-${page.pageid}`,
    title,
    author: authorRaw ? authorRaw.slice(0, 90) : 'Wikimedia Commons Scan',
    subjects: ['Scanned Book', 'Wikimedia Commons', 'Original Scan'],
    sources: ['Wikimedia Commons'],
    formats: {
      pdf: safePdfUrl,
    },
    coverUrl: safeThumb,
    language: inferLanguageHint(lang, title, descRaw),
    downloadCount: 380,
    pageCount,
    pageCountSource: pageCount ? 'catalog-estimate' : undefined,
    publishedYear: parsePublishedYear(dateRaw),
    previewUrl: safeDescUrl,
    description: descRaw ? descRaw.slice(0, 600) : undefined,
  };
}

function buildCommonsSearchString(ctx: LibraryQueryContext): string {
  const baseQ = (
    ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
  ).trim();
  const cleanQ = cleanBookSearchInput(baseQ || ctx.categoryTerm || '');
  if (!cleanQ) return '';
  const langName =
    ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
      ? findWorldLanguage(normalizeWorldLanguageCode(ctx.lang))?.name?.replace(/\s*\(.*\)$/, '') || ''
      : '';
  const langToken = langName && !cleanQ.toLowerCase().includes(langName.toLowerCase()) ? ` ${langName}` : '';
  return `filetype:pdf ${cleanQ}${langToken}`.trim();
}

export const wikimediaCommonsAdapter: DigitalLibraryAdapter = {
  id: 'wikimediaCommons',
  sourceName: 'Wikimedia Commons',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const searchStr = buildCommonsSearchString(ctx);
    const effectiveSearch = searchStr || 'filetype:pdf book history literature';
    const pageNum = Math.max(1, ctx.page || 1);
    const offset = (pageNum - 1) * 12;

    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: effectiveSearch,
      gsrlimit: '12',
      gsroffset: String(offset),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata|pagecount',
      iiurlwidth: '400',
      format: 'json',
      origin: '*',
    });

    const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
    const data = await fetchJsonWithTimeout<WikimediaCommonsResponse>(
      url,
      Math.min(5500, DEFAULT_HTTP_TIMEOUT_MS),
      ctx.signal
    );

    const pages = Object.values(data.query?.pages || {});
    return pages
      .map((page) => mapWikimediaPageToBook(page, ctx.lang))
      .filter((b): b is WorldBookResult => Boolean(b))
      .filter(hasWorkingBookLink);
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (q.length < 2) return [];
    const searchStr = buildCommonsSearchString(ctx);
    if (!searchStr) return [];

    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: searchStr,
      gsrlimit: '6',
      prop: 'imageinfo',
      iiprop: 'url|mime|extmetadata|pagecount',
      iiurlwidth: '300',
      format: 'json',
      origin: '*',
    });

    const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
    const data = await fetchJsonWithTimeout<WikimediaCommonsResponse>(url, 2400, ctx.signal);
    const pages = Object.values(data.query?.pages || {});
    const books = pages
      .map((page) => mapWikimediaPageToBook(page, ctx.lang))
      .filter((b): b is WorldBookResult => Boolean(b))
      .filter(hasWorkingBookLink);

    return books.map((book) => ({
      id: book.id,
      title: book.title,
      author: book.author,
      category: 'Scanned Book',
      subjects: book.subjects,
      coverUrl: book.coverUrl,
      publishedYear: book.publishedYear,
      source: 'Wikimedia Commons',
      formats: book.formats,
      previewUrl: book.previewUrl,
      language: book.language,
      pageCount: book.pageCount,
      book,
      popularity: book.downloadCount || 350,
    }));
  },
};
