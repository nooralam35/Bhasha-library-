import * as pdfjsLib from 'pdfjs-dist';
import { findWorldLanguage } from '../data/languages';
import { createSafeId } from '../utils/id';
import { sanitizeBookTitle } from '../utils/bookTitle';
import {
  triggerBlobDownload,
  triggerProxyUrlDownload,
} from '../utils/sandboxDownload';
import { generateTypographicCoverSvg, imageBlobToCroppedWebp } from './coverCropper';
import { isHtmlFallbackResponse, resolveApiUrl } from './platformConfig';
import { getOptimizationPolicy } from './resourceOptimizer';
import {
  detectTextLanguage,
  ensureBookHasOriginalPdf,
  extractChaptersFromPlainText,
  parseEpubBook,
  parsePdfBook,
  parsePdfBookDirectNoOcr,
  verifyPdfIntegrity,
  type ParseProgressCallback,
  type VerifiedPdfResult,
} from './parsers';
import { buildPdfRangeUrlParams, ensurePdfWorkerConfigured } from './pdfConfig';
import {
  googleBooksAdapter,
  oapenAdapter,
  standardEbooksAdapter,
  wikisourceAdapter,
} from './libraryAdapters/academicAndCuratedAdapters';
import { arxivAdapter } from './libraryAdapters/arxivAdapter';
import {
  aggregateBookTitleSuggestions,
  rankSuggestionCandidates,
  REPOSITORY_TIMEOUT_MS,
  runWithIndependentTimeout,
} from './libraryAdapters/aggregator';
import { gutendexAdapter } from './libraryAdapters/gutendexAdapter';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  DOWNLOAD_HTTP_TIMEOUT_MS,
  fetchResponseWithCorsFallback,
  filterVerifiedWorkingResults,
  hasWorkingBookLink,
  isValidBookFormatUrl,
  normalizeAndValidateWorldBook,
  prepareNormalizedBookHandoff,
  sanitizeBookFormatUrl,
  toNormalizedWorldBook,
} from './libraryAdapters/httpClient';
import { internetArchiveAdapter } from './libraryAdapters/internetArchiveAdapter';
import { locAdapter } from './libraryAdapters/locAdapter';
import {
  libreTextsAdapter,
  ncertAdapter,
  openStaxAdapter,
} from './libraryAdapters/openEducationAdapters';
import { openLibraryAdapter } from './libraryAdapters/openLibraryAdapter';
import {
  coreAdapter,
  ncbiAdapter,
  storyWeaverAdapter,
} from './libraryAdapters/scienceAndStoriesAdapters';
import { wikimediaCommonsAdapter } from './libraryAdapters/wikimediaCommonsAdapter';
import type { ExternalLibraryId, LibraryQueryContext } from './libraryAdapters/types';

const SEARCH_ORCHESTRATOR_TIMEOUT_MS = DEFAULT_HTTP_TIMEOUT_MS + 12_000;

export {
  filterVerifiedWorkingResults,
  hasWorkingBookLink,
  isValidBookFormatUrl,
  normalizeAndValidateWorldBook,
  prepareNormalizedBookHandoff,
  sanitizeBookFormatUrl,
  toNormalizedWorldBook,
};
import {
  autocorrectBookSearchQuery,
  cleanBookSearchInput,
  expandStudentSearchQuery,
  extractNormalizedEditionKey,
  extractNormalizedVolumeKey,
  extractParentBookTitle,
  extractVolumeSortOrder,
  filterBooksStrictlyByGenre,
  formatVolumeBadgeLabel,
  getCategoryMatchKeywords,
  getCategoryUpstreamTerm,
  identifyPrimaryGenre,
  isWeakExternalPdfUrl,
  normalizeAuthorNameForMatch,
  normalizeSearchText,
  scoreDirectFormatLinkQuality,
  scorePdfEditionQuality,
  scoreWorldBookRelevance,
} from './searchRelevance';
import { translateParagraphsAligned, translateTextCascaded } from './translator';
import {
  prewarmWorldBookFormats,
  resolveVerifiedFormatsDetailed,
  type ResolvedWorldFormats,
} from './formatResolution';
import { createSearchMultiLayerCache } from './multiLayerCache';
import {
  WORLD_BOOK_CATEGORIES,
  type AggregatedBookGroup,
  type BookRecord,
  type QueryCorrectionInfo,
  type TranslationMode,
  type WorldBookFormats,
  type WorldBookResult,
} from '../types';

export { prewarmWorldBookFormats, resolveVerifiedFormatsDetailed, type ResolvedWorldFormats };

const GENERIC_AUTHOR_FOR_DEDUP_RE =
  /^(?:internet archive|open library author|public domain author|google books open|wikisource archive|open archive|unknown author|unknown|anonymous|various)$/i;

