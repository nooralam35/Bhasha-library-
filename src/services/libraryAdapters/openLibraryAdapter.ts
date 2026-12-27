import {
  findWorldLanguage,
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import {
  extractEditionLabel,
  extractNormalizedVolumeKey,
  formatVolumeBadgeLabel,
  parseBookSearchQuery,
} from '../searchRelevance.ts';
import {
  cleanWhitespace,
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
  af: 'afr',
  am: 'amh',
  az: 'aze',
  be: 'bel',
  bg: 'bul',
  bs: 'bos',
  ca: 'cat',
  ceb: 'ceb',
  cy: 'wel',
  dv: 'div',
  eo: 'epo',
  et: 'est',
  eu: 'baq',
  ga: 'gle',
  gd: 'gla',
  gl: 'glg',
  ha: 'hau',
  hr: 'hrv',
  hy: 'arm',
  ig: 'ibo',
  is: 'ice',
  jv: 'jav',
  ka: 'geo',
  kk: 'kaz',
  km: 'khm',
  ku: 'kur',
  ky: 'kir',
  lb: 'ltz',
  lo: 'lao',
  lt: 'lit',
  lv: 'lav',
  mi: 'mao',
  mk: 'mac',
  mn: 'mon',
  mt: 'mlt',
  my: 'bur',
  ps: 'pus',
  qu: 'que',
  si: 'sin',
  sk: 'slo',
  sl: 'slv',
  so: 'som',
  sq: 'alb',
  sr: 'srp',
  su: 'sun',
  sw: 'swa',
  tg: 'tgk',
  tl: 'tgl',
  ug: 'uig',
  uz: 'uzb',
  xh: 'xho',
  yi: 'yid',
  yo: 'yor',
  zu: 'zul',
};

function resolveOpenLibraryLangCode(lang?: string): string | undefined {
  if (!lang || lang === 'all' || lang === 'auto') return undefined;
  const norm = normalizeWorldLanguageCode(lang);
  const short = norm.split('-')[0];
  const explicit = APP_TO_OPEN_LIBRARY_LANG[norm] || APP_TO_OPEN_LIBRARY_LANG[short];
  if (explicit) return explicit;
  const meta = findWorldLanguage(norm);
  if (meta?.ocrLang && /^[a-z]{3}$/i.test(meta.ocrLang)) {
    return meta.ocrLang.toLowerCase();
  }
  return undefined;
}

interface OpenLibraryRawDoc {
  key: string;
  title: string;
  author_name?: string[];
  publisher?: string[];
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
  'key,title,author_name,publisher,cover_i,cover_edition_key,edition_key,subject,language,ia,has_fulltext,ebook_access,edition_count,number_of_pages_median,first_publish_year,ratings_average';

const SUGGEST_FIELDS =
  'key,title,author_name,publisher,cover_i,cover_edition_key,edition_key,first_publish_year,ia,has_fulltext,ebook_access,language,number_of_pages_median,subject,edition_count';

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

export function mapOpenLibraryDoc(
  doc: OpenLibraryRawDoc,
  preferredLang?: string
): WorldBookResult {
  const iaId = pickPreferredOpenLibraryIaId(doc.ia);
  const accessRestricted =
    doc.ebook_access === 'borrowable' ||
    doc.ebook_access === 'printdisabled' ||
    doc.ebook_access === 'lending' ||
    doc.ebook_access === 'no_ebook';
  const publicStream = Boolean(
    iaId && !accessRestricted && (doc.ebook_access === 'public' || doc.has_fulltext)
  );
  const volLabel = formatVolumeBadgeLabel(undefined, doc.title, iaId);
  const previewUrl = sanitizeExternalHttpUrl(`https://openlibrary.org${doc.key}`);
  const publisherName = doc.publisher?.[0] ? cleanWhitespace(doc.publisher[0]).slice(0, 120) : undefined;
  const editionLabel =
    extractEditionLabel(doc.title) ||
    (doc.edition_count && doc.edition_count > 1 ? `${doc.edition_count} Editions` : undefined);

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
    availableFormats:
      publicStream && iaId
        ? doc.has_fulltext
          ? ['pdf', 'scanned_pdf', 'searchable_pdf', 'epub', 'txt']
          : ['pdf', 'scanned_pdf', 'epub', 'txt']
        : [],
    scanInfo: iaId
      ? {
          isScanned: true,
          hasSearchableText: Boolean(publicStream && doc.has_fulltext),
          ocrAvailable: Boolean(publicStream && doc.has_fulltext),
          ocrSource: publicStream && doc.has_fulltext ? 'Open Library / IA OCR' : undefined,
          ocrTextUrl:
            publicStream && doc.has_fulltext
              ? `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}_djvu.txt`
              : undefined,
        }
      : undefined,
    accessInfo: accessRestricted
      ? {
          accessType: 'borrow_or_paid',
          licenseLabel: 'Controlled Lending · Open Library',
          isDownloadable: false,
          copyrightNote: 'Borrow-only or print-disabled item — respect Open Library access restrictions.',
          legalAccessUrl: previewUrl,
        }
      : publicStream && iaId
      ? {
          accessType: 'free_open',
          licenseLabel: 'Public Domain / Open Access · Open Library',
          isDownloadable: true,
          legalAccessUrl: previewUrl,
        }
      : {
          accessType: 'preview_only',
          licenseLabel: 'Catalog Preview Only · Open Library',
          isDownloadable: false,
          legalAccessUrl: previewUrl,
        },
    coverUrl: sanitizeExternalHttpUrl(resolveOpenLibraryCover(doc, 'M')),
    language: resolvePreferredBookLanguageCode(doc.language, preferredLang, doc.title),
    downloadCount: (doc.edition_count || 0) * 1200,
    iaIdentifier: iaId,
    publisher: publisherName,
    edition: editionLabel,
    volumeInfo: volLabel,
    pageCount: doc.number_of_pages_median,
    pageCountSource: doc.number_of_pages_median ? 'catalog-estimate' : undefined,
    publishedYear: doc.first_publish_year,
    rating:
      typeof doc.ratings_average === 'number'
        ? Math.round(doc.ratings_average * 10) / 10
        : undefined,
    previewUrl,
  };
}

export function expandOpenLibraryDocVolumes(
  doc: OpenLibraryRawDoc,
  preferredLang?: string
): WorldBookResult[] {
  const primary = mapOpenLibraryDoc(doc, preferredLang);
  const list: WorldBookResult[] = [primary];

  const accessRestricted =
    doc.ebook_access === 'borrowable' ||
    doc.ebook_access === 'printdisabled' ||
    doc.ebook_access === 'lending' ||
    doc.ebook_access === 'no_ebook';
  const isPublic = !accessRestricted && (doc.ebook_access === 'public' || doc.has_fulltext);
  if (!isPublic || !Array.isArray(doc.ia) || doc.ia.length <= 1) {
    return list;
  }

  const seenIa = new Set<string>(primary.iaIdentifier ? [primary.iaIdentifier] : []);
  const primaryVolKey = extractNormalizedVolumeKey(primary.title, primary.volumeInfo, primary.iaIdentifier);
  const seenVolKeys = new Set<string>(primaryVolKey ? [primaryVolKey] : []);

  for (const iaId of doc.ia) {
    if (!iaId || /^bwb_/i.test(iaId) || seenIa.has(iaId)) continue;
    const volKey = extractNormalizedVolumeKey(undefined, undefined, iaId);
    if (!volKey || seenVolKeys.has(volKey)) continue;
    seenIa.add(iaId);
    seenVolKeys.add(volKey);

    const volLabel = formatVolumeBadgeLabel(undefined, undefined, iaId) || volKey.replace('-', ' ').toUpperCase();
    const titleHasVol = Boolean(extractNormalizedVolumeKey(doc.title, undefined, undefined));

    list.push({
      ...primary,
      id: `ol-${doc.key}-${volKey}`,
      title: titleHasVol ? doc.title : `${doc.title} (${volLabel})`,
      volumeInfo: volLabel,
      isPartialVolume: true,
      iaIdentifier: iaId,
      coverUrl:
        sanitizeExternalHttpUrl(`https://archive.org/services/img/${encodeURIComponent(iaId)}`) ||
        primary.coverUrl,
      formats: {
        epub: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.epub`,
        pdf: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.pdf`,
        txt: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}_djvu.txt`,
      },
      previewUrl: sanitizeExternalHttpUrl(`https://archive.org/details/${encodeURIComponent(iaId)}`) || primary.previewUrl,
    });
    if (list.length >= 24) break;
  }

  return list;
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
  mainParams.set('limit', '36');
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
    titleParams.set('limit', '24');
    titleParams.set('page', String(pageNum));
    titleParams.set('fields', SEARCH_FIELDS);
    if (olLang) {
      titleParams.set('language', olLang);
    }
    batches.push(fetchOpenLibraryBatch(titleParams, timeoutMs, ctx.signal));
  }

  if (!parsed.authorQuery && q && !isExpanded && q.split(/\s+/).length <= 4) {
    const authorParams = new URLSearchParams();
    authorParams.set('author', q);
    authorParams.set('has_fulltext', 'true');
    authorParams.set('limit', '24');
    authorParams.set('page', String(pageNum));
    authorParams.set('fields', SEARCH_FIELDS);
    if (olLang) {
      authorParams.set('language', olLang);
    }
    batches.push(fetchOpenLibraryBatch(authorParams, timeoutMs, ctx.signal));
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

  const shouldExpandVolumes = ctx.query.trim().length >= 2;
  const results = Array.from(dedupedDocs.values()).flatMap((doc) =>
    shouldExpandVolumes
      ? expandOpenLibraryDocVolumes(doc, ctx.lang)
      : [mapOpenLibraryDoc(doc, ctx.lang)]
  );
  return results.filter((book) => hasWorkingBookLink(book));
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
        const mapped = mapOpenLibraryDoc(doc, ctx.lang);
        const hasFormats = hasWorkingBookLink(mapped);
        candidates.push({
          id: mapped.id,
          title: mapped.title,
          author: mapped.author,
          category: doc.subject?.[0],
          subjects: doc.subject || [],
          coverUrl: sanitizeExternalHttpUrl(resolveOpenLibraryCover(doc, 'M')) || mapped.coverUrl,
          publishedYear: doc.first_publish_year,
          source: 'Open Library',
          iaIdentifier: mapped.iaIdentifier,
          formats: hasFormats ? mapped.formats : undefined,
          previewUrl: mapped.previewUrl,
          language: mapped.language,
          pageCount: mapped.pageCount,
          book: hasFormats ? mapped : undefined,
          popularity: (doc.edition_count || 1) * 500 + (hasFormats ? 1500 : 0),
        });
      }
    }
    return candidates;
  },
};
