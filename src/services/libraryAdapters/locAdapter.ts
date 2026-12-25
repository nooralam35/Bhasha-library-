import {
  findWorldLanguage,
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import {
  cleanBookSearchInput,
  detectPartialVolumeMarker,
  extractEditionLabel,
  formatVolumeBadgeLabel,
} from '../searchRelevance.ts';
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

interface LocResourceEntry {
  pdf?: string;
  url?: string;
  caption?: string;
  files?: Array<Array<{ url?: string; mimetype?: string }>>;
}

interface LocRawResult {
  id?: string;
  url?: string;
  title?: string;
  contributor?: string[];
  creator?: string | string[];
  date?: string;
  description?: string[];
  subject?: string[];
  language?: string[];
  image_url?: string[];
  partof?: string[];
  online_format?: string[];
  resources?: LocResourceEntry[];
  item?: {
    title?: string;
    contributors?: string[];
    created_published?: string[];
    notes?: string[];
    rights?: string[];
    call_number?: string[];
  };
}

interface LocSearchResponse {
  results?: LocRawResult[];
}

function pickLocPdfUrl(item: LocRawResult): string | undefined {
  for (const res of item.resources || []) {
    const directPdf = sanitizeExternalHttpUrl(res.pdf);
    if (directPdf) return directPdf;
    for (const fileGroup of res.files || []) {
      for (const f of fileGroup || []) {
        if (
          f.url &&
          ((f.mimetype || '').toLowerCase().includes('pdf') || /\.pdf(?:\?|$)/i.test(f.url))
        ) {
          const safe = sanitizeExternalHttpUrl(f.url);
          if (safe) return safe;
        }
      }
    }
    if (res.url && /\.pdf(?:\?|$)/i.test(res.url)) {
      const safe = sanitizeExternalHttpUrl(res.url);
      if (safe) return safe;
    }
  }
  return undefined;
}

function inferLocPublisher(item: LocRawResult): string | undefined {
  const pubRaw = item.item?.created_published?.[0] || item.partof?.[0];
  if (!pubRaw) return 'Library of Congress';
  const cleaned = cleanWhitespace(pubRaw).slice(0, 120);
  return cleaned || 'Library of Congress';
}

export function mapLocResultToBook(
  item: LocRawResult,
  preferredLang?: string
): WorldBookResult | null {
  const title = cleanWhitespace(item.title || item.item?.title);
  if (!title || title.length < 2) return null;

  const pdfUrl = pickLocPdfUrl(item);
  if (!pdfUrl) return null;

  const rawId = (item.id || item.url || title).replace(/[^a-zA-Z0-9_-]+/g, '-').slice(-48);
  const contributors =
    (item.contributor && item.contributor.length > 0
      ? item.contributor
      : Array.isArray(item.creator)
      ? item.creator
      : item.creator
      ? [item.creator]
      : item.item?.contributors) || [];
  const author = cleanWhitespace(contributors.slice(0, 2).join(', ')) || 'Library of Congress';
  const coverUrl = sanitizeExternalHttpUrl(item.image_url?.[0]);
  const previewUrl = sanitizeExternalHttpUrl(item.url || item.id);
  const description = cleanWhitespace(
    (item.description || item.item?.notes || []).slice(0, 2).join(' ')
  ).slice(0, 700);
  const volMeta = detectPartialVolumeMarker(title);
  const volumeInfo = formatVolumeBadgeLabel(volMeta.volumeLabel, title);
  const langCode = resolvePreferredBookLanguageCode(item.language, preferredLang, title, description);
  const onlineFormats = (item.online_format || []).map((f) => f.toLowerCase());
  const hasFullText = onlineFormats.some((f) => f.includes('full text') || f.includes('ocr'));

  return {
    id: `loc-${rawId}`,
    title,
    author,
    subjects: (item.subject || ['Library of Congress', 'Digitized Book']).slice(0, 6),
    sources: ['Library of Congress'],
    formats: { pdf: pdfUrl },
    availableFormats: hasFullText ? ['pdf', 'scanned_pdf', 'searchable_pdf'] : ['pdf', 'scanned_pdf'],
    scanInfo: {
      isScanned: true,
      hasSearchableText: true,
      ocrAvailable: true,
      ocrSource: 'Library of Congress Digitized OCR',
    },
    accessInfo: {
      accessType: 'free_open',
      licenseLabel: 'Public Domain · Library of Congress',
      isDownloadable: true,
      copyrightNote: item.item?.rights?.[0]
        ? cleanWhitespace(item.item.rights[0]).slice(0, 240)
        : 'Digitized open-access collection at loc.gov.',
      legalAccessUrl: previewUrl || pdfUrl,
    },
    coverUrl,
    language: langCode,
    downloadCount: 620,
    publishedYear: parsePublishedYear(item.date || item.item?.created_published?.[0]),
    previewUrl,
    description: description || undefined,
    publisher: inferLocPublisher(item),
    edition: extractEditionLabel(title),
    volumeInfo,
    isPartialVolume: volMeta.isPartial || undefined,
  };
}

function buildLocLanguageParam(lang?: string): string {
  if (!lang || lang === 'all' || lang === 'auto') return '';
  const norm = normalizeWorldLanguageCode(lang);
  const meta = findWorldLanguage(norm);
  const name = meta?.name?.replace(/\s*\(.*\)$/, '').toLowerCase();
  if (!name) return '';
  return `&fa=${encodeURIComponent(`language:${name}`)}`;
}

export const locAdapter: DigitalLibraryAdapter = {
  id: 'loc',
  sourceName: 'Library of Congress',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const baseQ = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const cleanQ = cleanBookSearchInput(baseQ || ctx.categoryTerm || 'world history literature');
    const pageNum = Math.max(1, ctx.page || 1);
    const langFa = buildLocLanguageParam(ctx.lang);
    const url = `https://www.loc.gov/books/?q=${encodeURIComponent(
      cleanQ
    )}&fa=online-format:pdf${langFa}&fo=json&c=16&sp=${pageNum}`;

    const data = await fetchJsonWithTimeout<LocSearchResponse>(
      url,
      Math.min(5500, DEFAULT_HTTP_TIMEOUT_MS),
      ctx.signal
    );

    return (data.results || [])
      .map((item) => mapLocResultToBook(item, ctx.lang))
      .filter((b): b is WorldBookResult => Boolean(b))
      .filter(hasWorkingBookLink);
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const cleanQ = cleanBookSearchInput(ctx.query);
    if (cleanQ.length < 2) return [];
    const url = `https://www.loc.gov/books/?q=${encodeURIComponent(
      cleanQ
    )}&fa=online-format:pdf&fo=json&c=6&sp=1`;

    const data = await fetchJsonWithTimeout<LocSearchResponse>(url, 2500, ctx.signal);
    const books = (data.results || [])
      .map((item) => mapLocResultToBook(item, ctx.lang))
      .filter((b): b is WorldBookResult => Boolean(b))
      .filter(hasWorkingBookLink);

    return books.map((book) => ({
      id: book.id,
      title: book.title,
      author: book.author,
      category: book.subjects[0] || 'Library of Congress',
      subjects: book.subjects,
      coverUrl: book.coverUrl,
      publishedYear: book.publishedYear,
      source: 'Library of Congress',
      formats: book.formats,
      previewUrl: book.previewUrl,
      language: book.language,
      pageCount: book.pageCount,
      book,
      popularity: book.downloadCount || 600,
    }));
  },
};