const TITLE_EDITION_STRIP_RE =
  /(?:\s*[,;:\-–—(\[]*\s*(?:\b(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|revised|enlarged|expanded|updated|annotated|illustrated|critical|complete|abridged|unabridged|new|standard|student|centenary|definitive|collector'?s|bilingual|pocket|original|classic)\s+ed(?:ition)?\b|\bcomplete\s+works\b)\s*[\])]?)+/gi;

const TITLE_VOLUME_STRIP_RE =
  /(?:\s*[,;:\-–—(\[]*\s*(?:\b(?:vol(?:ume)?s?|v|pt|part|tome|bk|book|bhag|khand|kanda|parva|jild|hissa|teil|band|fasc(?:icle)?)\s*\.?\s*(?:xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})\b|(?:भाग|खण्ड|खंड|पर्व|अध्याय|جلد|حصہ|باب)\s*[-–:.]?\s*(?:[०-९]{1,3}|[۰-۹]{1,3}|[٠-٩]{1,3}|\d{1,3}))\s*[\])]?)+/giu;

function normalizeTitleForDedup(title: string): string {
  const withoutExt = (title || '')
    .replace(/\.(pdf|epub|txt|djvu)\b/gi, ' ')
    .replace(/\s+\bby\b\s+[^:([\]]+$/i, '')
    .replace(TITLE_EDITION_STRIP_RE, ' ')
    .trim();
  const beforeSubtitle = withoutExt.split(/[:(\[]/)[0].replace(TITLE_VOLUME_STRIP_RE, ' ');
  return normalizeSearchText(beforeSubtitle)
    .replace(/^(the|a|an|al|el|la|le|les)\s+/i, '')
    .trim();
}

function extractAuthorSurname(author: string): string {
  return normalizeAuthorNameForMatch(author).dedupKey || 'generic';
}

function normalizeBookLangForDedup(lang?: string): string {
  const clean = (lang || '').trim().toLowerCase();
  if (!clean || clean === 'all' || clean === 'auto') return 'en';
  return clean.split('-')[0] || 'en';
}

function buildDedupKey(title: string, author: string): string {
  return `${normalizeTitleForDedup(title)}::${extractAuthorSurname(author)}`;
}

function buildClientAdapterContext(
  query: string,
  category: string,
  signal?: AbortSignal,
  page = 1,
  lang = 'all'
): LibraryQueryContext {
  const cat = (category || 'All Books').trim() || 'All Books';
  const cleaned = cleanBookSearchInput(query);
  const expansion = expandStudentSearchQuery(cleaned, cat);
  return {
    query: cleaned,
    category: cat,
    categoryTerm: getCategoryUpstreamTerm(cat),
    categoryKeywords: getCategoryMatchKeywords(cat),
    expansion,
    lang: (lang || 'all').trim() || 'all',
    page: Math.max(1, page),
    signal,
  };
}

export interface FederatedSearchResponse {
  results: WorldBookResult[];
  activeSources: string[];
  failedSources: string[];
  failedSourceIds?: ExternalLibraryId[];
  resolvedPrimaryGenre?: string;
  queryCorrection?: QueryCorrectionInfo;
  page: number;
  hasMore: boolean;
  sourceCounts: {
    archive: number;
    openLibrary: number;
    gutenberg: number;
    loc?: number;
    arxiv: number;
    oapen: number;
    standardEbooks: number;
    googleBooks: number;
    wikisource: number;
    openStax?: number;
    libreTexts?: number;
    ncert?: number;
    ncbi?: number;
    core?: number;
    storyWeaver?: number;
    wikimediaCommons?: number;
    globalWeb?: number;
  };
}

export const WORLD_SOURCE_LABELS: Record<ExternalLibraryId, string> = {
  gutendex: 'Gutendex',
  openLibrary: 'Open Library',
  internetArchive: 'Internet Archive',
  loc: 'Library of Congress',
  oapen: 'OAPEN / DOAB',
  openStax: 'OpenStax',
  libreTexts: 'LibreTexts',
  ncert: 'NCERT Books',
  arxiv: 'arXiv Open',
  ncbi: 'NCBI / Europe PMC',
  core: 'CORE Open',
  standardEbooks: 'Standard Ebooks',
  googleBooks: 'Google Books',
  wikisource: 'Wikisource',
  storyWeaver: 'StoryWeaver',
  wikimediaCommons: 'Wikimedia Commons',
  globalWeb: 'Global Web Scan',
};

// Multi-layer search cache (L1 instant Memory LRU + L2 persistent IndexedDB)
const SEARCH_CACHE_TTL_MS = 180_000;
const searchCache = createSearchMultiLayerCache<FederatedSearchResponse>(SEARCH_CACHE_TTL_MS);

export interface BookTitleSuggestion {
  id: string;
  title: string;
  author: string;
  category?: string;
  coverUrl?: string;
  publishedYear?: number;
  source: string;
  matchType: 'exact' | 'prefix' | 'phrase' | 'partial';
  iaIdentifier?: string;
  formats?: WorldBookFormats;
  previewUrl?: string;
  language?: string;
  pageCount?: number;
  book?: WorldBookResult;
}

const suggestCache = new Map<string, { timestamp: number; suggestions: BookTitleSuggestion[] }>();
const SUGGEST_CACHE_TTL_MS = 120_000;

export async function fetchBookTitleSuggestions(
  query: string,
  category = 'All Books',
  signal?: AbortSignal,
  lang = 'all'
): Promise<BookTitleSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const normLang = (lang || 'all').trim().toLowerCase() || 'all';
  const cacheKey = `${trimmed.toLowerCase()}::${category.toLowerCase()}::${normLang}`;
  const cached = suggestCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SUGGEST_CACHE_TTL_MS) {
    return cached.suggestions;
  }

  try {
    const res = await fetch(
      resolveApiUrl(
        `/api/world-suggest?q=${encodeURIComponent(trimmed)}&category=${encodeURIComponent(
          category
        )}&lang=${encodeURIComponent(normLang)}`
      ),
      { signal }
    );
    if (res.ok && !isHtmlFallbackResponse(res)) {
      const data = (await res.json()) as { suggestions?: BookTitleSuggestion[] };
      if (Array.isArray(data.suggestions)) {
        if (data.suggestions.length > 0) {
          suggestCache.set(cacheKey, { timestamp: Date.now(), suggestions: data.suggestions });
        }
        return data.suggestions;
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  // Fallback client-side suggestion lookup using modular CORS-friendly adapters
  const correctedCheck = autocorrectBookSearchQuery(trimmed);
  const suggestAdapters = [
    openLibraryAdapter,
    gutendexAdapter,
    locAdapter,
    openStaxAdapter,
    arxivAdapter,
    googleBooksAdapter,
    wikisourceAdapter,
    wikimediaCommonsAdapter,
  ];
  const ctx = buildClientAdapterContext(trimmed, category, signal, 1, normLang);
  let suggestions = await aggregateBookTitleSuggestions(
    trimmed,
    category,
    signal,
    suggestAdapters,
    normLang
  );
  if (suggestions.length === 0 && correctedCheck.changed) {
    suggestions = await aggregateBookTitleSuggestions(
      correctedCheck.corrected,
      category,
      signal,
      suggestAdapters,
      normLang
    );
  }
  const rankedFallback =
    suggestions.length > 0
      ? suggestions
      : rankSuggestionCandidates([], ctx.query, ctx.category);

  if (rankedFallback.length > 0) {
    suggestCache.set(cacheKey, { timestamp: Date.now(), suggestions: rankedFallback });
  }
  return rankedFallback;
}

export async function fetchGlobalWebBookScans(
  query: string,
  lang = 'all',
  signal?: AbortSignal
): Promise<WorldBookResult[]> {
  const cleanQ = cleanBookSearchInput(query);
  if (cleanQ.length < 2) return [];
  try {
    const res = await fetch(
      resolveApiUrl(
        `/api/global-web-search?q=${encodeURIComponent(cleanQ)}&lang=${encodeURIComponent(
          (lang || 'all').trim().toLowerCase() || 'all'
        )}`
      ),
      { signal }
    );
    if (!res.ok || isHtmlFallbackResponse(res)) return [];
    const data = (await res.json()) as { results?: WorldBookResult[] };
    return Array.isArray(data.results) ? filterVerifiedWorkingResults(data.results, 'All Books') : [];
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return [];
  }
}

export async function resolveSuggestionBook(
  suggestion: BookTitleSuggestion,
  category = 'All Books',
  lang = 'all',
  signal?: AbortSignal
): Promise<WorldBookResult | null> {
  if (suggestion.book && hasWorkingBookLink(suggestion.book)) {
    const valid = normalizeAndValidateWorldBook(suggestion.book, category);
    if (valid) return valid;
  }
  if (suggestion.formats && (suggestion.formats.pdf || suggestion.formats.epub || suggestion.formats.txt)) {
    const valid = normalizeAndValidateWorldBook(
      {
        id: suggestion.id,
        title: suggestion.title,
        author: suggestion.author || 'Unknown Author',
        subjects: [suggestion.category || 'Literature'],
        sources: [(suggestion.source as WorldBookResult['sources'][number]) || 'Open Archive'],
        formats: suggestion.formats,
        coverUrl: suggestion.coverUrl,
        iaIdentifier: suggestion.iaIdentifier,
        language: suggestion.language || (lang !== 'all' ? lang : 'en'),
        downloadCount: 600,
        publishedYear: suggestion.publishedYear,
        pageCount: suggestion.pageCount,
        previewUrl: suggestion.previewUrl,
      },
      category
    );
    if (valid && hasWorkingBookLink(valid)) return valid;
  }

  try {
    const res = await fetch(resolveApiUrl('/api/resolve-suggestion-book'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...suggestion, category, lang }),
      signal,
    });
    if (!res.ok || isHtmlFallbackResponse(res)) return null;
    const data = (await res.json()) as { book?: WorldBookResult | null };
    return data.book ? normalizeAndValidateWorldBook(data.book, category) : null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }
}

export interface CoverSearchExtraction {
  title: string;
  subtitle?: string;
  author?: string;
  volume?: string;
  publisher?: string;
  language?: string;
  isbn?: string;
  searchQueries: string[];
  confidence: 'high' | 'medium' | 'low';
}

export interface CoverSearchResponse {
  extracted: CoverSearchExtraction;
  searchQuery: string;
  results: WorldBookResult[];
  sourceCounts?: FederatedSearchResponse['sourceCounts'];
}

export async function searchBooksByCoverImage(
  imageBase64: string,
  mimeType = 'image/jpeg',
  lang = 'all',
  signal?: AbortSignal
): Promise<CoverSearchResponse> {
  const res = await fetch(resolveApiUrl('/api/search-by-cover'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64, mimeType, lang }),
    signal,
  });
  if (isHtmlFallbackResponse(res)) {
    throw new Error(
      'AI cover scanning requires a connected Node backend. Please search by book title, author, or ISBN.'
    );
  }
  const payload = (await res.json().catch(() => ({}))) as Partial<CoverSearchResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(
      payload?.error || `Cover search failed (${res.status}). Please try another clear cover photo or search by title.`
    );
  }
  const searchQuery = (payload.searchQuery || payload.extracted?.title || '').trim();
  const rawResults = Array.isArray(payload.results) ? payload.results : [];
  const rankedResults = deduplicateAndRank(rawResults, searchQuery, 'All Books', lang);
  return {
    extracted: payload.extracted || {
      title: searchQuery,
      searchQueries: searchQuery ? [searchQuery] : [],
      confidence: 'low',
    },
    searchQuery,
    results: rankedResults,
    sourceCounts: payload.sourceCounts,
  };
}

export function deduplicateAndRank(
  items: WorldBookResult[],
  query = '',
  category = 'All Books',
  preferredLang = 'all'
): WorldBookResult[] {
  const mergedMap = new Map<string, WorldBookResult>();
  const titleToPrimaryKey = new Map<string, string>();

  const sourceRank = (src?: string) =>
    src === 'pdf-header' || src === 'pdfjs' || src === 'pdf-bytes'
      ? 3
      : src === 'ia-imagecount' || src === 'ia-metadata'
      ? 2
      : 1;

  const validatedItems = filterVerifiedWorkingResults(items, category);

  const prioritizedItems = [...validatedItems].sort((a, b) => {
    const aGen = GENERIC_AUTHOR_FOR_DEDUP_RE.test((a.author || '').trim()) ? 1 : 0;
    const bGen = GENERIC_AUTHOR_FOR_DEDUP_RE.test((b.author || '').trim()) ? 1 : 0;
    return aGen - bGen;
  });

  // First pass: map base title+author+lang groups and count distinct volumes/parts AND editions per book
  // so multi-volume works (Vol. 1, Vol. 2, Part 1, Part 2, Bhag 1...) AND distinct editions
  // (2nd Ed, 3rd Ed, Revised Ed, Hindi vs English) remain distinct entries, while identical mirror
  // scans or isolated partial stubs still upgrade cleanly.
  const preTitleLangToPrimaryKey = new Map<string, string>();
  const groupVolumeTokens = new Map<string, Set<string>>();
  const groupEditionTokens = new Map<string, Set<string>>();
  const groupHasUnlabelledNonWeak = new Map<string, boolean>();
  for (const item of prioritizedItems) {
    if (!hasWorkingBookLink(item)) continue;
    const titleKey = normalizeTitleForDedup(item.title);
    const authorKey = extractAuthorSurname(item.author);
    const langKey = normalizeBookLangForDedup(item.language);
    const titleLangKey = `${titleKey}::${langKey}`;
    let langScopedKey = `${titleKey}::${authorKey}::lang=${langKey}`;
    if (authorKey === 'generic' && preTitleLangToPrimaryKey.has(titleLangKey)) {
      langScopedKey = preTitleLangToPrimaryKey.get(titleLangKey)!;
    } else if (!preTitleLangToPrimaryKey.has(titleLangKey)) {
      preTitleLangToPrimaryKey.set(titleLangKey, langScopedKey);
    }

    const volToken = extractNormalizedVolumeKey(item.title, item.volumeInfo, item.iaIdentifier);
    if (volToken) {
      let set = groupVolumeTokens.get(langScopedKey);
      if (!set) {
        set = new Set<string>();
        groupVolumeTokens.set(langScopedKey, set);
      }
      set.add(volToken);
    }

    const edToken = extractNormalizedEditionKey(item.title, item.edition);
    if (edToken) {
      let edSet = groupEditionTokens.get(langScopedKey);
      if (!edSet) {
        edSet = new Set<string>();
        groupEditionTokens.set(langScopedKey, edSet);
      }
      edSet.add(edToken);
    } else if (!isWeakExternalPdfUrl(item.formats?.pdf)) {
      groupHasUnlabelledNonWeak.set(langScopedKey, true);
    }
  }

  for (const item of prioritizedItems) {
    if (!hasWorkingBookLink(item)) continue;
    const titleKey = normalizeTitleForDedup(item.title);
    const authorKey = extractAuthorSurname(item.author);
    const langKey = normalizeBookLangForDedup(item.language);
    const titleLangKey = `${titleKey}::${langKey}`;
    let langScopedKey = `${titleKey}::${authorKey}::lang=${langKey}`;
    if (authorKey === 'generic' && titleToPrimaryKey.has(titleLangKey)) {
      langScopedKey = titleToPrimaryKey.get(titleLangKey)!;
    } else if (!titleToPrimaryKey.has(titleLangKey)) {
      titleToPrimaryKey.set(titleLangKey, langScopedKey);
    }

    // Series grouping collapses volumes/editions/translations of the SAME work by the SAME author together
    // while keeping works with the same title by DIFFERENT authors as distinct cards.
    const seriesKey = langScopedKey.replace(/::lang=[^:]+$/, '');

    const volToken = extractNormalizedVolumeKey(item.title, item.volumeInfo, item.iaIdentifier);
    const distinctVolumesCount = groupVolumeTokens.get(langScopedKey)?.size || 0;
    const keepDistinctVolume = Boolean(volToken && distinctVolumesCount >= 2);

    const edToken = extractNormalizedEditionKey(item.title, item.edition);
    const distinctEditionsCount = groupEditionTokens.get(langScopedKey)?.size || 0;
    const isMajorDistinctNamedEdition = Boolean(
      edToken &&
        !isWeakExternalPdfUrl(item.formats?.pdf) &&
        /^ed-(?:[2-9]|\d{2,}|revised|enlarged|expanded|updated|abridged|unabridged|illustrated|critical|centenary|student|new|definitive|bilingual)$/i.test(
          edToken
        ) &&
        groupHasUnlabelledNonWeak.get(langScopedKey)
    );
    const keepDistinctEdition = Boolean(
      edToken && (distinctEditionsCount >= 2 || isMajorDistinctNamedEdition)
    );

    const key = `${langScopedKey}${keepDistinctVolume ? `::vol=${volToken}` : ''}${
      keepDistinctEdition ? `::ed=${edToken}` : ''
    }`;

    const formattedVol =
      keepDistinctVolume
        ? formatVolumeBadgeLabel(item.volumeInfo, item.title, item.iaIdentifier) || item.volumeInfo
        : item.volumeInfo;

    const parentTitle = extractParentBookTitle(item.title);
    const volOrder = extractVolumeSortOrder(item.title, formattedVol || item.volumeInfo, item.iaIdentifier);

    const existing = mergedMap.get(key);
    if (!existing) {
      const entry: WorldBookResult = {
        ...item,
        volumeInfo: formattedVol,
        parentTitle,
        seriesGroupKey: seriesKey,
        volumeSortOrder: volOrder,
        sources: [...item.sources],
        formats: { ...item.formats },
        subjects: [...item.subjects],
      };
      entry.normalized = toNormalizedWorldBook(entry, category);
      mergedMap.set(key, entry);
    } else {
      existing.parentTitle = existing.parentTitle || parentTitle;
      existing.seriesGroupKey = existing.seriesGroupKey || seriesKey;
      if (typeof existing.volumeSortOrder !== 'number' || (existing.volumeSortOrder === 0 && volOrder > 0)) {
        existing.volumeSortOrder = volOrder;
      }
      for (const src of item.sources) {
        if (!existing.sources.includes(src)) existing.sources.push(src);
      }

      const existingHasPdfOrIa = Boolean(existing.formats.pdf || existing.iaIdentifier);
      const itemHasPdfOrIa = Boolean(item.formats.pdf || item.iaIdentifier);
      const existingPdfQuality = scorePdfEditionQuality(existing, query);
      const itemPdfQuality = scorePdfEditionQuality(item, query);
      const shouldReplacePdfEdition =
        itemHasPdfOrIa && (!existingHasPdfOrIa || itemPdfQuality > existingPdfQuality);

      const bestPdf = shouldReplacePdfEdition
        ? item.formats.pdf || existing.formats.pdf
        : existing.formats.pdf || item.formats.pdf;
      const bestEpub =
        item.formats.epub &&
        (!existing.formats.epub ||
          scoreDirectFormatLinkQuality(item.formats.epub, 'epub') >
            scoreDirectFormatLinkQuality(existing.formats.epub, 'epub'))
          ? item.formats.epub
          : existing.formats.epub || item.formats.epub;
      const bestTxt =
        item.formats.txt &&
        (!existing.formats.txt ||
          scoreDirectFormatLinkQuality(item.formats.txt, 'txt') >
            scoreDirectFormatLinkQuality(existing.formats.txt, 'txt'))
          ? item.formats.txt
          : existing.formats.txt || item.formats.txt;

      existing.formats = {
        ...(bestPdf ? { pdf: bestPdf } : {}),
        ...(bestEpub ? { epub: bestEpub } : {}),
        ...(bestTxt ? { txt: bestTxt } : {}),
      };

      if (shouldReplacePdfEdition) {
        existing.iaIdentifier = item.iaIdentifier || existing.iaIdentifier;
        existing.isPartialVolume = item.isPartialVolume;
        existing.volumeInfo = formattedVol || item.volumeInfo;
        if (item.coverUrl) existing.coverUrl = item.coverUrl;
        if (item.previewUrl && item.previewUrl.includes('archive.org/')) {
          existing.previewUrl = item.previewUrl;
        }
      } else if (!existing.iaIdentifier && item.iaIdentifier) {
        existing.iaIdentifier = item.iaIdentifier;
      }

      if (
        GENERIC_AUTHOR_FOR_DEDUP_RE.test((existing.author || '').trim()) &&
        item.author &&
        !GENERIC_AUTHOR_FOR_DEDUP_RE.test(item.author.trim())
      ) {
        existing.author = item.author;
      }
      if (!existing.coverUrl && item.coverUrl) existing.coverUrl = item.coverUrl;
      if ((!existing.category || existing.category === 'General') && item.category) {
        existing.category = item.category;
      }

      if (item.pageCount && item.pageCount > 0) {
        const shouldUpgradePageCount =
          shouldReplacePdfEdition ||
          !existing.pageCount ||
          (!existingHasPdfOrIa && itemHasPdfOrIa) ||
          sourceRank(item.pageCountSource) > sourceRank(existing.pageCountSource);
        if (shouldUpgradePageCount) {
          existing.pageCount = item.pageCount;
          existing.pageCountSource = item.pageCountSource;
        }
      }
      if (!existing.publishedYear && item.publishedYear) existing.publishedYear = item.publishedYear;
      if (!existing.rating && item.rating) existing.rating = item.rating;
      if (!existing.previewUrl && item.previewUrl) existing.previewUrl = item.previewUrl;
      if (!existing.description && item.description) existing.description = item.description;
      if (!existing.authorDetails && item.authorDetails) existing.authorDetails = item.authorDetails;
      if (!existing.publisher && item.publisher) existing.publisher = item.publisher;
      if (!existing.edition && item.edition) existing.edition = item.edition;
      if (!existing.partInfo && item.partInfo) existing.partInfo = item.partInfo;
      if (item.availableFormats?.length) {
        existing.availableFormats = Array.from(
          new Set([...(existing.availableFormats || []), ...item.availableFormats])
        );
      }
      if (item.scanInfo) {
        existing.scanInfo = {
          isScanned: Boolean(existing.scanInfo?.isScanned || item.scanInfo.isScanned),
          hasSearchableText: Boolean(
            existing.scanInfo?.hasSearchableText || item.scanInfo.hasSearchableText
          ),
          ocrAvailable: Boolean(existing.scanInfo?.ocrAvailable || item.scanInfo.ocrAvailable),
          ocrSource: existing.scanInfo?.ocrSource || item.scanInfo.ocrSource,
          ocrTextUrl: existing.scanInfo?.ocrTextUrl || item.scanInfo.ocrTextUrl,
          textSnippet: existing.scanInfo?.textSnippet || item.scanInfo.textSnippet,
        };
      }
      if (item.accessInfo) {
        if (!existing.accessInfo) {
          existing.accessInfo = item.accessInfo;
        } else if (!existing.accessInfo.isDownloadable && item.accessInfo.isDownloadable) {
          existing.accessInfo = item.accessInfo;
        }
      }
      existing.downloadCount = Math.max(existing.downloadCount, item.downloadCount);
      for (const s of item.subjects) {
        if (existing.subjects.length < 6 && !existing.subjects.includes(s)) {
          existing.subjects.push(s);
        }
      }
      existing.normalized = toNormalizedWorldBook(existing, category);
    }
  }

  const dedupedList = Array.from(mergedMap.values());
  const itemScoreMap = new Map<string, number>();
  const groupMaxScoreMap = new Map<string, number>();
  const groupMaxDownloadsMap = new Map<string, number>();

  for (const entry of dedupedList) {
    const score = scoreWorldBookRelevance(entry, query, category, preferredLang);
    itemScoreMap.set(entry.id, score);
    const grpKey = entry.seriesGroupKey || buildDedupKey(entry.title, entry.author);
    const prevMax = groupMaxScoreMap.get(grpKey);
    if (prevMax === undefined || score > prevMax) {
      groupMaxScoreMap.set(grpKey, score);
    }
    groupMaxDownloadsMap.set(
      grpKey,
      Math.max(groupMaxDownloadsMap.get(grpKey) || 0, entry.downloadCount || 0)
    );
  }

  return dedupedList.sort((a, b) => {
    const aGroup = a.seriesGroupKey || buildDedupKey(a.title, a.author);
    const bGroup = b.seriesGroupKey || buildDedupKey(b.title, b.author);

    if (aGroup !== bGroup) {
      const grpDiff =
        (groupMaxScoreMap.get(bGroup) || 0) - (groupMaxScoreMap.get(aGroup) || 0);
      if (grpDiff !== 0) return grpDiff;
      const grpDlDiff =
        (groupMaxDownloadsMap.get(bGroup) || 0) - (groupMaxDownloadsMap.get(aGroup) || 0);
      if (grpDlDiff !== 0) return grpDlDiff;
      return aGroup.localeCompare(bGroup);
    }

    // Within the same parent series: unnumbered/complete edition first, then ascending volume order
    const orderA =
      typeof a.volumeSortOrder === 'number'
        ? a.volumeSortOrder
        : extractVolumeSortOrder(a.title, a.volumeInfo, a.iaIdentifier);
    const orderB =
      typeof b.volumeSortOrder === 'number'
        ? b.volumeSortOrder
        : extractVolumeSortOrder(b.title, b.volumeInfo, b.iaIdentifier);
    if (orderA !== orderB) return orderA - orderB;

    const scoreDiff = (itemScoreMap.get(b.id) || 0) - (itemScoreMap.get(a.id) || 0);
    if (scoreDiff !== 0) return scoreDiff;
    return b.downloadCount - a.downloadCount;
  });
}

/**
 * Aggregates individual volume/part results under a single canonical parent title
 * so related installments (Vol. 1, Vol. 2, Part 3, Bhag 4...) display together in search results.
 */
export function aggregateBooksByParentTitle(books: WorldBookResult[]): AggregatedBookGroup[] {
  if (!books || books.length === 0) return [];

  const groupMap = new Map<
    string,
    {
      groupKey: string;
      parentTitle: string;
      author: string;
      installments: WorldBookResult[];
    }
  >();
  const titleToGroupKey = new Map<string, string>();

  for (const item of books) {
    const titleKey = normalizeTitleForDedup(item.title);
    const surname = extractAuthorSurname(item.author);
    let grpKey = item.seriesGroupKey || `${titleKey}::${surname}`;
    if (surname === 'generic' && titleToGroupKey.has(titleKey)) {
      grpKey = titleToGroupKey.get(titleKey)!;
    } else if (!titleToGroupKey.has(titleKey)) {
      titleToGroupKey.set(titleKey, grpKey);
    }

    const cleanParent = item.parentTitle || extractParentBookTitle(item.title);
    const existing = groupMap.get(grpKey);
    if (!existing) {
      groupMap.set(grpKey, {
        groupKey: grpKey,
        parentTitle: cleanParent,
        author: item.author,
        installments: [item],
      });
    } else {
      existing.installments.push(item);
      if (
        GENERIC_AUTHOR_FOR_DEDUP_RE.test((existing.author || '').trim()) &&
        item.author &&
        !GENERIC_AUTHOR_FOR_DEDUP_RE.test(item.author.trim())
      ) {
        existing.author = item.author;
      }
      if (cleanParent.length >= 3 && cleanParent.length < existing.parentTitle.length) {
        existing.parentTitle = cleanParent;
      }
    }
  }

  return Array.from(groupMap.values()).map((grp) => {
    const sortedInstallments = [...grp.installments].sort((a, b) => {
      const orderA =
        typeof a.volumeSortOrder === 'number'
          ? a.volumeSortOrder
          : extractVolumeSortOrder(a.title, a.volumeInfo, a.iaIdentifier);
      const orderB =
        typeof b.volumeSortOrder === 'number'
          ? b.volumeSortOrder
          : extractVolumeSortOrder(b.title, b.volumeInfo, b.iaIdentifier);
      if (orderA !== orderB) return orderA - orderB;
      return (b.downloadCount || 0) - (a.downloadCount || 0);
    });

    const primaryBook = sortedInstallments[0];
    const totalDownloads = sortedInstallments.reduce(
      (sum, item) => sum + (item.downloadCount || 0),
      0
    );

    return {
      groupKey: grp.groupKey,
      parentTitle: grp.parentTitle,
      author: grp.author,
      primaryBook,
      installments: sortedInstallments,
      isMultiVolume: sortedInstallments.length > 1,
      totalDownloads,
    };
  });
}

export interface SearchWorldBooksOptions {
  disableAutoGenre?: boolean;
  strictGenre?: boolean;
  exactQuery?: boolean;
  onPartialResults?: (partial: FederatedSearchResponse) => void;
}

const PARTIAL_CACHE_TTL_MS = 45_000;

function mapSourceCountsRecord(
  counts: Record<string, number> = {}
): FederatedSearchResponse['sourceCounts'] {
  return {
    archive: counts.internetArchive || 0,
    openLibrary: counts.openLibrary || 0,
    gutenberg: counts.gutendex || 0,
    loc: counts.loc || 0,
    arxiv: counts.arxiv || 0,
    oapen: counts.oapen || 0,
    standardEbooks: counts.standardEbooks || 0,
    googleBooks: counts.googleBooks || 0,
    wikisource: counts.wikisource || 0,
    openStax: counts.openStax || 0,
    libreTexts: counts.libreTexts || 0,
    ncert: counts.ncert || 0,
    ncbi: counts.ncbi || 0,
    core: counts.core || 0,
    storyWeaver: counts.storyWeaver || 0,
    wikimediaCommons: counts.wikimediaCommons || 0,
    globalWeb: counts.globalWeb || 0,
  };
}

export function buildWorldSearchCacheKey(
  rawQuery: string,
  category: string,
  lang = 'all',
  page = 1,
  options?: Pick<SearchWorldBooksOptions, 'disableAutoGenre' | 'strictGenre' | 'exactQuery'>
): {
  cacheKey: string;
  query: string;
  pageNum: number;
  normLang: string;
  effectiveCategory: string;
  isStrictGenre: boolean;
} {
  const query = cleanBookSearchInput(rawQuery);
  const pageNum = Math.max(1, Math.floor(page));
  const normLang = (lang || 'all').trim().toLowerCase() || 'all';
  const effectiveCategory = options?.disableAutoGenre
    ? (category || 'All Books').trim() || 'All Books'
    : identifyPrimaryGenre(query, category, WORLD_BOOK_CATEGORIES);
  const isStrictGenre = options?.strictGenre ?? effectiveCategory !== 'All Books';
  const exactSuffix = options?.exactQuery ? '::exact' : '';
  const cacheKey = `${query.trim().toLowerCase()}::${effectiveCategory}::${
    isStrictGenre ? 'strict' : 'open'
  }::${normLang}::p${pageNum}${exactSuffix}`;
  return { cacheKey, query, pageNum, normLang, effectiveCategory, isStrictGenre };
}

export function getSyncCachedWorldBookSearch(
  rawQuery: string,
  category: string,
  page = 1,
  lang = 'all',
  options?: Pick<SearchWorldBooksOptions, 'disableAutoGenre' | 'strictGenre' | 'exactQuery'>
): FederatedSearchResponse | null {
  const { cacheKey, effectiveCategory } = buildWorldSearchCacheKey(
    rawQuery,
    category,
    lang,
    page,
    options
  );
  const cached = searchCache.getSync(cacheKey);
  if (!cached || !Array.isArray(cached.results) || cached.results.length === 0) {
    return null;
  }
  const verified = filterVerifiedWorkingResults(cached.results, effectiveCategory);
  if (verified.length === 0) return null;
  return {
    ...cached,
    results: verified,
  };
}

function buildFederatedPayloadFromApiData(
  data: {
    results: WorldBookResult[];
    resolvedCategory?: string;
    queryCorrection?: QueryCorrectionInfo;
    sourceStatus?: Record<string, 'ok' | 'error'>;
    sourceCounts?: Record<string, number>;
  },
  query: string,
  effectiveCategory: string,
  isStrictGenre: boolean,
  normLang: string,
  pageNum: number
): FederatedSearchResponse | null {
  const activeSources = Object.entries(data.sourceStatus || {})
    .filter(([, status]) => status === 'ok')
    .map(([k]) => WORLD_SOURCE_LABELS[k as ExternalLibraryId] || k);
  const failedSourceIds = Object.entries(data.sourceStatus || {})
    .filter(([, status]) => status === 'error')
    .map(([k]) => k as ExternalLibraryId);
  const failedSources = failedSourceIds.map((k) => WORLD_SOURCE_LABELS[k] || k);

  if (!data.results || data.results.length === 0) return null;
  const rankingQuery = data.queryCorrection?.wasAutoCorrected
    ? data.queryCorrection.correctedQuery
    : query;
  const deduped = deduplicateAndRank(data.results, rankingQuery, effectiveCategory, normLang);
  const strictlyFiltered = isStrictGenre
    ? filterBooksStrictlyByGenre(deduped, effectiveCategory)
    : deduped;
  if (strictlyFiltered.length === 0) return null;

  return {
    results: strictlyFiltered,
    activeSources,
    failedSources,
    failedSourceIds,
    resolvedPrimaryGenre: data.resolvedCategory || effectiveCategory,
    queryCorrection: data.queryCorrection,
    page: pageNum,
    hasMore: (data.results.length >= 6 || strictlyFiltered.length >= 4) && pageNum < 25,
    sourceCounts: mapSourceCountsRecord(data.sourceCounts || {}),
  };
}

export async function searchWorldBooks(
  rawQuery: string,
  category: string,
  signal?: AbortSignal,
  page = 1,
  lang = 'all',
  options?: SearchWorldBooksOptions
): Promise<FederatedSearchResponse> {
  const { cacheKey, query, pageNum, normLang, effectiveCategory, isStrictGenre } =
    buildWorldSearchCacheKey(rawQuery, category, lang, page, options);
  const policy = getOptimizationPolicy();

  const cached = await searchCache.get(cacheKey);
  if (cached && Array.isArray(cached.results) && cached.results.length > 0) {
    const verified = filterVerifiedWorkingResults(cached.results, effectiveCategory);
    if (verified.length > 0) {
      return { ...cached, results: verified };
    }
  }

  if (policy.isOffline) {
    const offlineCached = await searchCache.getOfflineStale(cacheKey);
    if (offlineCached && Array.isArray(offlineCached.results) && offlineCached.results.length > 0) {
      const verified = filterVerifiedWorkingResults(offlineCached.results, effectiveCategory);
      if (verified.length > 0) {
        return { ...offlineCached, results: verified };
      }
    }
    throw new Error('Offline mode: open a downloaded book from your library or reconnect to search.');
  }

  const timedController = new AbortController();
  const effectiveTimeoutMs = Math.max(SEARCH_ORCHESTRATOR_TIMEOUT_MS, policy.searchNetworkTimeoutMs);
  const searchTimer = setTimeout(() => timedController.abort(), effectiveTimeoutMs);
  const onExternalAbort = () => timedController.abort();
  if (signal?.aborted) timedController.abort();
  else signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const params = new URLSearchParams({
      q: query,
      category: effectiveCategory,
      page: String(pageNum),
      lang: normLang,
    });
    if (isStrictGenre) {
      params.set('strictCategory', '1');
    }
    if (options?.disableAutoGenre) {
      params.set('autoGenre', '0');
    }
    if (options?.exactQuery) {
      params.set('exactQuery', '1');
    }
    if (options?.onPartialResults) {
      params.set('stream', '1');
    }

    const res = await fetch(resolveApiUrl(`/api/world-search?${params.toString()}`), {
      signal: timedController.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (res.ok && contentType.includes('application/x-ndjson') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const streamState: {
        finalPayload: FederatedSearchResponse | null;
        latestPartialPayload: FederatedSearchResponse | null;
      } = {
        finalPayload: null,
        latestPartialPayload: null,
      };

      const handleNdjsonLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed) as {
            type?: 'partial' | 'done';
            results: WorldBookResult[];
            resolvedCategory?: string;
            queryCorrection?: QueryCorrectionInfo;
            sourceStatus?: Record<string, 'ok' | 'error'>;
            sourceCounts?: Record<string, number>;
          };
          const built = buildFederatedPayloadFromApiData(
            parsed,
            query,
            effectiveCategory,
            isStrictGenre,
            normLang,
            pageNum
          );
          if (!built) return;
          if (parsed.type === 'done') {
            streamState.finalPayload = built;
          } else {
            streamState.latestPartialPayload = built;
            if (!signal?.aborted) {
              options?.onPartialResults?.(built);
            }
          }
        } catch {
          // Ignore malformed stream line
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx = buffer.indexOf('\n');
        while (nlIdx !== -1) {
          handleNdjsonLine(buffer.slice(0, nlIdx));
          buffer = buffer.slice(nlIdx + 1);
          nlIdx = buffer.indexOf('\n');
        }
      }
      if (buffer.trim()) {
        handleNdjsonLine(buffer);
      }

      const resolved = streamState.finalPayload ?? streamState.latestPartialPayload;
      if (resolved) {
        const ttl =
          (resolved.failedSourceIds?.length || 0) === 0 ? SEARCH_CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS;
        void searchCache.set(cacheKey, resolved, ttl);
        if (
          pageNum === 1 &&
          resolved.hasMore &&
          policy.allowOverlayPrefetch &&
          !signal?.aborted
        ) {
          setTimeout(() => {
            if (signal?.aborted) return;
            const nextOpts = options ? { ...options, onPartialResults: undefined } : undefined;
            void searchWorldBooks(rawQuery, category, undefined, 2, lang, nextOpts).catch(() => {});
          }, 280);
        }
        return resolved;
      }
    }

    if (res.ok && contentType.includes('application/json')) {
      const data = (await res.json()) as {
        results: WorldBookResult[];
        resolvedCategory?: string;
        queryCorrection?: QueryCorrectionInfo;
        sourceStatus: Record<string, 'ok' | 'error'>;
        sourceCounts?: Record<string, number>;
      };
      const payload = buildFederatedPayloadFromApiData(
        data,
        query,
        effectiveCategory,
        isStrictGenre,
        normLang,
        pageNum
      );
      if (payload) {
        const ttl =
          (payload.failedSourceIds?.length || 0) === 0 ? SEARCH_CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS;
        void searchCache.set(cacheKey, payload, ttl);
        if (
          pageNum === 1 &&
          payload.hasMore &&
          policy.allowOverlayPrefetch &&
          !signal?.aborted
        ) {
          setTimeout(() => {
            if (signal?.aborted) return;
            const nextOpts = options ? { ...options, onPartialResults: undefined } : undefined;
            void searchWorldBooks(rawQuery, category, undefined, 2, lang, nextOpts).catch(() => {});
          }, 280);
        }
        return payload;
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  } finally {
    clearTimeout(searchTimer);
    signal?.removeEventListener('abort', onExternalAbort);
  }

  // Fallback: modular client-side concurrent search across ALL open-access repositories
  // Runs independent 6s AbortController timeouts per source and applies local typo correction.
  const localSpell = !options?.exactQuery
    ? autocorrectBookSearchQuery(query)
    : { corrected: query, changed: false, replacements: [] };
  const effectiveClientQuery = localSpell.changed ? localSpell.corrected : query;
  const queryCorrection: QueryCorrectionInfo | undefined = localSpell.changed
    ? {
        originalQuery: query,
        correctedQuery: localSpell.corrected,
        wasAutoCorrected: true,
        reason: 'spelling',
      }
    : undefined;

  const ctx = buildClientAdapterContext(
    effectiveClientQuery,
    effectiveCategory,
    signal,
    pageNum,
    normLang
  );
  const clientAdapters = [
    internetArchiveAdapter,
    openLibraryAdapter,
    gutendexAdapter,
    locAdapter,
    oapenAdapter,
    openStaxAdapter,
    libreTextsAdapter,
    ncertAdapter,
    arxivAdapter,
    ncbiAdapter,
    coreAdapter,
    storyWeaverAdapter,
    standardEbooksAdapter,
    googleBooksAdapter,
    wikisourceAdapter,
    wikimediaCommonsAdapter,
  ];

  const combined: WorldBookResult[] = [];
  const activeSources: string[] = [];
  const failedSources: string[] = [];
  const failedSourceIds: ExternalLibraryId[] = [];
  const clientCounts: Record<string, number> = {};
  let succeededCount = 0;

  const buildPartialSnapshot = (): FederatedSearchResponse => {
    const ranked = deduplicateAndRank(
      combined,
      effectiveClientQuery,
      effectiveCategory,
      normLang
    );
    const filtered = isStrictGenre
      ? filterBooksStrictlyByGenre(ranked, effectiveCategory)
      : ranked;
    return {
      results: filtered,
      activeSources: [...activeSources],
      failedSources: [...failedSources],
      failedSourceIds: [...failedSourceIds],
      resolvedPrimaryGenre: effectiveCategory,
      queryCorrection,
      page: pageNum,
      hasMore: (combined.length >= 6 || filtered.length >= 4) && pageNum < 25,
      sourceCounts: mapSourceCountsRecord(clientCounts),
    };
  };

  await Promise.allSettled(clientAdapters.map(async (adapter) => {
    try {
      const raw = await runWithIndependentTimeout(
        (isolatedSignal) => adapter.search({ ...ctx, signal: isolatedSignal }),
        REPOSITORY_TIMEOUT_MS,
        signal
      );
      const verified = filterVerifiedWorkingResults(raw, effectiveCategory);
      succeededCount++;
      activeSources.push(WORLD_SOURCE_LABELS[adapter.id]);
      clientCounts[adapter.id] = verified.length;
      if (verified.length > 0) {
        combined.push(...verified);
        if (options?.onPartialResults && !signal?.aborted) {
          const partialPayload = buildPartialSnapshot();
          if (partialPayload.results.length > 0) {
            options.onPartialResults(partialPayload);
          }
        }
      }
    } catch {
      failedSources.push(WORLD_SOURCE_LABELS[adapter.id]);
      failedSourceIds.push(adapter.id);
      clientCounts[adapter.id] = 0;
    }
  }));

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (succeededCount === 0) {
    const staleBackup = await searchCache.getOfflineStale(cacheKey);
    if (staleBackup && Array.isArray(staleBackup.results) && staleBackup.results.length > 0) {
      const verified = filterVerifiedWorkingResults(staleBackup.results, effectiveCategory);
      if (verified.length > 0) {
        return { ...staleBackup, results: verified };
      }
    }
    throw new Error(
      'Unable to reach Internet Archive, Open Library, Gutendex, DOAB, OAPEN, arXiv, or Wikisource. Check your connection and retry.'
    );
  }

  const payload = buildPartialSnapshot();
  if (payload.results.length > 0) {
    const ttl = failedSourceIds.length === 0 ? SEARCH_CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS;
    void searchCache.set(cacheKey, payload, ttl);
  }
  return payload;
}

export function resolveFailedSourceIdsFromLabels(
  failedSources: string[],
  explicitIds?: ExternalLibraryId[]
): ExternalLibraryId[] {
  if (explicitIds && explicitIds.length > 0) {
    return Array.from(new Set(explicitIds));
  }
  const reverseMap = new Map<string, ExternalLibraryId>(
    Object.entries(WORLD_SOURCE_LABELS).map(([id, label]) => [label.toLowerCase(), id as ExternalLibraryId])
  );
  const resolved: ExternalLibraryId[] = [];
  for (const label of failedSources) {
    const direct = reverseMap.get((label || '').trim().toLowerCase());
    if (direct) resolved.push(direct);
  }
  return Array.from(new Set(resolved));
}

export async function retryFailedWorldBookSources(options: {
  query: string;
  category: string;
  page?: number;
  lang?: string;
  existingResults: WorldBookResult[];
  existingCounts: FederatedSearchResponse['sourceCounts'];
  failedSources: string[];
  failedSourceIds?: ExternalLibraryId[];
  signal?: AbortSignal;
}): Promise<{
  results: WorldBookResult[];
  sourceCounts: FederatedSearchResponse['sourceCounts'];
  failedSources: string[];
  failedSourceIds: ExternalLibraryId[];
}> {
  const {
    query,
    category,
    page = 1,
    lang = 'all',
    existingResults,
    existingCounts,
    failedSources,
    failedSourceIds,
    signal,
  } = options;
  const targetIds = resolveFailedSourceIdsFromLabels(failedSources, failedSourceIds);
  if (targetIds.length === 0) {
    return {
      results: existingResults,
      sourceCounts: existingCounts,
      failedSources: [],
      failedSourceIds: [],
    };
  }

  const pageNum = Math.max(1, Math.floor(page));
  const normLang = (lang || 'all').trim().toLowerCase() || 'all';
  const effectiveCategory = (category || 'All Books').trim() || 'All Books';
  const isStrictGenre = effectiveCategory !== 'All Books';
  const retryController = new AbortController();
  const retryTimer = setTimeout(() => retryController.abort(), SEARCH_ORCHESTRATOR_TIMEOUT_MS);
  const onAbort = () => retryController.abort();
  if (signal?.aborted) retryController.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });

  let recoveredRaw: WorldBookResult[] = [];
  let counts: Record<string, number> = {};
  let stillFailedIds: ExternalLibraryId[] = [];
  let handledViaApi = false;

  try {
    const params = new URLSearchParams({
      q: cleanBookSearchInput(query),
      category: effectiveCategory,
      page: String(pageNum),
      lang: normLang,
      sources: targetIds.join(','),
    });
    if (isStrictGenre) params.set('strictCategory', '1');
    const res = await fetch(resolveApiUrl(`/api/world-search?${params.toString()}`), {
      signal: retryController.signal,
    });
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ctype.includes('application/json')) {
      const data = (await res.json()) as {
        results: WorldBookResult[];
        sourceStatus: Record<string, 'ok' | 'error'>;
        sourceCounts?: Record<string, number>;
      };
      recoveredRaw = Array.isArray(data.results) ? data.results : [];
      counts = data.sourceCounts || {};
      stillFailedIds = targetIds.filter((id) => data.sourceStatus?.[id] === 'error');
      handledViaApi = true;
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  } finally {
    clearTimeout(retryTimer);
    signal?.removeEventListener('abort', onAbort);
  }

  if (!handledViaApi) {
    const allAdapters = [
      internetArchiveAdapter,
      openLibraryAdapter,
      gutendexAdapter,
      locAdapter,
      oapenAdapter,
      openStaxAdapter,
      libreTextsAdapter,
      ncertAdapter,
      arxivAdapter,
      ncbiAdapter,
      coreAdapter,
      storyWeaverAdapter,
      standardEbooksAdapter,
      googleBooksAdapter,
      wikisourceAdapter,
      wikimediaCommonsAdapter,
    ];
    const targetSet = new Set<ExternalLibraryId>(targetIds);
    const selectedAdapters = allAdapters.filter((a) => targetSet.has(a.id));
    const ctx = buildClientAdapterContext(query, effectiveCategory, signal, pageNum, normLang);
    const settled = await Promise.allSettled(
      selectedAdapters.map((a) =>
        runWithIndependentTimeout(
          (isolatedSignal) => a.search({ ...ctx, signal: isolatedSignal }),
          REPOSITORY_TIMEOUT_MS,
          signal
        )
      )
    );

    const remainingFailed: ExternalLibraryId[] = [];
    selectedAdapters.forEach((adapter, idx) => {
      const res = settled[idx];
      if (res && res.status === 'fulfilled') {
        const verified = filterVerifiedWorkingResults(res.value, effectiveCategory);
        const filtered = isStrictGenre
          ? filterBooksStrictlyByGenre(verified, effectiveCategory)
          : verified;
        recoveredRaw.push(...filtered);
        counts[adapter.id] = filtered.length;
      } else {
        remainingFailed.push(adapter.id);
        counts[adapter.id] = 0;
      }
    });
    stillFailedIds = remainingFailed;
  }

  const verifiedRecovered = filterVerifiedWorkingResults(recoveredRaw, effectiveCategory);
  const genreRecovered = isStrictGenre
    ? filterBooksStrictlyByGenre(verifiedRecovered, effectiveCategory)
    : verifiedRecovered;

  const mergedResults = deduplicateAndRank(
    [...existingResults, ...genreRecovered],
    query,
    effectiveCategory,
    normLang
  );

  const mergedCounts: FederatedSearchResponse['sourceCounts'] = {
    archive: existingCounts.archive + (counts.internetArchive || 0),
    openLibrary: existingCounts.openLibrary + (counts.openLibrary || 0),
    gutenberg: existingCounts.gutenberg + (counts.gutendex || 0),
    loc: (existingCounts.loc || 0) + (counts.loc || 0),
    arxiv: existingCounts.arxiv + (counts.arxiv || 0),
    oapen: existingCounts.oapen + (counts.oapen || 0),
    standardEbooks: existingCounts.standardEbooks + (counts.standardEbooks || 0),
    googleBooks: existingCounts.googleBooks + (counts.googleBooks || 0),
    wikisource: existingCounts.wikisource + (counts.wikisource || 0),
    openStax: (existingCounts.openStax || 0) + (counts.openStax || 0),
    libreTexts: (existingCounts.libreTexts || 0) + (counts.libreTexts || 0),
    ncert: (existingCounts.ncert || 0) + (counts.ncert || 0),
    ncbi: (existingCounts.ncbi || 0) + (counts.ncbi || 0),
    core: (existingCounts.core || 0) + (counts.core || 0),
    storyWeaver: (existingCounts.storyWeaver || 0) + (counts.storyWeaver || 0),
    wikimediaCommons: (existingCounts.wikimediaCommons || 0) + (counts.wikimediaCommons || 0),
    globalWeb: (existingCounts.globalWeb || 0) + (counts.globalWeb || 0),
  };

  const stillFailedLabels = stillFailedIds.map((id) => WORLD_SOURCE_LABELS[id] || id);

  return {
    results: mergedResults,
    sourceCounts: mergedCounts,
    failedSources: stillFailedLabels,
    failedSourceIds: stillFailedIds,
  };
}

function shouldPreferProxy(url: string, expectPdf: boolean): boolean {
  if (expectPdf) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host.includes('archive.org') ||
      host.includes('gutenberg.org') ||
      host.includes('arxiv.org') ||
      host.includes('oapen.org') ||
      host.includes('doabooks.org') ||
      host.includes('openstax.org') ||
      host.includes('libretexts.org') ||
      host.includes('standardebooks.org') ||
      host.includes('wikisource.org') ||
      host.includes('wmcloud.org') ||
      host.includes('ncbi.nlm.nih.gov') ||
      host.includes('ebi.ac.uk') ||
      host.includes('core.ac.uk') ||
      host.includes('doaj.org') ||
      host.includes('storyweaver.org.in')
    );
  } catch {
    return false;
  }
}

