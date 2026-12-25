import {
  findWorldLanguage,
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from '../../data/languages.ts';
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
  const combined = `${title} ${desc}`;
  const langMatch = combined.match(
    /\b(hindi|urdu|sanskrit|arabic|persian|farsi|bengali|marathi|gujarati|punjabi|tamil|telugu|kannada|malayalam|odia|oriya|nepali|french|german|spanish|portuguese|italian|russian|ukrainian|turkish|japanese|chinese|korean|indonesian|polish|dutch|greek|hebrew|latin)\b/i
  );
  const resolved = resolvePreferredBookLanguageCode(
    langMatch ? normalizeWorldLanguageCode(langMatch[1]) : undefined,
    lang,
    title,
    desc
  );
  return resolved || 'en';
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
    availableFormats: ['pdf', 'scanned_pdf', 'searchable_pdf'],
    scanInfo: {
      isScanned: true,
      hasSearchableText: true,
      ocrAvailable: true,
      ocrSource: 'Wikimedia Commons Scan',
    },
    accessInfo: {
      accessType: 'free_open',
      licenseLabel: 'Public Domain / Free Media · Wikimedia Commons',
      isDownloadable: true,
      legalAccessUrl: safeDescUrl || safePdfUrl,
    },
    coverUrl: safeThumb,
    language: inferLanguageHint(lang, title, descRaw),
    downloadCount: 380,
    pageCount,
    pageCountSource: pageCount ? 'catalog-estimate' : undefined,
    publishedYear: parsePublishedYear(dateRaw),
    previewUrl: safeDescUrl,
    description: descRaw ? descRaw.slice(0, 600) : undefined,
    publisher: 'Wikimedia Commons',
  };
}

function buildCommonsSearchString(ctx: LibraryQueryContext): string {
  const baseQ = (
    ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
  ).trim();
  const cleanQ = cleanBookSearchInput(baseQ || ctx.categoryTerm || '');
  if (!cleanQ) {
    const langName =
      ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
        ? findWorldLanguage(normalizeWorldLanguageCode(ctx.lang))?.name?.replace(/\s*\(.*\)$/, '') || ''
        : '';
    return langName ? `filetype:pdf ${langName} book` : '';
  }
  return `filetype:pdf ${cleanQ}`.trim();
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