const DIRECT_STREAM_DOWNLOAD_THRESHOLD_BYTES = 120 * 1024 * 1024;

async function fetchWithCorsFallback(
  url: string,
  signal?: AbortSignal,
  expectPdf = false,
  timeoutMs = DOWNLOAD_HTTP_TIMEOUT_MS
): Promise<Response> {
  return fetchResponseWithCorsFallback(url, {
    timeoutMs,
    externalSignal: signal,
    expectPdf,
    preferLocalProxyFirst: shouldPreferProxy(url, expectPdf),
  });
}

async function readResponseToBlobWithProgress(
  response: Response,
  label: string,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal,
  mimeType = 'application/octet-stream',
  expectPdf = false,
  onLargeStreamDetected?: () => boolean
): Promise<{ blob: Blob; handedOffToBrowserDownload?: boolean }> {
  const totalBytes = Number(response.headers.get('content-length') || 0);
  if (response.headers.get('content-length') === '0') {
    throw new Error('Upstream returned an empty (0-byte) file.');
  }

  if (!response.body) {
    const rawBlob = await response.blob();
    if (rawBlob.size === 0) {
      throw new Error('Downloaded file was empty (0 bytes).');
    }
    const blob =
      rawBlob.type && rawBlob.type !== 'application/octet-stream'
        ? rawBlob
        : new Blob([rawBlob], { type: mimeType });
    return { blob };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let pdfHeaderChecked = !expectPdf;
  let handedOff = false;

  const ensurePdfHeader = (chunk: Uint8Array) => {
    if (pdfHeaderChecked) return;
    const probeBytes = chunks.length === 0 ? chunk : chunks[0];
    if (probeBytes.byteLength >= 5) {
      const head = new TextDecoder('ascii').decode(probeBytes.slice(0, 256));
      if (!head.includes('%PDF-')) {
        throw new Error('Downloaded file does not contain a valid PDF header (%PDF-).');
      }
      pdfHeaderChecked = true;
    }
  };

  while (true) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => {});
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      ensurePdfHeader(value);
      chunks.push(value);
      received += value.byteLength;

      if (
        onLargeStreamDetected &&
        (totalBytes > DIRECT_STREAM_DOWNLOAD_THRESHOLD_BYTES ||
          received > DIRECT_STREAM_DOWNLOAD_THRESHOLD_BYTES)
      ) {
        if (!pdfHeaderChecked && received >= 64) {
          const headChunk = new TextDecoder('ascii').decode(chunks[0].slice(0, 256));
          if (!headChunk.includes('%PDF-')) {
            await reader.cancel().catch(() => {});
            throw new Error('Downloaded file does not contain a valid PDF header (%PDF-).');
          }
        }
        const triggered = onLargeStreamDetected();
        if (triggered) {
          handedOff = true;
          await reader.cancel().catch(() => {});
          return {
            blob: new Blob([], { type: mimeType }),
            handedOffToBrowserDownload: true,
          };
        }
      }

      const mbDone = (received / (1024 * 1024)).toFixed(1);
      if (totalBytes > 0) {
        const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
        const pct = Math.min(82, 8 + Math.round((received / totalBytes) * 74));
        onProgress?.(`${label} (${mbDone} / ${mbTotal} MB)…`, pct);
      } else {
        onProgress?.(`${label} (${mbDone} MB)…`, 34);
      }
    }
  }

  if (!handedOff && received === 0) {
    throw new Error('Downloaded file was empty (0 bytes).');
  }
  if (totalBytes > 0 && received < totalBytes) {
    throw new Error(
      `Incomplete download (${received.toLocaleString()} of ${totalBytes.toLocaleString()} bytes received).`
    );
  }
  if (expectPdf && received < 64) {
    throw new Error(`Downloaded PDF is incomplete (${received} bytes).`);
  }

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy.buffer;
  });
  return { blob: new Blob(blobParts, { type: mimeType }) };
}

async function readResponseWithProgress(
  response: Response,
  label: string,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const totalBytes = Number(response.headers.get('content-length') || 0);
  if (response.headers.get('content-length') === '0') {
    throw new Error('Upstream returned an empty (0-byte) file.');
  }
  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength === 0) {
      throw new Error('Downloaded file was empty (0 bytes).');
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => {});
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      const mbDone = (received / (1024 * 1024)).toFixed(1);
      if (totalBytes > 0) {
        const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
        const pct = Math.min(55, 8 + Math.round((received / totalBytes) * 47));
        onProgress?.(`${label} (${mbDone} / ${mbTotal} MB)…`, pct);
      } else {
        onProgress?.(`${label} (${mbDone} MB)…`, 28);
      }
    }
  }

  if (received === 0) {
    throw new Error('Downloaded file was empty (0 bytes).');
  }
  if (totalBytes > 0 && received < totalBytes) {
    throw new Error(
      `Incomplete download (${received.toLocaleString()} of ${totalBytes.toLocaleString()} bytes received).`
    );
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

function parseContentRangeTotal(headerValue: string | null): { start: number; total: number } | null {
  if (!headerValue) return null;
  const m = headerValue.match(/bytes\s+(\d+)-(\d+|\*)\/(\d+|\*)/i);
  if (!m) return null;
  const start = Number(m[1]);
  const total = m[3] === '*' ? 0 : Number(m[3]);
  if (!Number.isFinite(start)) return null;
  return { start, total: Number.isFinite(total) ? total : 0 };
}

export async function downloadBufferWithResume(params: {
  url: string;
  label: string;
  expectPdf?: boolean;
  onProgress?: ParseProgressCallback;
  signal?: AbortSignal;
  maxRetries?: number;
  fetcher?: (rangeOffset: number) => Promise<Response>;
}): Promise<{ buffer: ArrayBuffer; resumedCount: number }> {
  const {
    url,
    label,
    expectPdf = false,
    onProgress,
    signal,
    maxRetries = 3,
    fetcher,
  } = params;

  const chunks: Uint8Array[] = [];
  let received = 0;
  let expectedTotalBytes = 0;
  let supportsRange = false;
  let resumedCount = 0;
  let lastError: unknown = null;
  const backoffMs = [0, 450, 950, 1600];
  const policy = getOptimizationPolicy();

  const performFetch = (offset: number): Promise<Response> => {
    if (fetcher) return fetcher(offset);
    const extraHeaders = offset > 0 ? { Range: `bytes=${offset}-` } : undefined;
    return fetchResponseWithCorsFallback(url, {
      timeoutMs: Math.max(DOWNLOAD_HTTP_TIMEOUT_MS, policy.downloadTimeoutMs),
      externalSignal: signal,
      expectPdf,
      preferLocalProxyFirst: shouldPreferProxy(url, expectPdf),
      extraHeaders,
    });
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (attempt > 0) {
      const waitMs = backoffMs[Math.min(attempt, backoffMs.length - 1)] || 950;
      const resumeNote = received > 0 && supportsRange
        ? `Resuming download at ${(received / (1024 * 1024)).toFixed(1)} MB (${attempt}/${maxRetries})…`
        : `Retrying download (${attempt}/${maxRetries})…`;
      onProgress?.(resumeNote, Math.max(10, Math.min(54, Math.round((received / (expectedTotalBytes || 1)) * 47))));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, waitMs);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      });
    }

    try {
      const requestOffset = received > 0 && supportsRange ? received : 0;
      const response = await performFetch(requestOffset);

      if (response.status === 416 && received > 0 && expectedTotalBytes > 0 && received >= expectedTotalBytes) {
        break;
      }

      const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase();
      const contentRange = parseContentRangeTotal(response.headers.get('content-range'));
      if (response.status === 206 || acceptRanges.includes('bytes') || contentRange) {
        supportsRange = true;
      }

      if (requestOffset > 0 && response.status === 206) {
        if (contentRange && contentRange.start !== requestOffset) {
          // Unexpected offset mismatch -> restart cleanly
          chunks.length = 0;
          received = 0;
        } else {
          resumedCount++;
        }
        if (contentRange && contentRange.total > 0) {
          expectedTotalBytes = contentRange.total;
        }
      } else {
        // Server sent a full 200 response -> reset partial buffer cleanly
        chunks.length = 0;
        received = 0;
        const cl = Number(response.headers.get('content-length') || 0);
        if (response.headers.get('content-length') === '0') {
          throw new Error('Upstream returned an empty (0-byte) file.');
        }
        expectedTotalBytes = Number.isFinite(cl) && cl > 0 ? cl : 0;
      }

      if (!response.body) {
        const buf = await response.arrayBuffer();
        if (buf.byteLength === 0) {
          throw new Error('Downloaded file was empty (0 bytes).');
        }
        const bytes = new Uint8Array(buf);
        chunks.push(bytes);
        received += bytes.byteLength;
        break;
      }

      const reader = response.body.getReader();
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Aborted', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          received += value.byteLength;
          const mbDone = (received / (1024 * 1024)).toFixed(1);
          if (expectedTotalBytes > 0) {
            const mbTotal = (expectedTotalBytes / (1024 * 1024)).toFixed(1);
            const pct = Math.min(55, 8 + Math.round((received / expectedTotalBytes) * 47));
            onProgress?.(`${label} (${mbDone} / ${mbTotal} MB)…`, pct);
          } else {
            onProgress?.(`${label} (${mbDone} MB)…`, 28);
          }
        }
      }

      if (received === 0) {
        throw new Error('Downloaded file was empty (0 bytes).');
      }
      if (expectedTotalBytes > 0 && received < expectedTotalBytes) {
        throw new Error(
          `Incomplete download (${received.toLocaleString()} of ${expectedTotalBytes.toLocaleString()} bytes received).`
        );
      }
      break;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastError = err;
      if (attempt >= maxRetries) {
        throw err;
      }
    }
  }

  if (received === 0) {
    throw lastError instanceof Error
      ? lastError
      : new Error('Unable to download file.');
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { buffer: merged.buffer, resumedCount };
}

/**
 * Downloads the original PDF and validates its non-empty byte size and %PDF- signature
 * before passing the raw ArrayBuffer directly to parsePdfBookDirectNoOcr (single PDF.js parse pass).
 * Supports HTTP 206 Range resuming when mobile/2G/3G connections drop mid-download.
 */
export async function downloadOriginalPdfBuffer(
  url: string,
  label: string,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const { buffer } = await downloadBufferWithResume({
    url,
    label,
    expectPdf: true,
    onProgress,
    signal,
    maxRetries: 3,
  });

  if (buffer.byteLength < 64) {
    throw new Error(`Downloaded PDF is incomplete (${buffer.byteLength} bytes).`);
  }
  const head = new TextDecoder('ascii').decode(buffer.slice(0, 1024));
  if (!head.includes('%PDF-')) {
    throw new Error('Downloaded file does not contain a valid PDF header (%PDF-).');
  }
  return buffer;
}

/**
 * Downloads the full original PDF and verifies its byte size, header,
 * and PDF.js structural integrity BEFORE returning any Blob for rendering or saving.
 * Automatically retries via the streaming server proxy if direct transfer fails or truncates.
 */
async function downloadAndVerifyOriginalPdf(
  url: string,
  label: string,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal
): Promise<VerifiedPdfResult> {
  const buffer = await downloadOriginalPdfBuffer(url, label, onProgress, signal);
  return verifyPdfIntegrity(buffer, onProgress);
}

export interface ScanCopyPayload {
  bookId: string;
  mode: 'pdf' | 'scan-images';
  isNativeOriginalPdf?: boolean;
  totalPages?: number;
  title: string;
  author: string;
  language: string;
  sourceLabel: string;
  pdfBlob?: Blob;
  scanImageUrls?: string[];
  parsedBook?: BookRecord;
  previewUrl?: string;
  resolvedFormats: ResolvedWorldFormats;
}

export interface QuickViewTocEntry {
  title: string;
  page?: number;
}

export interface QuickViewPreviewData {
  summary: string;
  authorName: string;
  authorDetails: string;
  authorLifespan?: string;
  publisher?: string;
  publishedYear?: number;
  pageCount?: number;
  language?: string;
  subjects: string[];
  tableOfContents?: QuickViewTocEntry[];
  initialPageImages: string[];
  initialPageExcerpts: Array<{ pageNumber: number; label: string; text: string }>;
  iaIdentifier?: string;
  resolvedFormats?: WorldBookFormats;
}

const scanCopyCache = new Map<string, ScanCopyPayload>();
const quickPreviewClientCache = new Map<string, QuickViewPreviewData>();
const quickPreviewInFlight = new Map<string, Promise<QuickViewPreviewData>>();

export function getCachedScanCopy(bookId: string): ScanCopyPayload | null {
  return scanCopyCache.get(bookId) || null;
}

export function cacheParsedWorldBookScanCopy(itemId: string, book: BookRecord, item?: WorldBookResult): void {
  if (!itemId || !book.rawPdfBlob || book.rawPdfBlob.size < 64) return;
  if (scanCopyCache.has(itemId)) return;
  scanCopyCache.set(itemId, {
    bookId: itemId,
    mode: 'pdf',
    isNativeOriginalPdf: book.directPrintNoOcr,
    totalPages: book.totalPages,
    title: book.title,
    author: book.author,
    language: book.language || item?.language || 'en',
    sourceLabel: item?.sources?.[0] || book.category || 'World Archive',
    pdfBlob: book.rawPdfBlob,
    parsedBook: book,
    previewUrl: item?.previewUrl,
    resolvedFormats: {
      pdf: item?.formats?.pdf || book.sourceUrl,
      epub: item?.formats?.epub,
      txt: item?.formats?.txt,
      iaIdentifier: item?.iaIdentifier,
      coverUrl: item?.coverUrl,
    },
  });
}

export function prewarmCardQuickAction(item: WorldBookResult): void {
  if (!item?.id) return;
  prewarmWorldBookFormats(item);
}

/**
 * Lazily opens a remote PDF via HTTP Range requests (64KB chunks) to extract total pages,
 * PDF outline/TOC, and render/extract the first 3-5 pages without downloading the full heavy file.
 */
export async function loadPdfQuickPreviewViaRange(
  pdfUrl: string,
  signal?: AbortSignal,
  maxPreviewPages = 5
): Promise<{
  pageCount?: number;
  tableOfContents: QuickViewTocEntry[];
  initialPageImages: string[];
  initialPageExcerpts: Array<{ pageNumber: number; label: string; text: string }>;
}> {
  if (!pdfUrl || typeof document === 'undefined') {
    return { tableOfContents: [], initialPageImages: [], initialPageExcerpts: [] };
  }

  const proxiedUrl = pdfUrl.startsWith('/api/')
    ? resolveApiUrl(pdfUrl)
    : resolveApiUrl(`/api/proxy-book?url=${encodeURIComponent(pdfUrl)}&expect=pdf`);

  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 8500);
  const onParentAbort = () => timeoutCtrl.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;

  try {
    await ensurePdfWorkerConfigured(false);
    loadingTask = pdfjsLib.getDocument(buildPdfRangeUrlParams(proxiedUrl));
    const docPromise = loadingTask.promise;
    const raceTimeout = new Promise<never>((_resolve, reject) => {
      timeoutCtrl.signal.addEventListener('abort', () => {
        void loadingTask?.destroy().catch(() => {});
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });

    pdfDoc = await Promise.race([docPromise, raceTimeout]);
    if (timeoutCtrl.signal.aborted) {
      return { tableOfContents: [], initialPageImages: [], initialPageExcerpts: [] };
    }

    const pageCount = pdfDoc.numPages || undefined;
    const tableOfContents: QuickViewTocEntry[] = [];

    try {
      const outline = await pdfDoc.getOutline();
      if (Array.isArray(outline)) {
        const collectOutline = async (
          nodes: typeof outline,
          depth = 0
        ): Promise<void> => {
          for (const node of nodes) {
            if (tableOfContents.length >= 14) break;
            const title = (node.title || '').replace(/\s+/g, ' ').trim();
            if (title) {
              let pageNum: number | undefined;
              try {
                if (Array.isArray(node.dest) && node.dest[0]) {
                  const idx = await pdfDoc!.getPageIndex(node.dest[0] as never);
                  pageNum = idx + 1;
                } else if (typeof node.dest === 'string') {
                  const resolved = await pdfDoc!.getDestination(node.dest);
                  if (Array.isArray(resolved) && resolved[0]) {
                    const idx = await pdfDoc!.getPageIndex(resolved[0] as never);
                    pageNum = idx + 1;
                  }
                }
              } catch {
                // Keep outline entry without resolved page number
              }
              tableOfContents.push({
                title: depth > 0 ? `  ${title}` : title,
                page: pageNum,
              });
            }
            if (Array.isArray(node.items) && node.items.length > 0 && depth < 1) {
              await collectOutline(node.items, depth + 1);
            }
          }
        };
        await collectOutline(outline, 0);
      }
    } catch {
      // PDF outline unavailable
    }

    const pagesToRender = Math.min(maxPreviewPages, Math.max(1, pdfDoc.numPages || 1));
    const initialPageImages: string[] = [];
    const initialPageExcerpts: Array<{ pageNumber: number; label: string; text: string }> = [];

    for (let p = 1; p <= pagesToRender; p++) {
      if (timeoutCtrl.signal.aborted) break;
      try {
        const page = await pdfDoc.getPage(p);
        const vp = page.getViewport({ scale: 0.72 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
          initialPageImages.push(canvas.toDataURL('image/jpeg', 0.82));
        }
        canvas.width = 0;
        canvas.height = 0;

        try {
          const textContent = await page.getTextContent();
          const txt = (textContent.items as Array<{ str?: string }>)
            .map((it) => it.str || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (txt.length >= 25) {
            initialPageExcerpts.push({
              pageNumber: p,
              label: `Page ${p}`,
              text: txt.slice(0, 900),
            });
          }
        } catch {
          // Scanned PDF page without text layer
        }
      } catch {
        break;
      }
    }

    return { pageCount, tableOfContents, initialPageImages, initialPageExcerpts };
  } catch {
    return { tableOfContents: [], initialPageImages: [], initialPageExcerpts: [] };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
    try {
      await (pdfDoc as unknown as { destroy?: () => Promise<void> })?.destroy?.();
    } catch {
      // ignore
    }
    try {
      await loadingTask?.destroy();
    } catch {
      // ignore
    }
  }
}

export async function fetchQuickViewPreview(
  item: WorldBookResult,
  signal?: AbortSignal
): Promise<QuickViewPreviewData> {
  const cached = quickPreviewClientCache.get(item.id);
  if (cached) return cached;

  const existingFlight = !signal ? quickPreviewInFlight.get(item.id) : undefined;
  if (existingFlight) return existingFlight;

  const runPreview = async (): Promise<QuickViewPreviewData> => {
    let data: QuickViewPreviewData | null = null;
    try {
      const params = new URLSearchParams();
      params.set('id', item.id);
      params.set('title', item.title);
      params.set('author', item.author);
      if (item.iaIdentifier) params.set('ia', item.iaIdentifier);
      if (item.previewUrl) params.set('previewUrl', item.previewUrl);
      const handoff = prepareNormalizedBookHandoff(item);
      if (handoff.formats.pdf) params.set('pdf', handoff.formats.pdf);
      if (handoff.formats.epub) params.set('epub', handoff.formats.epub);
      if (handoff.formats.txt) params.set('txt', handoff.formats.txt);
      if (item.language) params.set('language', item.language);
      if (item.publishedYear) params.set('year', String(item.publishedYear));
      if (item.pageCount) params.set('pages', String(item.pageCount));
      if (item.subjects.length) params.set('subjects', item.subjects.slice(0, 6).join('||'));
      if (item.description) params.set('description', item.description.slice(0, 1200));
      if (item.authorDetails) params.set('authorDetails', item.authorDetails.slice(0, 400));
      if (item.publisher) params.set('publisher', item.publisher);

      const res = await fetch(resolveApiUrl(`/api/quick-preview?${params.toString()}`), { signal });
      if (res.ok && !isHtmlFallbackResponse(res)) {
        data = (await res.json()) as QuickViewPreviewData;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }

    const basePreview: QuickViewPreviewData = data || {
      summary:
        item.description ||
        `“${item.title}” by ${item.author}${
          item.publishedYear ? ` (${item.publishedYear})` : ''
        } from ${item.sources.join(', ') || 'World Archive'}.${
          item.subjects.length ? ` Subjects: ${item.subjects.slice(0, 4).join(', ')}.` : ''
        }`,
      authorName: item.author,
      authorDetails:
        item.authorDetails ||
        (item.subjects.length
          ? `Attributed author with archival works in ${item.subjects.slice(0, 3).join(', ')}.`
          : `Attributed author of “${item.title}”.`),
      publisher: item.publisher,
      publishedYear: item.publishedYear,
      pageCount: item.pageCount,
      language: item.language,
      subjects: item.subjects.slice(0, 6),
      tableOfContents: [],
      initialPageImages: [],
      initialPageExcerpts: [],
      iaIdentifier: item.iaIdentifier,
      resolvedFormats: {
        pdf: item.formats?.pdf || item.normalized?.pdfUrl || undefined,
        epub: item.formats?.epub || item.normalized?.epubUrl || undefined,
        txt: item.formats?.txt || item.normalized?.textUrl || undefined,
      },
    };

    const effectivePdfUrl =
      basePreview.resolvedFormats?.pdf || item.formats?.pdf || item.normalized?.pdfUrl || undefined;
    if (effectivePdfUrl && basePreview.initialPageImages.length === 0) {
      const pdfRangePreview = await loadPdfQuickPreviewViaRange(effectivePdfUrl, signal, 5);
      if (pdfRangePreview.pageCount && (!basePreview.pageCount || basePreview.pageCount < pdfRangePreview.pageCount)) {
        basePreview.pageCount = pdfRangePreview.pageCount;
      }
      if (
        pdfRangePreview.tableOfContents.length > 0 &&
        (!basePreview.tableOfContents || basePreview.tableOfContents.length === 0)
      ) {
        basePreview.tableOfContents = pdfRangePreview.tableOfContents;
      }
      if (pdfRangePreview.initialPageImages.length > 0) {
        basePreview.initialPageImages = pdfRangePreview.initialPageImages;
      }
      if (pdfRangePreview.initialPageExcerpts.length > 0 && basePreview.initialPageExcerpts.length === 0) {
        basePreview.initialPageExcerpts = pdfRangePreview.initialPageExcerpts;
      }
    }

    if (
      data !== null ||
      basePreview.initialPageImages.length > 0 ||
      basePreview.initialPageExcerpts.length > 0 ||
      (basePreview.tableOfContents?.length || 0) > 0
    ) {
      quickPreviewClientCache.set(item.id, basePreview);
    }
    return basePreview;
  };

  if (!signal) {
    const promise = runPreview().finally(() => {
      quickPreviewInFlight.delete(item.id);
    });
    quickPreviewInFlight.set(item.id, promise);
    return promise;
  }

  return runPreview();
}

function isValidPdfBuffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 64) return false;
  const header = new TextDecoder('ascii').decode(buffer.slice(0, 16));
  return header.includes('%PDF-');
}

async function resolveVerifiedFormats(
  item: WorldBookResult,
  signal?: AbortSignal,
  fastMode = false
): Promise<WorldBookResult['formats']> {
  const detailed = await resolveVerifiedFormatsDetailed(item, signal, fastMode);
  return { epub: detailed.epub, txt: detailed.txt, pdf: detailed.pdf } as WorldBookResult['formats'];
}

function buildFallbackCatalogSections(item: WorldBookResult, extraParagraphs: string[] = []) {
  return [
    {
      heading: item.title,
      paragraphs: [
        `Author: ${item.author}`,
        `Source Archive: ${item.sources.join(', ') || 'World Open Library'}`,
        item.publishedYear ? `Published Year: ${item.publishedYear}` : '',
        item.pageCount ? `Estimated Pages: ${item.pageCount}` : '',
        item.subjects.length ? `Subjects: ${item.subjects.join(' · ')}` : '',
        item.previewUrl ? `Catalog Record URL: ${item.previewUrl}` : '',
        ...extraParagraphs,
      ].filter(Boolean),
    },
  ];
}

/**
 * Fetches ALL scan page URLs in bounded parallel batches (preserving exact page order and full aspect ratio)
 * and compiles them into a single multi-page PDF Blob without artificial page caps or cropping.
 */
export async function compileScanImageUrlsToPdfBlob(
  item: Pick<WorldBookResult, 'title' | 'author' | 'sources' | 'publishedYear' | 'pageCount' | 'subjects' | 'previewUrl'>,
  scanImageUrls: string[],
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal
): Promise<Blob> {
  const total = scanImageUrls.length;
  const blobs: Blob[] = [];
  const BATCH_SIZE = 6;
  let consecutiveTrailingMisses = 0;

  for (let start = 0; start < total; start += BATCH_SIZE) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const batch = scanImageUrls.slice(start, start + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (rawUrl) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          try {
            const res = await fetchWithCorsFallback(rawUrl, signal, false);
            if (res.ok) {
              const b = await res.blob();
              if (b.size > 400) return b;
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
          }
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, attempt === 0 ? 250 : 650));
          }
        }
        return null;
      })
    );

    let batchHits = 0;
    for (const b of results) {
      if (b) {
        blobs.push(b);
        batchHits++;
        consecutiveTrailingMisses = 0;
      } else if (blobs.length > 0) {
        consecutiveTrailingMisses++;
      }
    }

    const done = Math.min(total, start + batch.length);
    onProgress?.(
      `Collecting complete scan page ${done} of ${total}…`,
      15 + Math.round((done / Math.max(1, total)) * 65)
    );

    if (
      blobs.length > 0 &&
      batchHits === 0 &&
      consecutiveTrailingMisses >= Math.max(18, BATCH_SIZE * 3)
    ) {
      break;
    }
  }

  onProgress?.(`Compiling ${blobs.length || total} complete scan pages into Original PDF…`, 86);
  const { exportScanImagesToPdfBlob } = await import('./pdfExporter');
  return exportScanImagesToPdfBlob(
    item.title,
    item.author,
    blobs,
    buildFallbackCatalogSections(item as WorldBookResult)
  );
}

/**
 * 1-Click Fast Scan Copy Loader for ANY World Books search result:
 * Streams authentic PDF immediately (no OCR), falls back to Archive scan page images,
 * EPUB/TXT rendered pages, or clean archival print PDF so EVERY result opens cleanly in 1 click.
 */
export async function loadScanCopyForWorldBook(
  item: WorldBookResult,
  activeCategory: string,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal,
  options?: { allowCatalogStubFallback?: boolean }
): Promise<ScanCopyPayload> {
  const cached = scanCopyCache.get(item.id);
  if (cached && (cached.mode !== 'pdf' || (cached.pdfBlob && cached.pdfBlob.size >= 64))) {
    onProgress?.('Verified scan copy ready', 100);
    return cached;
  }

  onProgress?.(`Finding scan copy for ${item.title}…`, 10);
  const resolved = await resolveVerifiedFormatsDetailed(item, signal);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const sourceLabel = item.sources[0] || 'World Archive';
  let lastSourceError: unknown = null;

  // 1. Native PDF Scan Copy (fully download & verify PDF integrity before rendering/saving)
  if (resolved.pdf) {
    try {
      onProgress?.('Downloading & verifying original PDF…', 20);
      const verified = await downloadAndVerifyOriginalPdf(
        resolved.pdf,
        'Downloading Original PDF',
        onProgress,
        signal
      );
      const payload: ScanCopyPayload = {
        bookId: item.id,
        mode: 'pdf',
        isNativeOriginalPdf: true,
        totalPages: verified.numPages,
        title: item.title,
        author: item.author,
        language: item.language || 'en',
        sourceLabel,
        pdfBlob: verified.pdfBlob,
        previewUrl: item.previewUrl,
        resolvedFormats: resolved,
      };
      scanCopyCache.set(item.id, payload);
      onProgress?.(`Verified original PDF (${verified.numPages} pages)`, 100);
      return payload;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastSourceError = err;
    }
  }

  // 2. Archive Scanned Page Images (all complete scan pages when standalone PDF isn't listed)
  if (resolved.scanPageUrls && resolved.scanPageUrls.length > 0) {
    try {
      onProgress?.('Loading complete scanned book pages…', 45);
      let verifiedScanImage = false;
      let resolvedScanPrefix = '/api/proxy-book';
      for (const probeCandidate of resolved.scanPageUrls.slice(0, 2)) {
        const probe = await fetchWithCorsFallback(probeCandidate, signal, false);
        const isImg =
          probe.ok && (probe.headers.get('content-type') || '').startsWith('image/');
        const probeUrl = probe.url || '';
        await probe.body?.cancel().catch(() => {});
        if (isImg) {
          verifiedScanImage = true;
          if (!probeUrl.includes('/api/proxy-book') && !probeUrl.includes('api.allorigins.win')) {
            resolvedScanPrefix = 'direct';
          } else if (probeUrl.includes('api.allorigins.win')) {
            resolvedScanPrefix = 'allorigins';
          }
          break;
        }
      }
      if (verifiedScanImage) {
        const proxiedUrls = resolved.scanPageUrls.map((u) => {
          if (resolvedScanPrefix === 'allorigins') {
            return `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`;
          }
          if (resolvedScanPrefix === 'direct') return u;
          return resolveApiUrl(`/api/proxy-book?url=${encodeURIComponent(u)}`);
        });
        const payload: ScanCopyPayload = {
          bookId: item.id,
          mode: 'scan-images',
          totalPages: proxiedUrls.length,
          title: item.title,
          author: item.author,
          language: item.language || 'en',
          sourceLabel,
          scanImageUrls: proxiedUrls,
          previewUrl: item.previewUrl,
          resolvedFormats: resolved,
        };
        scanCopyCache.set(item.id, payload);
        onProgress?.(`Complete scan pages loaded (${proxiedUrls.length} pages)`, 100);
        return payload;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastSourceError = lastSourceError || err;
    }
  }

  // 3. Full EPUB / TXT book -> parse & build formatted print PDF (bypassing scan lookup to prevent recursion)
  if (resolved.epub || resolved.txt) {
    try {
      onProgress?.('Preparing formatted scan pages…', 40);
      const richItem: WorldBookResult = {
        ...item,
        iaIdentifier: undefined,
        formats: {
          pdf: undefined,
          epub: resolved.epub,
          txt: resolved.txt,
        },
      };
      const importedBook = await importWorldBook(richItem, activeCategory, onProgress, {
        skipArchiveLookup: true,
      });
      const book =
        importedBook.rawPdfBlob && importedBook.rawPdfBlob.size >= 64
          ? importedBook
          : ensureBookHasOriginalPdf(importedBook);
      if (book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
        const payload: ScanCopyPayload = {
          bookId: item.id,
          mode: 'pdf',
          totalPages: book.totalPages || book.chapters.length,
          title: book.title,
          author: book.author,
          language: book.language || item.language || 'en',
          sourceLabel,
          pdfBlob: book.rawPdfBlob,
          parsedBook: book,
          previewUrl: item.previewUrl,
          resolvedFormats: resolved,
        };
        scanCopyCache.set(item.id, payload);
        onProgress?.('Scan copy ready', 100);
        return payload;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastSourceError = lastSourceError || err;
    }
  }

  if (options?.allowCatalogStubFallback === false && lastSourceError) {
    throw lastSourceError instanceof Error
      ? lastSourceError
      : new Error(`Unable to download full book for "${item.title}".`);
  }

  // 4. Web preview / catalog entry fallback -> fetch readable edition or generate clean print copy PDF
  const extraParagraphs: string[] = [];
  if (item.previewUrl) {
    try {
      onProgress?.('Fetching open catalog page…', 60);
      const webRes = await fetchWithCorsFallback(item.previewUrl, signal, false);
      if (webRes.ok) {
        const html = await webRes.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        doc.querySelectorAll('script, style, nav, header, footer, aside').forEach((el) => el.remove());
        const paras = Array.from(doc.querySelectorAll('p'))
          .map((p) => (p.textContent || '').replace(/\s+/g, ' ').trim())
          .filter((t) => t.length > 35);
        extraParagraphs.push(...paras);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }

  const imageBlobs: Blob[] = [];
  const coverToTry = resolved.coverUrl || item.coverUrl;
  if (coverToTry && !coverToTry.startsWith('data:')) {
    try {
      const cRes = await fetchWithCorsFallback(coverToTry, signal);
      const cBlob = await cRes.blob();
      if (cBlob.size > 500 && cBlob.type.startsWith('image/')) {
        imageBlobs.push(cBlob);
      }
    } catch {
      // ignore cover fetch error
    }
  }

  onProgress?.('Generating complete scan PDF copy…', 85);
  const { exportSectionsToPdfBlob, exportScanImagesToPdfBlob } = await import('./pdfExporter');
  const recordPdf =
    extraParagraphs.length > 0 || imageBlobs.length === 0
      ? await exportSectionsToPdfBlob(
          item.title,
          `${item.author} · ${sourceLabel}`,
          buildFallbackCatalogSections(item, extraParagraphs)
        )
      : await exportScanImagesToPdfBlob(
          item.title,
          item.author,
          imageBlobs,
          buildFallbackCatalogSections(item, extraParagraphs)
        );

  const verifiedFallback = await verifyPdfIntegrity(recordPdf).catch(() => null);
  const payload: ScanCopyPayload = {
    bookId: item.id,
    mode: 'pdf',
    totalPages: verifiedFallback?.numPages || 1,
    title: item.title,
    author: item.author,
    language: item.language || 'en',
    sourceLabel,
    pdfBlob: verifiedFallback?.pdfBlob || recordPdf,
    previewUrl: item.previewUrl,
    resolvedFormats: resolved,
  };
  scanCopyCache.set(item.id, payload);
  onProgress?.('Scan copy ready', 100);
  return payload;
}

export function extractReadableTextFromStructuredPayload(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  // 1. MediaWiki API JSON response (Wikisource multilingual chapters / full-text extracts)
  if (trimmed.startsWith('{') && trimmed.includes('"extract"')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        query?: { pages?: Record<string, { title?: string; extract?: string }> };
      };
      const pagesObj = parsed.query?.pages;
      if (pagesObj) {
        const extracts = Object.values(pagesObj)
          .map((p) => (p?.title && p?.extract ? `${p.title}\n\n${p.extract}` : p?.extract || ''))
          .filter((t) => t.trim().length > 0);
        if (extracts.length > 0) {
          return extracts.join('\n\n');
        }
      }
    } catch {
      // Fallback to raw if malformed JSON
    }
  }

  // 2. JATS / PubMed Central / NCBI XML full text
  if (/^<(?:pmc-articleset|\?xml|article|jats:article)/i.test(trimmed)) {
    const cleanedXml = trimmed
      .replace(/<(?:ref-list|xref|tex-math|mml:math|table-wrap)[^>]*>[\s\S]*?<\/(?:ref-list|xref|tex-math|mml:math|table-wrap)>/gi, ' ')
      .replace(/<[^>]+>/g, (tag) => (/^<\/?(?:p|title|article-title|sec|abstract|h\d)\b/i.test(tag) ? '\n\n' : ' '));

    const decoded = cleanedXml
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, (_, n) => {
        const code = Number(n);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (decoded.length > 40) {
      return decoded;
    }
  }

  return raw;
}

export async function importWorldBook(
  item: WorldBookResult,
  activeCategory: string,
  onProgress?: ParseProgressCallback,
  options?: { skipArchiveLookup?: boolean; fastOpen?: boolean }
): Promise<BookRecord> {
  const defaultCategory =
    activeCategory !== 'All Books'
      ? activeCategory
      : item.subjects[0] || 'World Books';
  const useFastOpen = options?.fastOpen !== false;

  // Reuse already-loaded Quick View Original PDF / Scan Copy instantaneously if available
  const cachedScan = !options?.skipArchiveLookup ? scanCopyCache.get(item.id) : undefined;
  if (cachedScan) {
    if (cachedScan.parsedBook && cachedScan.parsedBook.rawPdfBlob && cachedScan.parsedBook.rawPdfBlob.size >= 64) {
      onProgress?.('Opening verified Original PDF…', 100);
      return cachedScan.parsedBook;
    }
    if (cachedScan.pdfBlob && cachedScan.pdfBlob.size >= 64) {
      const buf = await cachedScan.pdfBlob.arrayBuffer();
      const book = await parsePdfBookDirectNoOcr(
        buf,
        `${item.title}.pdf`,
        {
          title: item.title,
          author: item.author,
          category: defaultCategory,
          language: item.language || 'en',
          sourceUrl: cachedScan.resolvedFormats?.pdf || item.previewUrl || item.id,
          fastOpen: useFastOpen,
        },
        onProgress
      );
      cacheParsedWorldBookScanCopy(item.id, book, item);
      return book;
    }
    if (cachedScan.scanImageUrls && cachedScan.scanImageUrls.length > 0) {
      const compiled = await compileScanImageUrlsToPdfBlob(item, cachedScan.scanImageUrls, onProgress);
      const buf = await compiled.arrayBuffer();
      const book = await parsePdfBookDirectNoOcr(
        buf,
        `${item.title}.pdf`,
        {
          title: item.title,
          author: item.author,
          category: defaultCategory,
          language: item.language || 'en',
          sourceUrl: item.previewUrl || item.id,
          fastOpen: useFastOpen,
        },
        onProgress
      );
      cacheParsedWorldBookScanCopy(item.id, book, item);
      return book;
    }
  }

  onProgress?.(`Connecting to ${item.sources[0] || 'library'}…`, 14);
  const handoffItem = prepareNormalizedBookHandoff(item, activeCategory);
  const hasDirectFormatUrl = Boolean(
    handoffItem.formats.pdf || handoffItem.formats.epub || handoffItem.formats.txt
  );
  // Skip blocking 6s metadata roundtrip when a direct verified URL is already present on the card
  const detailed = options?.skipArchiveLookup
    ? ({ ...handoffItem.formats, coverUrl: handoffItem.coverUrl } as ResolvedWorldFormats)
    : await resolveVerifiedFormatsDetailed(handoffItem, undefined, hasDirectFormatUrl);

  const buildCandidates = (f: ResolvedWorldFormats) => {
    const list: Array<{ type: 'epub' | 'txt' | 'pdf'; url: string }> = [];
    if (f.pdf) list.push({ type: 'pdf', url: f.pdf });
    if (f.epub) list.push({ type: 'epub', url: f.epub });
    if (f.txt) list.push({ type: 'txt', url: f.txt });
    return list;
  };

  const tryCandidateList = async (list: Array<{ type: 'epub' | 'txt' | 'pdf'; url: string }>) => {
    let lastError: unknown = null;
    for (const candidate of list) {
      try {
        const meta = {
          title: item.title,
          author: item.author,
          category: defaultCategory,
          language: item.language || 'en',
          sourceUrl: candidate.url,
          fastOpen: useFastOpen,
        };

        let book: BookRecord;
        if (candidate.type === 'pdf') {
          const pdfBuffer = await downloadOriginalPdfBuffer(
            candidate.url,
            'Downloading Original PDF',
            onProgress
          );
          book = await parsePdfBookDirectNoOcr(
            pdfBuffer,
            `${item.title}.pdf`,
            meta,
            onProgress
          );
        } else {
          const response = await fetchWithCorsFallback(candidate.url);
          const buffer = await readResponseWithProgress(
            response,
            `Downloading ${candidate.type.toUpperCase()}`,
            onProgress
          );
          if (candidate.type === 'epub') {
            book = await parseEpubBook(buffer, `${item.title}.epub`, meta, onProgress);
          } else {
            onProgress?.('Formatting PDF pages from text…', 65);
            const rawDecoded = new TextDecoder('utf-8').decode(buffer);
            const text = extractReadableTextFromStructuredPayload(rawDecoded);
            const chapters = extractChaptersFromPlainText(text);
            book = ensureBookHasOriginalPdf({
              id: createSafeId('book'),
              title: meta.title,
              author: meta.author,
              language: detectTextLanguage(text) || meta.language,
              category: meta.category,
              format: 'txt',
              coverSvgDataUrl: generateTypographicCoverSvg(
                meta.title,
                meta.author,
                meta.category
              ),
              chapters,
              totalWords: chapters.reduce((s, c) => s + c.wordCount, 0),
              sourceUrl: candidate.url,
              createdAt: Date.now(),
            });
          }
        }

        if (!book.coverBlob && item.coverUrl && !useFastOpen) {
          try {
            const coverRes = await fetchWithCorsFallback(item.coverUrl);
            const rawBlob = await coverRes.blob();
            book.coverBlob = await imageBlobToCroppedWebp(rawBlob);
          } catch {
            // Keep deterministic/page-1 cover
          }
        }

        cacheParsedWorldBookScanCopy(item.id, book, item);
        onProgress?.('Complete', 100);
        return { book, error: null as unknown };
      } catch (err) {
        lastError = err;
      }
    }
    return { book: null as BookRecord | null, error: lastError };
  };

  // Try verified Original PDF first (skip weak Google Books rate-limited links if stronger formats exist)
  const allCandidates = buildCandidates(detailed);
  const pdfOnlyCandidates = allCandidates.filter(
    (c) =>
      c.type === 'pdf' &&
      (!isWeakExternalPdfUrl(c.url) ||
        (!detailed.epub && !detailed.txt && !(detailed.scanPageUrls && detailed.scanPageUrls.length > 0)))
  );
  let lastAttemptError: unknown = null;
  if (pdfOnlyCandidates.length > 0) {
    const pdfAttempt = await tryCandidateList(pdfOnlyCandidates);
    if (pdfAttempt.book) {
      return pdfAttempt.book;
    }
    lastAttemptError = pdfAttempt.error;
  }

  // If initial fastMode lookup bypassed deep IA resolution and failed, try full archive format discovery once
  if (hasDirectFormatUrl && !options?.skipArchiveLookup && item.iaIdentifier) {
    const fullDetailed = await resolveVerifiedFormatsDetailed(handoffItem, undefined, false);
    const fullPdfOnly = buildCandidates(fullDetailed).filter(
      (c) => c.type === 'pdf' && !pdfOnlyCandidates.some((prev) => prev.url === c.url)
    );
    if (fullPdfOnly.length > 0) {
      const retryAttempt = await tryCandidateList(fullPdfOnly);
      if (retryAttempt.book) return retryAttempt.book;
      lastAttemptError = retryAttempt.error || lastAttemptError;
    }
    if (!detailed.scanPageUrls && fullDetailed.scanPageUrls) {
      detailed.scanPageUrls = fullDetailed.scanPageUrls;
    }
    if (!detailed.epub && fullDetailed.epub) detailed.epub = fullDetailed.epub;
    if (!detailed.txt && fullDetailed.txt) detailed.txt = fullDetailed.txt;
  }

  // If no standalone .pdf file was downloadable, compile ALL Archive scan pages into a complete Original PDF (matching Quick View)
  if (!options?.skipArchiveLookup && detailed.scanPageUrls && detailed.scanPageUrls.length > 0) {
    try {
      const firstProbe = await fetchWithCorsFallback(detailed.scanPageUrls[0], undefined, false);
      const probeOk =
        firstProbe.ok && (firstProbe.headers.get('content-type') || '').startsWith('image/');
      await firstProbe.body?.cancel().catch(() => {});
      if (probeOk) {
        const compiledBlob = await compileScanImageUrlsToPdfBlob(item, detailed.scanPageUrls, onProgress);
        const buf = await compiledBlob.arrayBuffer();
        const scanBook = await parsePdfBookDirectNoOcr(
          buf,
          `${item.title}.pdf`,
          {
            title: item.title,
            author: item.author,
            category: defaultCategory,
            language: item.language || 'en',
            sourceUrl: item.previewUrl || item.id,
          },
          onProgress
        );
        return scanBook;
      }
    } catch (err) {
      lastAttemptError = err;
    }
  }

  // Fallback to EPUB/TXT formatted into complete multi-page Original PDF
  const textCandidates = allCandidates.filter((c) => c.type !== 'pdf');
  if (textCandidates.length > 0) {
    const textAttempt = await tryCandidateList(textCandidates);
    if (textAttempt.book) {
      return textAttempt.book;
    }
    if (textAttempt.error) lastAttemptError = textAttempt.error;
  }

  const isCatalogLandingPage = (url: string) =>
    /(?:openlibrary\.org\/works\/|gutenberg\.org\/ebooks\/|archive\.org\/details\/|books\.google\.)/i.test(
      url
    );

  if (!options?.skipArchiveLookup && item.previewUrl && !isCatalogLandingPage(item.previewUrl)) {
    return importBookFromDirectUrl(item.previewUrl, onProgress);
  }

  throw lastAttemptError instanceof Error
    ? lastAttemptError
    : new Error('This catalog entry has no open full-text PDF, scan copy, EPUB, or TXT file.');
}

/**
 * Direct Original Print Importer (Without OCR):
 * Resolves verified PDF directly (from Internet Archive, Open Library, OAPEN, arXiv, Google Books)
 * and loads EVERY page intact via parsePdfBookDirectNoOcr without OCR or page truncation.
 */
export async function importWorldBookDirectPrint(
  item: WorldBookResult,
  activeCategory: string,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  onProgress?.(`Opening complete original PDF for ${item.title}…`, 5);
  const meta = {
    title: item.title,
    author: item.author,
    category:
      activeCategory !== 'All Books'
        ? activeCategory
        : item.subjects[0] || 'Original Print',
    language: item.language || 'en',
  };

  const scan = await loadScanCopyForWorldBook(item, activeCategory, onProgress);

  if (scan.parsedBook) {
    return { ...scan.parsedBook, directPrintNoOcr: true };
  }

  if (scan.pdfBlob) {
    const buffer = await scan.pdfBlob.arrayBuffer();
    const book = await parsePdfBookDirectNoOcr(
      buffer,
      `${item.title}.pdf`,
      { ...meta, sourceUrl: scan.resolvedFormats.pdf || item.previewUrl || item.id },
      onProgress
    );
    if (!book.coverBlob && item.coverUrl) {
      try {
        const coverRes = await fetchWithCorsFallback(item.coverUrl);
        const rawBlob = await coverRes.blob();
        book.coverBlob = await imageBlobToCroppedWebp(rawBlob);
      } catch {
        // Keep page-1 cropped cover or SVG fallback
      }
    }
    return book;
  }

  if (scan.scanImageUrls && scan.scanImageUrls.length > 0) {
    const compiled = await compileScanImageUrlsToPdfBlob(item, scan.scanImageUrls, onProgress);
    const buffer = await compiled.arrayBuffer();
    return parsePdfBookDirectNoOcr(
      buffer,
      `${item.title}.pdf`,
      { ...meta, sourceUrl: item.previewUrl || item.id },
      onProgress
    );
  }

  const imported = await importWorldBook(item, activeCategory, onProgress);
  return { ...imported, directPrintNoOcr: true };
}

export async function importDirectPrintFromUrl(
  rawUrl: string,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Please enter a valid http:// or https:// PDF URL.');
  }

  let targetUrl = url;
  if (!/\.pdf(\?|$)/i.test(url)) {
    onProgress?.('Checking website for original PDF…', 6);
    try {
      const discRes = await fetch(resolveApiUrl(`/api/discover-pdf?url=${encodeURIComponent(url)}`));
      if (discRes.ok && !isHtmlFallbackResponse(discRes)) {
        const disc = (await discRes.json()) as { pdf?: string };
        if (disc.pdf) targetUrl = disc.pdf;
      }
    } catch {
      // Proceed with direct url
    }
  }

  onProgress?.('Downloading & verifying original PDF (no OCR)…', 12);
  const verified = await downloadAndVerifyOriginalPdf(
    targetUrl,
    'Downloading Original PDF',
    onProgress
  );

  const urlPath = new URL(targetUrl).pathname;
  const rawName = decodeURIComponent(urlPath.split('/').pop() || 'Original Print Book');

  return parsePdfBookDirectNoOcr(
    verified.buffer,
    rawName.endsWith('.pdf') ? rawName : `${rawName}.pdf`,
    { sourceUrl: targetUrl, category: 'Original Print' },
    onProgress
  );
}

export { triggerBlobDownload };

function buildSafeFilenameSlug(title: string): string {
  return (
    title
      .replace(/[^a-z0-9\u0900-\u097f]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 60) || 'book'
  );
}

/**
 * 1-Click Full PDF Download:
 * - Reuses offline IndexedDB / Scan Copy PDF instantaneously when cached.
 * - Downloads native PDF directly when available (all pages intact, unlimited file size, streaming proxy handoff for huge files).
 * - Otherwise compiles ALL scan pages or EPUB/TXT chapters so 1-click PDF saves the complete book.
 */
export async function downloadFullPdfForWorldBook(
  item: WorldBookResult,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal,
  existingBook?: BookRecord
): Promise<string> {
  onProgress?.(`Preparing full PDF for ${item.title}…`, 14);
  const safeName = buildSafeFilenameSlug(item.title);

  const inMemoryScan = scanCopyCache.get(item.id);
  const reusablePdfBlob =
    existingBook?.rawPdfBlob && existingBook.rawPdfBlob.size >= 64
      ? existingBook.rawPdfBlob
      : inMemoryScan?.pdfBlob && inMemoryScan.pdfBlob.size >= 64
      ? inMemoryScan.pdfBlob
      : null;

  if (reusablePdfBlob) {
    onProgress?.('Preparing cached offline PDF…', 85);
    triggerBlobDownload(reusablePdfBlob, `${safeName}.pdf`);
    onProgress?.('PDF Saved', 100);
    return 'PDF';
  }

  let primaryError: unknown = null;
  const handoffItem = prepareNormalizedBookHandoff(item);
  const directPdfUrl = handoffItem.formats.pdf;
  const hasDownloadableSource = Boolean(
    directPdfUrl || handoffItem.formats.epub || handoffItem.formats.txt || handoffItem.iaIdentifier
  );

  // If the catalog entry explicitly advertises a direct downloadable PDF, try streaming it directly
  // so huge (>120 MB) native PDFs can hand off straight to browser disk download without OOM.
  if (directPdfUrl && typeof document !== 'undefined') {
    try {
      const response = await fetchWithCorsFallback(directPdfUrl, signal, true);
      const streamed = await readResponseToBlobWithProgress(
        response,
        'Downloading Original PDF',
        onProgress,
        signal,
        'application/pdf',
        true,
        () =>
          triggerProxyUrlDownload(directPdfUrl, `${safeName}.pdf`, {
            expectPdf: true,
          })
      );
      if (streamed.handedOffToBrowserDownload) {
        onProgress?.('Full PDF Download Started', 100);
        return 'PDF';
      }
      const verified = await verifyPdfIntegrity(streamed.blob, onProgress);
      if (!scanCopyCache.has(item.id)) {
        scanCopyCache.set(item.id, {
          bookId: item.id,
          mode: 'pdf',
          isNativeOriginalPdf: true,
          totalPages: verified.numPages,
          title: item.title,
          author: item.author,
          language: item.language || 'en',
          sourceLabel: item.sources[0] || 'World Archive',
          pdfBlob: verified.pdfBlob,
          previewUrl: item.previewUrl,
          resolvedFormats: {
            pdf: directPdfUrl,
            epub: handoffItem.formats.epub,
            txt: handoffItem.formats.txt,
            iaIdentifier: item.iaIdentifier,
            coverUrl: item.coverUrl,
          },
        });
      }
      triggerBlobDownload(verified.pdfBlob, `${safeName}.pdf`);
      onProgress?.('PDF Saved', 100);
      return 'PDF';
    } catch (directErr) {
      if (directErr instanceof DOMException && directErr.name === 'AbortError') throw directErr;
      primaryError = directErr;
    }
  }

  try {
    const scanPayload = await loadScanCopyForWorldBook(item, 'World Books', onProgress, signal, {
      allowCatalogStubFallback: !hasDownloadableSource,
    });

    if (scanPayload.pdfBlob && scanPayload.pdfBlob.size >= 64) {
      const verified = await verifyPdfIntegrity(scanPayload.pdfBlob, onProgress);
      triggerBlobDownload(verified.pdfBlob, `${safeName}.pdf`);
      onProgress?.('PDF Saved', 100);
      return 'PDF';
    }

    if (scanPayload.scanImageUrls && scanPayload.scanImageUrls.length > 0) {
      const compiledPdf = await compileScanImageUrlsToPdfBlob(
        item,
        scanPayload.scanImageUrls,
        onProgress,
        signal
      );
      triggerBlobDownload(compiledPdf, `${safeName}.pdf`);
      onProgress?.('PDF Saved', 100);
      return 'PDF';
    }
  } catch (scanErr) {
    if (scanErr instanceof DOMException && scanErr.name === 'AbortError') throw scanErr;
    primaryError = primaryError || scanErr;
  }

  let sectionsToExport: Array<{ heading: string; paragraphs: string[] }> = [];
  let subtitle = `${item.author || 'Bhasha Library'} · ${item.language || 'Book'}`;

  try {
    const parsed = await importWorldBook(item, 'World Books', onProgress);
    subtitle = `${parsed.author} · ${parsed.chapters.length} chapters`;
    sectionsToExport = parsed.chapters.map((ch) => ({
      heading: ch.title,
      paragraphs: ch.paragraphs,
    }));
  } catch (importErr) {
    if (importErr instanceof DOMException && importErr.name === 'AbortError') throw importErr;
    if (hasDownloadableSource) {
      throw importErr instanceof Error
        ? importErr
        : primaryError instanceof Error
        ? primaryError
        : new Error(`Unable to download full PDF for "${item.title}".`);
    }
    const summaryText =
      (item.description || '').trim() ||
      `Edition record for "${item.title}" by ${item.author || 'Unknown Author'}.`;
    sectionsToExport = [
      {
        heading: item.title,
        paragraphs: [
          summaryText,
          item.previewUrl ? `Source reference: ${item.previewUrl}` : '',
        ].filter(Boolean),
      },
    ];
  }

  onProgress?.(`Rendering full PDF (${sectionsToExport.length} sections)…`, 78);
  const { exportSectionsToPdfBlob } = await import('./pdfExporter');
  const pdfBlob = await exportSectionsToPdfBlob(
    item.title,
    subtitle,
    sectionsToExport,
    (pct) => {
      onProgress?.(`Building PDF pages…`, 75 + Math.round(pct * 0.25));
    }
  );
  triggerBlobDownload(pdfBlob, `${safeName}.pdf`);
  onProgress?.('PDF Saved', 100);
  return 'PDF';
}

/**
 * 1-Click Original File Download (.pdf, .epub, or .txt) straight to user's Downloads folder (unlimited file size).
 * Reuses cached offline PDF when available, streams huge files directly through /api/proxy-book attachment mode,
 * and falls back cleanly to compiling all scan pages or EPUB/TXT chapters into a complete PDF.
 */
export async function downloadOriginalWorldBookFile(
  item: WorldBookResult,
  onProgress?: ParseProgressCallback,
  signal?: AbortSignal,
  existingBook?: BookRecord
): Promise<string> {
  onProgress?.(`Preparing original file for ${item.title}…`, 14);
  const safeName = buildSafeFilenameSlug(item.title);

  const cachedScan = scanCopyCache.get(item.id);
  const instantPdfBlob =
    existingBook?.rawPdfBlob && existingBook.rawPdfBlob.size >= 64
      ? existingBook.rawPdfBlob
      : cachedScan?.pdfBlob && cachedScan.pdfBlob.size >= 64
      ? cachedScan.pdfBlob
      : null;

  if (instantPdfBlob) {
    onProgress?.('Saving offline cached PDF…', 85);
    triggerBlobDownload(instantPdfBlob, `${safeName}.pdf`);
    onProgress?.('File Saved', 100);
    return 'PDF';
  }

  const formats = await resolveVerifiedFormats(item, signal, Boolean(item.formats?.pdf || item.formats?.epub || item.formats?.txt));
  const chosen = formats.pdf
    ? { ext: 'pdf', url: formats.pdf, mime: 'application/pdf' }
    : formats.epub
    ? { ext: 'epub', url: formats.epub, mime: 'application/epub+zip' }
    : formats.txt
    ? { ext: 'txt', url: formats.txt, mime: 'text/plain;charset=utf-8' }
    : null;

  if (chosen) {
    try {
      const expectPdf = chosen.ext === 'pdf';
      const response = await fetchWithCorsFallback(chosen.url, signal, expectPdf);
      const streamed = await readResponseToBlobWithProgress(
        response,
        expectPdf ? 'Saving Verified PDF' : `Saving ${chosen.ext.toUpperCase()}`,
        onProgress,
        signal,
        chosen.mime,
        expectPdf,
        () =>
          triggerProxyUrlDownload(chosen.url, `${safeName}.${chosen.ext}`, {
            expectPdf,
          })
      );

      if (streamed.handedOffToBrowserDownload) {
        onProgress?.('Download Started', 100);
        return chosen.ext.toUpperCase();
      }

      if (expectPdf) {
        const verified = await verifyPdfIntegrity(streamed.blob, onProgress);
        triggerBlobDownload(verified.pdfBlob, `${safeName}.pdf`);
        onProgress?.('File Saved', 100);
        return 'PDF';
      }

      if (streamed.blob.size > 0) {
        triggerBlobDownload(streamed.blob, `${safeName}.${chosen.ext}`);
        onProgress?.('File Saved', 100);
        return chosen.ext.toUpperCase();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }

  return downloadFullPdfForWorldBook(item, onProgress, signal, existingBook);
}

/**
 * Fetches ANY direct book URL (.pdf, .epub, .txt, or HTML webpage) from any website in 1 click.
 */
export async function importBookFromDirectUrl(
  rawUrl: string,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Please enter a valid http:// or https:// book URL.');
  }

  onProgress?.('Connecting to website…', 8);
  let targetUrl = url;
  if (!/\.(pdf|epub|txt)(\?|$)/i.test(url)) {
    try {
      const discRes = await fetch(resolveApiUrl(`/api/discover-pdf?url=${encodeURIComponent(url)}`));
      if (discRes.ok && !isHtmlFallbackResponse(discRes)) {
        const disc = (await discRes.json()) as { pdf?: string };
        if (disc.pdf) targetUrl = disc.pdf;
      }
    } catch {
      // Continue with direct url
    }
  }

  const isExpectedPdf = /\.pdf(\?|$)/i.test(targetUrl);
  const response = await fetchWithCorsFallback(targetUrl, undefined, isExpectedPdf);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const buffer = await readResponseWithProgress(response, 'Downloading full book', onProgress);

  const urlPath = new URL(targetUrl).pathname;
  const rawName = decodeURIComponent(urlPath.split('/').pop() || 'Web Book');

  if (contentType.includes('pdf') || isExpectedPdf || isValidPdfBuffer(buffer)) {
    const verified = await verifyPdfIntegrity(buffer, onProgress);
    return parsePdfBookDirectNoOcr(
      verified.buffer,
      rawName.endsWith('.pdf') ? rawName : `${rawName}.pdf`,
      { sourceUrl: targetUrl },
      onProgress
    );
  }
  if (contentType.includes('epub') || /\.epub(\?|$)/i.test(url)) {
    return parseEpubBook(
      buffer,
      rawName.endsWith('.epub') ? rawName : `${rawName}.epub`,
      { sourceUrl: url },
      onProgress
    );
  }

  const decodedText = new TextDecoder('utf-8').decode(buffer);
  let title = sanitizeBookTitle(rawName.replace(/[_-]+/g, ' ')) || 'Web Book';
  let plainText = decodedText;

  if (contentType.includes('html') || /<html[\s>]/i.test(decodedText.slice(0, 500))) {
    onProgress?.('Extracting readable book text from webpage…', 65);
    const doc = new DOMParser().parseFromString(decodedText, 'text/html');
    const docTitle = doc.querySelector('title')?.textContent?.trim();
    if (docTitle) title = sanitizeBookTitle(docTitle) || docTitle;
    doc.querySelectorAll('script, style, nav, header, footer, aside, form').forEach((el) => el.remove());
    const blocks: string[] = [];
    doc.querySelectorAll('h1, h2, h3, p, blockquote, li, pre').forEach((el) => {
      if (el.tagName === 'PRE') {
        const preText = (el.textContent || '').trim();
        if (preText.length > 2) blocks.push(preText);
        return;
      }
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length > 2) {
        blocks.push(el.tagName === 'LI' ? `• ${t}` : t);
      }
    });
    plainText = blocks.join('\n\n') || (doc.body?.textContent || '').trim();
  } else {
    plainText = extractReadableTextFromStructuredPayload(decodedText);
  }

  const chapters = extractChaptersFromPlainText(plainText);
  const lang = detectTextLanguage(plainText);
  onProgress?.('Complete', 100);

  return ensureBookHasOriginalPdf({
    id: createSafeId('book'),
    title,
    author: new URL(url).hostname.replace(/^www\./, ''),
    language: lang,
    category: 'Web Import',
    format: 'web',
    coverSvgDataUrl: generateTypographicCoverSvg(title, new URL(url).hostname, 'Web Book'),
    chapters,
    totalWords: chapters.reduce((s, c) => s + c.wordCount, 0),
    sourceUrl: url,
    createdAt: Date.now(),
  });
}

export type TranslatedSaveFormat = 'pdf' | 'txt' | 'html';

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface SaveTranslatedBookOptions {
  item: WorldBookResult;
  category: string;
  existingBook?: BookRecord;
  targetLang: string;
  outputFormat: TranslatedSaveFormat;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput?: boolean;
  preserveVisualLayout?: boolean;
  onProgress?: ParseProgressCallback;
  signal?: AbortSignal;
}

export interface SaveTranslatedBookResult {
  ext: string;
  parsedBook?: BookRecord;
  translatedChapters?: string[][];
}

/**
 * Translates an entire book rapidly in parallel chapter + batch workers into the
 * chosen target language and downloads it as PDF, TXT, or Bilingual HTML.
 */
export async function downloadTranslatedWorldBookFile(
  opts: SaveTranslatedBookOptions
): Promise<SaveTranslatedBookResult> {
  const {
    item,
    category,
    existingBook,
    targetLang,
    outputFormat,
    translationMode,
    keepTechTerms,
    simpleOutput = false,
    preserveVisualLayout = true,
    onProgress,
    signal,
  } = opts;

  if (targetLang === 'original') {
    const ext = await downloadOriginalWorldBookFile(item, onProgress, signal, existingBook);
    let savedCopy = existingBook;
    if (!savedCopy) {
      const cachedScan = scanCopyCache.get(item.id);
      if (cachedScan?.parsedBook) {
        savedCopy = cachedScan.parsedBook;
      } else if (cachedScan?.pdfBlob && cachedScan.pdfBlob.size >= 64) {
        try {
          const buf = await cachedScan.pdfBlob.arrayBuffer();
          savedCopy = await parsePdfBookDirectNoOcr(
            buf,
            `${item.title}.pdf`,
            {
              title: item.title,
              author: item.author,
              category: category || item.subjects[0] || 'World Books',
              language: item.language || 'en',
              sourceUrl: cachedScan.resolvedFormats?.pdf || item.previewUrl || item.id,
            }
          );
        } catch {
          // Non-fatal offline library copy
        }
      } else {
        try {
          savedCopy = await importWorldBook(item, category);
        } catch {
          // Download already succeeded; non-fatal if secondary library parse failed
        }
      }
    }
    return { ext, parsedBook: savedCopy };
  }

  let parsedBook = existingBook;
  if (!parsedBook) {
    try {
      parsedBook = await importWorldBook(item, category, (stage, pct) => {
        onProgress?.(stage, Math.min(22, Math.round(pct * 0.22)));
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      const scan = await loadScanCopyForWorldBook(item, category, onProgress, signal);
      if (scan.parsedBook) {
        parsedBook = scan.parsedBook;
      } else {
        const fallbackSec = buildFallbackCatalogSections(item);
        parsedBook = {
          id: createSafeId('book'),
          title: item.title,
          author: item.author,
          language: item.language || 'en',
          category: category || 'World Books',
          format: 'pdf',
          rawPdfBlob: scan.pdfBlob,
          coverSvgDataUrl: generateTypographicCoverSvg(item.title, item.author, category),
          chapters: fallbackSec.map((s, idx) => ({
            index: idx,
            title: s.heading,
            paragraphs: s.paragraphs,
            wordCount: s.paragraphs.join(' ').split(/\s+/).filter(Boolean).length,
          })),
          totalWords: fallbackSec[0]?.paragraphs.join(' ').split(/\s+/).filter(Boolean).length || 12,
          sourceUrl: item.previewUrl || item.id,
          createdAt: Date.now(),
        };
      }
    }
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const langMeta = findWorldLanguage(targetLang);
  const langLabel = langMeta?.name || targetLang.toUpperCase();
  const isRtl = Boolean(langMeta?.rtl);
  const sourceLang = parsedBook.language || 'auto';

  const safeName = buildSafeFilenameSlug(parsedBook.title).slice(0, 55) || 'book';

  if (outputFormat === 'pdf' && parsedBook.rawPdfBlob && parsedBook.rawPdfBlob.size >= 64 && preserveVisualLayout) {
    onProgress?.(`Translating PDF with original layout to ${langLabel}…`, 24);
    const collectedPages: string[][] = parsedBook.chapters.map((ch) => [...ch.paragraphs]);
    const { exportLayoutPreservedPdfBlob } = await import('./pdfExporter');
    const pdfBlob = await exportLayoutPreservedPdfBlob(
      parsedBook.rawPdfBlob,
      sourceLang,
      targetLang,
      translationMode,
      keepTechTerms,
      (pct, stage) => {
        onProgress?.(
          stage || `Preserving visual layout (${langLabel})…`,
          24 + Math.round(pct * 0.75)
        );
      },
      signal,
      undefined,
      simpleOutput,
      (pageNum, _srcParas, transParas) => {
        if (transParas.length > 0 && pageNum >= 1) {
          collectedPages[pageNum - 1] = transParas;
        }
      }
    );
    triggerBlobDownload(pdfBlob, `${safeName}-${targetLang}-layout.pdf`);
    onProgress?.('Complete', 100);
    return {
      ext: 'PDF',
      parsedBook,
      translatedChapters: collectedPages.some((p) => p.length > 0) ? collectedPages : undefined,
    };
  }

  const totalChapters = Math.max(1, parsedBook.chapters.length);
  onProgress?.(`Translating title & ${totalChapters} chapters to ${langLabel}…`, 24);

  const translatedTitle = await translateTextCascaded(
    parsedBook.title,
    sourceLang,
    targetLang,
    signal,
    { mode: 'free', keepTechTerms, simple: simpleOutput }
  ).catch(() => parsedBook.title);

  const translatedHeadings: string[] = new Array(parsedBook.chapters.length).fill('');
  const translatedChapters: string[][] = new Array(parsedBook.chapters.length).fill([]);

  let completedChapters = 0;
  let nextChapter = 0;
  const chapterConcurrency = Math.min(3, parsedBook.chapters.length);

  const chapterWorker = async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const idx = nextChapter++;
      if (idx >= parsedBook.chapters.length) break;
      const ch = parsedBook.chapters[idx];

      const [headingOut, parasOut] = await Promise.all([
        translateTextCascaded(ch.title, sourceLang, targetLang, signal, {
          mode: 'free',
          keepTechTerms,
          simple: simpleOutput,
        }).catch(() => ch.title),
        translateParagraphsAligned(
          ch.paragraphs,
          sourceLang,
          targetLang,
          () => {},
          signal,
          { mode: translationMode, keepTechTerms, simple: simpleOutput }
        ),
      ]);

      translatedHeadings[idx] = headingOut;
      translatedChapters[idx] = parasOut;
      completedChapters += 1;
      const pct = 24 + Math.round((completedChapters / totalChapters) * 61);
      onProgress?.(
        `Translated ${completedChapters} / ${totalChapters} chapters to ${langLabel}…`,
        pct
      );
    }
  };

  await Promise.all(Array.from({ length: chapterConcurrency }, () => chapterWorker()));
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  if (outputFormat === 'txt') {
    onProgress?.(`Preparing ${langLabel} text file…`, 92);
    const body = parsedBook.chapters
      .map(
        (_ch, i) =>
          `=== ${translatedHeadings[i] || `Chapter ${i + 1}`} ===\n\n${translatedChapters[i].join('\n\n')}`
      )
      .join('\n\n----------------------------------------\n\n');
    const header = `${translatedTitle}\nOriginal: ${parsedBook.title}\nAuthor: ${parsedBook.author}\nLanguage: ${langLabel}\n\n========================================\n\n`;
    triggerBlobDownload(
      new Blob([header + body], { type: 'text/plain;charset=utf-8' }),
      `${safeName}-${targetLang}.txt`
    );
    onProgress?.('Complete', 100);
    return { ext: 'TXT', parsedBook, translatedChapters };
  }

  if (outputFormat === 'html') {
    onProgress?.(`Preparing bilingual ${langLabel} reader HTML…`, 92);
    const sectionsHtml = parsedBook.chapters
      .map((ch, i) => {
        const rows = ch.paragraphs
          .map(
            (orig, pIdx) => `
          <div class="pair">
            <p class="orig">${escapeHtmlText(orig)}</p>
            <p class="trans" dir="${isRtl ? 'rtl' : 'ltr'}">${escapeHtmlText(
              translatedChapters[i][pIdx] || ''
            )}</p>
          </div>`
          )
          .join('\n');
        return `<section><h2>${escapeHtmlText(
          translatedHeadings[i] || ch.title
        )} <span>(${escapeHtmlText(ch.title)})</span></h2>${rows}</section>`;
      })
      .join('\n');

    const htmlDoc = `<!doctype html>
<html lang="${escapeHtmlText(targetLang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtmlText(translatedTitle)} — BhashaBook</title>
<style>
  body { font-family: Georgia, serif; background:#FBF9F5; color:#1C1917; max-width:980px; margin:0 auto; padding:32px 20px; line-height:1.7; }
  header { border-bottom:1px solid #D6CEBE; padding-bottom:18px; margin-bottom:28px; }
  h1 { margin:0 0 6px; font-size:28px; }
  .meta { color:#57534E; font-family:system-ui,sans-serif; font-size:13px; }
  h2 { color:#9A3412; font-size:20px; margin:34px 0 14px; border-bottom:1px solid #EBE6DF; padding-bottom:6px; }
  h2 span { font-size:14px; color:#78716C; font-weight:normal; }
  .pair { display:grid; grid-template-columns:1fr 1fr; gap:18px; padding:10px 0; border-bottom:1px solid #F3EFE6; }
  .orig { margin:0; color:#44403C; font-size:15px; white-space:pre-wrap; }
  .trans { margin:0; color:#1C1917; font-size:16px; white-space:pre-wrap; }
  @media (max-width:720px) { .pair { grid-template-columns:1fr; gap:8px; } }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtmlText(translatedTitle)}</h1>
    <div class="meta">${escapeHtmlText(parsedBook.title)} · ${escapeHtmlText(
      parsedBook.author
    )} · Translated to ${escapeHtmlText(langLabel)} via BhashaBook</div>
  </header>
  ${sectionsHtml}
</body>
</html>`;

    triggerBlobDownload(
      new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }),
      `${safeName}-${targetLang}-bilingual.html`
    );
    onProgress?.('Complete', 100);
    return { ext: 'HTML', parsedBook, translatedChapters };
  }

  onProgress?.(`Building ${langLabel} PDF (${totalChapters} chapters)…`, 88);
  const { ensureUnicodePdfFontsReady, exportSectionsToPdfBlob } = await import('./pdfExporter');
  await ensureUnicodePdfFontsReady(
    `${translatedTitle} ${translatedChapters[0]?.slice(0, 3).join(' ') || ''}`,
    targetLang
  );
  const pdfBlob = await exportSectionsToPdfBlob(
    translatedTitle,
    `${parsedBook.author} · ${langLabel} Edition`,
    parsedBook.chapters.map((_ch, i) => ({
      heading: translatedHeadings[i] || `Chapter ${i + 1}`,
      paragraphs: translatedChapters[i],
      rtl: isRtl,
    })),
    (pct) => {
      onProgress?.(`Rendering ${langLabel} PDF pages…`, 86 + Math.round(pct * 0.14));
    }
  );
  triggerBlobDownload(pdfBlob, `${safeName}-${targetLang}.pdf`);
  onProgress?.('Complete', 100);
  return { ext: 'PDF', parsedBook, translatedChapters };
}

