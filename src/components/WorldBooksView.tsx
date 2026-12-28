import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Camera,
  ChevronRight,
  Clock,
  CornerDownLeft,
  Download,
  Eye,
  Globe,
  Headphones,
  Languages,
  Layers,
  Loader2,
  RotateCcw,
  ScanText,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { findWorldLanguage, normalizeWorldLanguageCode, WORLD_LANGUAGES } from '../data/languages';
import { extractWorldResultMetadata } from '../services/documentMetadata';
import {
  clearSearchHistory,
  getSearchHistory,
  getSearchHistorySuggestions,
  removeSearchHistoryEntry,
  saveSearchHistoryQuery,
} from '../services/searchHistory';
import {
  classifyBookFormats,
  classifyTitleMatch,
  detectDirectBookUrl,
  extractEditionLabel,
  extractNormalizedEditionKey,
  extractNormalizedVolumeKey,
  extractParentBookTitle,
  extractVolumeSortOrder,
  filterBooksStrictlyByGenre,
  filterWorldBooksAdvanced,
  formatVolumeBadgeLabel,
  identifyPrimaryGenre,
  matchesBookFilterQuery,
  normalizeAuthorNameForMatch,
  normalizeSearchText,
  resolveBookAccessInfo,
  resolveGenreTabCategory,
  resolveLanguageCodeFromQuery,
  resolveMatchingCategories,
  scoreWorldBookRelevance,
  type AccessFilterMode,
  type AvailabilityFilterMode,
  type BookSearchScope,
  type GranularFormatFilter,
  type PageCountRangeFilter,
  type VolumeModeFilter,
  type WorldBooksAdvancedFilters,
  type YearPresetFilter,
} from '../services/searchRelevance';
import type { ExternalLibraryId } from '../services/libraryAdapters/types';
import {
  aggregateBooksByParentTitle,
  deduplicateAndRank,
  fetchBookTitleSuggestions,
  fetchGlobalWebBookScans,
  fetchQuickViewPreview,
  filterVerifiedWorkingResults,
  getCachedScanCopy,
  getSyncCachedWorldBookSearch,
  prepareNormalizedBookHandoff,
  prewarmCardQuickAction,
  prewarmWorldBookFormats,
  resolveSuggestionBook,
  retryFailedWorldBookSources,
  searchBooksByCoverImage,
  searchWorldBooks,
  type BookTitleSuggestion,
  type CoverSearchExtraction,
  type FederatedSearchResponse,
} from '../services/worldBooks';
import {
  WORLD_BOOK_CATEGORIES,
  type AggregatedBookGroup,
  type QueryCorrectionInfo,
  type WorldBookResult,
} from '../types';
import { AdSlot, FeaturedStudyPicksStrip } from './AdSlot';
import { BookCoverImage } from './BookCoverImage';
import { CatalogPagination } from './CatalogPagination';
import { ErrorBoundary } from './ErrorBoundary';
import { UnifiedGenreFilter } from './UnifiedGenreFilter';
import { SEARCH_DEBOUNCE_MS } from '../utils/debounce';
import { loadWorldFeedSnapshot, saveWorldFeedSnapshot } from '../services/sessionStateStore';
import { useAsyncActionLock } from '../utils/actionLock';

type FormatFilter = 'all' | 'pdf' | 'epub_txt';
type SortOption = 'relevance' | 'downloads' | 'rating' | 'pages' | 'year' | 'title';
export type WorldBookActionMode = 'read' | 'translate' | 'listen';

interface WorldBooksViewProps {
  onImportWorldBook: (
    item: WorldBookResult,
    category: string,
    mode: WorldBookActionMode
  ) => Promise<void>;
  onOpenScanCopy: (item: WorldBookResult, category: string) => void;
  onDownloadWorldBookFile: (item: WorldBookResult) => Promise<void>;
  onOpenSaveFileMenu: (item: WorldBookResult, category: string) => void;
  onBookmarkWorldBook: (item: WorldBookResult, category: string) => Promise<void>;
  onImportFromUrl: (url: string) => Promise<void>;
  onImportLocalFiles: (files: FileList) => Promise<void>;
  savedBookUrls: Set<string>;
  targetLangLabel: string;
  importingBookId: string | null;
  importingActionMode: WorldBookActionMode | null;
  downloadingFileId: string | null;
  downloadingOriginalId: string | null;
  scanLoadingBookId?: string | null;
  importProgress: { stage: string; percent: number } | null;
  isActive?: boolean;
  isProUser?: boolean;
  onOpenProModal?: () => void;
  onOpenStoreWithBook?: (query: string) => void;
  initialQuery?: string;
  onConsumeInitialQuery?: () => void;
}

const POPULAR_SEARCHES = [
  'World History',
  'Travel Guides',
  'Medical Textbooks',
  'Python Programming',
  'World Atlas',
  'Exam Preparation',
  'Sherlock Holmes',
];

function formatDownloads(count: number): string {
  if (!count || count <= 0) return 'Open';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M DL`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k DL`;
  return `${count} DL`;
}

function resolveLanguageDisplay(code: string): string {
  if (!code) return 'English';
  const norm = normalizeWorldLanguageCode(code);
  const found = findWorldLanguage(norm);
  if (found) return found.name;
  return code;
}

function getSourceAndFormatLabel(book: WorldBookResult): string {
  const src = book.sources[0] === 'Gutendex' ? 'Project Gutenberg' : book.sources[0] || 'Open Archive';
  const hasPdf = Boolean(book.formats.pdf);
  const hasEpubOrTxt = Boolean(book.formats.epub || book.formats.txt);
  const fmt =
    hasPdf && hasEpubOrTxt
      ? 'PDF · EPUB / Text'
      : hasPdf
      ? 'PDF'
      : hasEpubOrTxt
      ? 'EPUB / Text'
      : 'Open Record';
  return `${src} · ${fmt}`;
}

function renderHighlightedMatch(text: string, query: string): React.ReactNode {
  const cleanQ = query.trim();
  if (!cleanQ) return text;
  const escapedWords = cleanQ
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2)
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escapedWords.length === 0) return text;

  const regex = new RegExp(`(${escapedWords.join('|')})`, 'igu');
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="bg-[#FEF3C7] dark:bg-[#B45309]/40 text-[#1C1917] dark:text-[#F5F2EB] rounded-[2px] px-0.5 font-semibold"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const WorldBooksView: React.FC<WorldBooksViewProps> = ({
  onImportWorldBook,
  onOpenScanCopy,
  onDownloadWorldBookFile,
  onOpenSaveFileMenu,
  onBookmarkWorldBook,
  onImportFromUrl,
  onImportLocalFiles,
  savedBookUrls,
  targetLangLabel,
  importingBookId,
  importingActionMode,
  downloadingFileId,
  downloadingOriginalId,
  scanLoadingBookId,
  importProgress,
  isActive = true,
  isProUser = false,
  onOpenProModal,
  onOpenStoreWithBook,
  initialQuery,
  onConsumeInitialQuery,
}) => {
  const [query, setQuery] = useState(initialQuery || '');
  const [settledQuery, setSettledQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('All Books');
  const [resolvedPrimaryGenre, setResolvedPrimaryGenre] = useState('All Books');
  const [activeGenreGroup, setActiveGenreGroup] = useState('all');
  const [showAll40, setShowAll40] = useState(false);

  const [languageFilter, setLanguageFilter] = useState('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [downloadableOnly, setDownloadableOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const [searchScope, setSearchScope] = useState<BookSearchScope>('all');
  const [advancedFilters, setAdvancedFilters] = useState<WorldBooksAdvancedFilters>({});
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [queryCorrection, setQueryCorrection] = useState<QueryCorrectionInfo | null>(null);
  const exactQueryRef = useRef(false);

  const detectedDirectUrl = useMemo(() => detectDirectBookUrl(query), [query]);
  const matchedGenresFromQuery = useMemo(
    () => (detectedDirectUrl ? [] : resolveMatchingCategories(query, WORLD_BOOK_CATEGORIES)),
    [query, detectedDirectUrl]
  );

  const initialCachedFeed = useMemo(() => loadWorldFeedSnapshot(), []);
  const [results, setResults] = useState<WorldBookResult[]>(() =>
    initialCachedFeed?.results
      ? filterVerifiedWorkingResults(initialCachedFeed.results, 'All Books')
      : []
  );
  const resultsRef = useRef<WorldBookResult[]>(results);
  resultsRef.current = results;
  const resultsCountRef = useRef(results.length);
  resultsCountRef.current = results.length;
  const [recommendedResults, setRecommendedResults] = useState<WorldBookResult[]>([]);
  const [recommendedLoading, setRecommendedLoading] = useState(false);
  const [sourceCounts, setSourceCounts] = useState<FederatedSearchResponse['sourceCounts']>(() => ({
    archive: initialCachedFeed?.sourceCounts?.archive || 0,
    openLibrary: initialCachedFeed?.sourceCounts?.openLibrary || 0,
    gutenberg: initialCachedFeed?.sourceCounts?.gutenberg || 0,
    loc: initialCachedFeed?.sourceCounts?.loc || 0,
    arxiv: initialCachedFeed?.sourceCounts?.arxiv || 0,
    oapen: initialCachedFeed?.sourceCounts?.oapen || 0,
    standardEbooks: initialCachedFeed?.sourceCounts?.standardEbooks || 0,
    googleBooks: initialCachedFeed?.sourceCounts?.googleBooks || 0,
    wikisource: initialCachedFeed?.sourceCounts?.wikisource || 0,
    openStax: initialCachedFeed?.sourceCounts?.openStax || 0,
    libreTexts: initialCachedFeed?.sourceCounts?.libreTexts || 0,
    ncert: initialCachedFeed?.sourceCounts?.ncert || 0,
    ncbi: initialCachedFeed?.sourceCounts?.ncbi || 0,
    core: initialCachedFeed?.sourceCounts?.core || 0,
    storyWeaver: initialCachedFeed?.sourceCounts?.storyWeaver || 0,
    wikimediaCommons: initialCachedFeed?.sourceCounts?.wikimediaCommons || 0,
    globalWeb: initialCachedFeed?.sourceCounts?.globalWeb || 0,
  }));
  const [loading, setLoading] = useState(false);
  const [globalWebLoading, setGlobalWebLoading] = useState(false);
  const [globalWebNotice, setGlobalWebNotice] = useState<string | null>(null);
  const [isBackgroundRefreshing, setIsBackgroundRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [upstreamPage, setUpstreamPage] = useState(() => initialCachedFeed?.page || 1);
  const [hasMoreUpstream, setHasMoreUpstream] = useState(() => Boolean(initialCachedFeed?.hasMore));
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [failedSourceIds, setFailedSourceIds] = useState<ExternalLibraryId[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [streamedExtraCount, setStreamedExtraCount] = useState(0);
  const consecutiveEmptyBatchesRef = useRef(0);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [enrichedPageCounts, setEnrichedPageCounts] = useState<Record<string, number>>({});
  const [selectedVolumeByGroup, setSelectedVolumeByGroup] = useState<Record<string, string>>({});
  const probedIdsRef = useRef<Set<string>>(new Set());

  // LocalStorage-backed search history + real-time auto-suggestion state
  const [searchHistory, setSearchHistory] = useState<string[]>(() => getSearchHistory());
  const [suggestions, setSuggestions] = useState<BookTitleSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const filteredHistorySuggestions = useMemo(() => {
    if (detectedDirectUrl) return [];
    // Dependency on searchHistory ensures immediate refresh on add/remove/clear
    void searchHistory;
    return getSearchHistorySuggestions(query);
  }, [query, detectedDirectUrl, searchHistory]);

  const abortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const retryAbortRef = useRef<AbortController | null>(null);
  const coverAbortRef = useRef<AbortController | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextSuggestRef = useRef(false);
  const skipNextDebouncedSearchRef = useRef(false);
  const skipNextCategoryEffectRef = useRef(false);
  const searchDebounceTimerRef = useRef<number | null>(null);
  const catalogTopRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const didMountRef = useRef(false);
  const { runLocked, isPending, isAnyPending } = useAsyncActionLock();

  // Book front-cover visual upload search state
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [coverSearching, setCoverSearching] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [coverExtracted, setCoverExtracted] = useState<CoverSearchExtraction | null>(null);
  const [coverManualTitle, setCoverManualTitle] = useState('');

  const isAnyTransferActive = Boolean(
    importingBookId || downloadingFileId || downloadingOriginalId || isAnyPending
  );

  // Abort all in-flight search, autocomplete, retry, cover-vision, and pagination requests on tab switch or unmount
  useEffect(() => {
    if (isActive) return;
    abortRef.current?.abort();
    suggestAbortRef.current?.abort();
    loadMoreAbortRef.current?.abort();
    retryAbortRef.current?.abort();
    coverAbortRef.current?.abort();
    if (searchDebounceTimerRef.current !== null) {
      window.clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }
  }, [isActive]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      suggestAbortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
      retryAbortRef.current?.abort();
      coverAbortRef.current?.abort();
      if (searchDebounceTimerRef.current !== null) {
        window.clearTimeout(searchDebounceTimerRef.current);
        searchDebounceTimerRef.current = null;
      }
    };
  }, []);

  // Close suggestions dropdown on outside click
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const runSearch = async (
    searchText: string,
    category: string,
    lang = languageFilter,
    scope: BookSearchScope = searchScope,
    exactQueryOverride?: boolean
  ) => {
    if (searchDebounceTimerRef.current !== null) {
      window.clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }
    const rawTrimmed = searchText.trim();
    if (detectDirectBookUrl(rawTrimmed)) {
      return;
    }
    if (
      pinnedSuggestionBookRef.current &&
      normalizeSearchText(pinnedSuggestionBookRef.current.title) !== normalizeSearchText(rawTrimmed)
    ) {
      pinnedSuggestionBookRef.current = null;
    }
    const useExactQuery = exactQueryOverride ?? exactQueryRef.current;

    abortRef.current?.abort();
    loadMoreAbortRef.current?.abort();
    retryAbortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const canRefreshInBackground =
      !rawTrimmed &&
      category === 'All Books' &&
      lang === 'all' &&
      resultsCountRef.current > 0;

    setLoading(!canRefreshInBackground);
    setIsBackgroundRefreshing(canRefreshInBackground);
    setLoadingMore(false);
    setGlobalWebNotice(null);
    setQueryCorrection(null);
    setError(null);
    setLoadMoreError(null);
    setUpstreamPage(1);
    setCurrentPage(1);
    setStreamedExtraCount(0);
    consecutiveEmptyBatchesRef.current = 0;

    const applyRecommendedResults = (
      primaryItems: WorldBookResult[],
      recommendedData: FederatedSearchResponse | null
    ) => {
      if (controller.signal.aborted) return;
      if (recommendedData && recommendedData.results.length > 0) {
        const primaryIds = new Set(primaryItems.map((b) => b.id));
        const primaryTitleAuthors = new Set(
          primaryItems.map(
            (b) => `${normalizeSearchText(b.title)}::${normalizeSearchText(b.author)}`
          )
        );
        const dedupedRecs = recommendedData.results.filter((item) => {
          const taKey = `${normalizeSearchText(item.title)}::${normalizeSearchText(item.author)}`;
          return !primaryIds.has(item.id) && !primaryTitleAuthors.has(taKey);
        });
        setRecommendedResults(dedupedRecs);
      } else {
        setRecommendedResults([]);
      }
      setRecommendedLoading(false);
    };

    try {
      let effectiveQuery = rawTrimmed;
      let effectiveLang = lang;
      if (scope === 'language' && rawTrimmed) {
        const mappedLang = resolveLanguageCodeFromQuery(rawTrimmed);
        if (mappedLang) {
          effectiveQuery = '';
          effectiveLang = mappedLang;
        }
      }

      // Preserve "All Books" (All Categories) when active so Matching Book Titles always stay visible
      const isAllBooksMode = category === 'All Books';
      const primaryGenre = isAllBooksMode
        ? 'All Books'
        : identifyPrimaryGenre(effectiveQuery, category, WORLD_BOOK_CATEGORIES);
      setResolvedPrimaryGenre(primaryGenre);

      if (!isAllBooksMode && primaryGenre !== category) {
        skipNextCategoryEffectRef.current = true;
        setActiveCategory(primaryGenre);
      }

      const needsSecondaryDiscovery = primaryGenre !== 'All Books';
      setRecommendedLoading(needsSecondaryDiscovery);
      if (!needsSecondaryDiscovery) {
        setRecommendedResults([]);
      }

      const syncCached = getSyncCachedWorldBookSearch(
        effectiveQuery,
        primaryGenre,
        1,
        effectiveLang,
        {
          disableAutoGenre: isAllBooksMode,
          strictGenre: primaryGenre !== 'All Books',
          exactQuery: useExactQuery,
        }
      );
      if (syncCached) {
        const strictCached =
          primaryGenre !== 'All Books'
            ? filterBooksStrictlyByGenre(syncCached.results, primaryGenre)
            : syncCached.results;
        if (strictCached.length > 0) {
          const withPinned = mergeWithLockedBooks(
            strictCached,
            effectiveQuery,
            primaryGenre,
            effectiveLang
          );
          setResults(withPinned);
          setSettledQuery(rawTrimmed);
          setQueryCorrection(syncCached.queryCorrection || null);
          setSourceCounts(syncCached.sourceCounts);
          setFailedSources(syncCached.failedSources || []);
          setFailedSourceIds(syncCached.failedSourceIds || []);
          setHasMoreUpstream(Boolean(syncCached.hasMore));
          setUpstreamPage(syncCached.page || 1);
          setLoading(false);
          setIsBackgroundRefreshing(false);
          if (needsSecondaryDiscovery) {
            void searchWorldBooks(
              '',
              'All Books',
              controller.signal,
              1,
              effectiveLang,
              { disableAutoGenre: true, strictGenre: false }
            )
              .then((recData) => applyRecommendedResults(withPinned, recData))
              .catch(() => {
                if (!controller.signal.aborted) {
                  setRecommendedResults([]);
                  setRecommendedLoading(false);
                }
              });
          }
          return;
        }
      }

      let latestPrimaryForRecs: WorldBookResult[] = [];
      let pendingRecommendedData: FederatedSearchResponse | null | undefined = undefined;

      if (needsSecondaryDiscovery) {
        void searchWorldBooks(
          '',
          'All Books',
          controller.signal,
          1,
          effectiveLang,
          { disableAutoGenre: true, strictGenre: false }
        )
          .then((recData) => {
            pendingRecommendedData = recData;
            if (latestPrimaryForRecs.length > 0) {
              applyRecommendedResults(latestPrimaryForRecs, recData);
            }
          })
          .catch(() => {
            pendingRecommendedData = null;
            if (!controller.signal.aborted) {
              setRecommendedResults([]);
              setRecommendedLoading(false);
            }
          });
      }

      const response = await searchWorldBooks(
        effectiveQuery,
        primaryGenre,
        controller.signal,
        1,
        effectiveLang,
        {
          disableAutoGenre: isAllBooksMode,
          strictGenre: primaryGenre !== 'All Books',
          exactQuery: useExactQuery,
          onPartialResults: (partial) => {
            if (controller.signal.aborted) return;
            const strictPartial =
              primaryGenre !== 'All Books'
                ? filterBooksStrictlyByGenre(partial.results, primaryGenre)
                : partial.results;
            const withPinnedPartial = mergeWithLockedBooks(
              strictPartial,
              effectiveQuery,
              primaryGenre,
              effectiveLang
            );
            if (withPinnedPartial.length === 0) return;
            latestPrimaryForRecs = withPinnedPartial;
            setResults(withPinnedPartial);
            setSettledQuery(rawTrimmed);
            if (partial.queryCorrection) {
              setQueryCorrection(partial.queryCorrection);
            }
            setSourceCounts(partial.sourceCounts);
            setHasMoreUpstream(Boolean(partial.hasMore));
            setLoading(false);
            setIsBackgroundRefreshing(true);
          },
        }
      );

      if (controller.signal.aborted) return;

      // Strictly filter primary results only when user selected a specific genre
      const strictPrimaryResults =
        primaryGenre !== 'All Books'
          ? filterBooksStrictlyByGenre(response.results, primaryGenre)
          : response.results;
      const mergedFinalResults = mergeWithLockedBooks(
        strictPrimaryResults,
        effectiveQuery,
        primaryGenre,
        effectiveLang
      );
      latestPrimaryForRecs = mergedFinalResults;

      setResults(mergedFinalResults);
      setSettledQuery(rawTrimmed);
      setQueryCorrection(response.queryCorrection || null);
      setSourceCounts(response.sourceCounts);
      setFailedSources(response.failedSources || []);
      setFailedSourceIds(response.failedSourceIds || []);
      setHasMoreUpstream(Boolean(response.hasMore));
      setUpstreamPage(response.page || 1);

      if (!rawTrimmed && primaryGenre === 'All Books' && effectiveLang === 'all' && mergedFinalResults.length > 0) {
        saveWorldFeedSnapshot({
          results: mergedFinalResults,
          sourceCounts: response.sourceCounts as unknown as Record<string, number>,
          hasMore: Boolean(response.hasMore),
          page: response.page || 1,
        });
      }

      if (needsSecondaryDiscovery && pendingRecommendedData !== undefined) {
        applyRecommendedResults(mergedFinalResults, pendingRecommendedData);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setFailedSources([]);
      setFailedSourceIds([]);
      setHasMoreUpstream(false);
      setRecommendedResults([]);
      setRecommendedLoading(false);
      setError(err instanceof Error ? err.message : 'Unable to query global archives.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setIsBackgroundRefreshing(false);
      }
    }
  };

  const handleRetryFailedSources = async () => {
    if (loading || retryingFailed || failedSources.length === 0) return;
    await runLocked('retry-failed', async () => {
      retryAbortRef.current?.abort();
      const controller = new AbortController();
      retryAbortRef.current = controller;
      setRetryingFailed(true);
      try {
        const merged = await retryFailedWorldBookSources({
          query,
          category: activeCategory,
          page: upstreamPage,
          lang: languageFilter,
          existingResults: results,
          existingCounts: sourceCounts,
          failedSources,
          failedSourceIds,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setResults(
          mergeWithLockedBooks(merged.results, query, activeCategory, languageFilter)
        );
        setSourceCounts(merged.sourceCounts);
        setFailedSources(merged.failedSources);
        setFailedSourceIds(merged.failedSourceIds);
      } catch {
        // Preserve existing live results if retry fails or aborts
      } finally {
        if (!controller.signal.aborted) {
          setRetryingFailed(false);
        }
      }
    });
  };

  // Silently recover any remaining timed-out sources in the background without alarming the user
  const autoRetriedQueryRef = useRef<string>('');
  useEffect(() => {
    if (loading || retryingFailed || failedSourceIds.length === 0) return;
    const signature = `${query.trim().toLowerCase()}::${activeCategory}::${languageFilter}::p${upstreamPage}`;
    if (autoRetriedQueryRef.current === signature) return;
    autoRetriedQueryRef.current = signature;
    const timer = window.setTimeout(() => {
      void handleRetryFailedSources();
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, failedSourceIds, query, activeCategory, languageFilter, upstreamPage]);

  const handleLoadMoreBooks = async () => {
    if (loading || loadingMore || !hasMoreUpstream) return;
    await runLocked('load-more', async () => {
      const nextPage = upstreamPage + 1;
      loadMoreAbortRef.current?.abort();
      const controller = new AbortController();
      loadMoreAbortRef.current = controller;
      setLoadingMore(true);
      setLoadMoreError(null);
      try {
        const response = await searchWorldBooks(
          query,
          activeCategory,
          controller.signal,
          nextPage,
          languageFilter,
          {
            disableAutoGenre: activeCategory === 'All Books',
            strictGenre: activeCategory !== 'All Books',
            exactQuery: exactQueryRef.current,
          }
        );
        if (controller.signal.aborted) return;

        const currentItems = resultsRef.current;
        const getUiBookDedupKey = (b: WorldBookResult) => {
          const volKey = extractNormalizedVolumeKey(b.title, b.volumeInfo, b.iaIdentifier);
          const edKey = extractNormalizedEditionKey(b.title, b.edition);
          const langKey = normalizeWorldLanguageCode(b.language || 'en') || 'en';
          const authKey = normalizeAuthorNameForMatch(b.author || '').dedupKey;
          return `${normalizeSearchText(b.title)}::${authKey}::${langKey}${
            volKey ? `::${volKey}` : ''
          }${edKey ? `::${edKey}` : ''}`;
        };
        const seenIds = new Set(currentItems.map((b) => b.id));
        const seenTitleAuthor = new Set(currentItems.map(getUiBookDedupKey));
        const uniqueAdditions = response.results.filter((item) => {
          const taKey = getUiBookDedupKey(item);
          if (seenIds.has(item.id) || seenTitleAuthor.has(taKey)) return false;
          seenIds.add(item.id);
          seenTitleAuthor.add(taKey);
          return true;
        });
        const addedCount = uniqueAdditions.length;

        if (addedCount > 0) {
          consecutiveEmptyBatchesRef.current = 0;
          setResults((prev) => [...prev, ...uniqueAdditions]);
          if (safePage >= totalPages) {
            setStreamedExtraCount((prev) => prev + addedCount);
          }
        } else {
          consecutiveEmptyBatchesRef.current += 1;
        }

        setSourceCounts((prev) => ({
          archive: prev.archive + (response.sourceCounts.archive || 0),
          openLibrary: prev.openLibrary + (response.sourceCounts.openLibrary || 0),
          gutenberg: prev.gutenberg + (response.sourceCounts.gutenberg || 0),
          loc: (prev.loc || 0) + (response.sourceCounts.loc || 0),
          arxiv: prev.arxiv + (response.sourceCounts.arxiv || 0),
          oapen: prev.oapen + (response.sourceCounts.oapen || 0),
          standardEbooks: prev.standardEbooks + (response.sourceCounts.standardEbooks || 0),
          googleBooks: prev.googleBooks + (response.sourceCounts.googleBooks || 0),
          wikisource: prev.wikisource + (response.sourceCounts.wikisource || 0),
          openStax: (prev.openStax || 0) + (response.sourceCounts.openStax || 0),
          libreTexts: (prev.libreTexts || 0) + (response.sourceCounts.libreTexts || 0),
          ncert: (prev.ncert || 0) + (response.sourceCounts.ncert || 0),
          ncbi: (prev.ncbi || 0) + (response.sourceCounts.ncbi || 0),
          core: (prev.core || 0) + (response.sourceCounts.core || 0),
          storyWeaver: (prev.storyWeaver || 0) + (response.sourceCounts.storyWeaver || 0),
          wikimediaCommons: (prev.wikimediaCommons || 0) + (response.sourceCounts.wikimediaCommons || 0),
          globalWeb: (prev.globalWeb || 0) + (response.sourceCounts.globalWeb || 0),
        }));
        setUpstreamPage(nextPage);
        setHasMoreUpstream(
          Boolean(response.hasMore) && consecutiveEmptyBatchesRef.current < 2
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadMoreError(
          err instanceof Error ? err.message : 'Unable to fetch the next batch of books.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingMore(false);
        }
      }
    });
  };

  useEffect(() => {
    const cleanInit = (initialQuery || '').trim();
    if (!cleanInit) return;
    setQuery(cleanInit);
    setActiveCategory('All Books');
    onConsumeInitialQuery?.();
    if (isActive) {
      runSearch(cleanInit, 'All Books', languageFilter, searchScope);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery, isActive]);

  // Initial, category, and language change search
  useEffect(() => {
    if (!isActive) return;
    if (skipNextCategoryEffectRef.current) {
      skipNextCategoryEffectRef.current = false;
      return;
    }
    runSearch(query, activeCategory, languageFilter, searchScope);
    return () => {
      abortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
      retryAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, languageFilter, isActive]);

  // Fast real-time title auto-suggestions while typing (300ms debounce, disabled when URL is pasted)
  useEffect(() => {
    if (!isActive) {
      suggestAbortRef.current?.abort();
      return;
    }
    if (skipNextSuggestRef.current) {
      skipNextSuggestRef.current = false;
      return;
    }
    suggestAbortRef.current?.abort();
    const trimmed = query.trim();
    if (trimmed.length < 2 || detectDirectBookUrl(trimmed)) {
      setSuggestions([]);
      setSuggestLoading(false);
      setActiveSuggestionIdx(-1);
      if (detectDirectBookUrl(trimmed)) {
        setSuggestionsOpen(false);
      }
      return;
    }

    const controller = new AbortController();
    suggestAbortRef.current = controller;
    setSuggestLoading(true);

    const timer = window.setTimeout(async () => {
      try {
        const items = await fetchBookTitleSuggestions(
          trimmed,
          activeCategory,
          controller.signal,
          languageFilter
        );
        if (controller.signal.aborted) return;
        setSuggestions(items);
        setActiveSuggestionIdx(-1);
        if (document.activeElement === searchInputRef.current) {
          setSuggestionsOpen(true);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSuggestions([]);
      } finally {
        if (!controller.signal.aborted) {
          setSuggestLoading(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, activeCategory, languageFilter, isActive]);

  // Smart 300ms debounced live search as user types or pastes; immediately cancels any outdated fetch
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (!isActive) return;
    if (skipNextDebouncedSearchRef.current) {
      skipNextDebouncedSearchRef.current = false;
      return;
    }
    const trimmed = query.trim();
    if (searchDebounceTimerRef.current !== null) {
      window.clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }

    // Cancel any outdated in-flight search, retry, or pagination request immediately when query/scope changes
    abortRef.current?.abort();
    loadMoreAbortRef.current?.abort();
    retryAbortRef.current?.abort();

    if (trimmed.length === 1 || detectDirectBookUrl(trimmed)) return;

    searchDebounceTimerRef.current = window.setTimeout(() => {
      searchDebounceTimerRef.current = null;
      setSortBy('relevance');
      runSearch(trimmed, activeCategory, languageFilter, searchScope);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      if (searchDebounceTimerRef.current !== null) {
        window.clearTimeout(searchDebounceTimerRef.current);
        searchDebounceTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, searchScope, isActive]);

  const pinnedSuggestionBookRef = useRef<WorldBookResult | null>(null);
  const lockedBooksByBucketRef = useRef<Map<string, WorldBookResult[]>>(new Map());
  const settledResolveKeysRef = useRef<Set<string>>(new Set());
  const inFlightResolveKeysRef = useRef<Set<string>>(new Set());
  const autoGlobalWebRanBucketRef = useRef<Set<string>>(new Set());

  const getSyncBucketKey = (q: string, lang: string) =>
    `${normalizeSearchText(q)}::${(lang || 'all').trim().toLowerCase() || 'all'}`;

  const addLockedBooksToBucket = (q: string, lang: string, incoming: WorldBookResult[]) => {
    const key = getSyncBucketKey(q, lang);
    if (!key || incoming.length === 0) return;
    const existing = lockedBooksByBucketRef.current.get(key) || [];
    const seen = new Set(existing.map((b) => b.id));
    const next = [...existing];
    for (const book of incoming) {
      if (book?.id && !seen.has(book.id)) {
        seen.add(book.id);
        next.push(book);
      }
    }
    lockedBooksByBucketRef.current.set(key, next);
  };

  const mergeWithLockedBooks = (
    baseItems: WorldBookResult[],
    q: string,
    category: string,
    lang: string
  ): WorldBookResult[] => {
    const key = getSyncBucketKey(q, lang);
    const locked = q.trim().length >= 2 ? lockedBooksByBucketRef.current.get(key) || [] : [];
    const extras = [
      ...(pinnedSuggestionBookRef.current ? [pinnedSuggestionBookRef.current] : []),
      ...locked,
    ];
    if (extras.length === 0) return baseItems;
    const merged = deduplicateAndRank([...extras, ...baseItems], q, category, lang);
    return category !== 'All Books' ? filterBooksStrictlyByGenre(merged, category) : merged;
  };

  // Lock ALL Matching Book Titles into All Categories without aborting on loading toggles or dropping >3 entries
  useEffect(() => {
    const trimmed = query.trim();
    if (!isActive || trimmed.length < 2 || suggestions.length === 0) return;

    const bucketKey = getSyncBucketKey(trimmed, languageFilter);
    const currentItems = resultsRef.current;

    const isPresentInResults = (cand: BookTitleSuggestion) => {
      const candNorm = normalizeSearchText(cand.title.split(/[:(\[]/)[0]);
      const candVol = extractNormalizedVolumeKey(cand.title, undefined, cand.iaIdentifier);
      if (!candNorm) return true;
      const candSurname = normalizeSearchText(cand.author || '').split(/\s+/).filter((w) => w.length > 2).slice(-1)[0] || '';
      return currentItems.some((book) => {
        if (book.id === cand.id) return true;
        const bookVol = extractNormalizedVolumeKey(book.title, book.volumeInfo, book.iaIdentifier);
        if (candVol && bookVol && candVol !== bookVol) return false;
        const bookNorm = normalizeSearchText(book.title.split(/[:(\[]/)[0]);
        if (bookNorm !== candNorm) return false;
        if (!candSurname || /^(author|unknown|archive)$/.test(candSurname)) return true;
        const bookAuth = normalizeSearchText(book.author || '');
        return bookAuth.includes(candSurname) || bookAuth.includes('archive') || bookAuth.includes('unknown');
      });
    };

    const immediateBooks = suggestions
      .filter((s) => Boolean(s.book))
      .map((s) => s.book!)
      .filter(Boolean);

    if (immediateBooks.length > 0) {
      addLockedBooksToBucket(trimmed, languageFilter, immediateBooks);
      const missingImmediate = suggestions.some((s) => s.book && !isPresentInResults(s));
      if (missingImmediate) {
        setResults((prev) => mergeWithLockedBooks(prev, trimmed, activeCategory, languageFilter));
      }
    }

    const needResolve = suggestions
      .filter((s) => {
        const rKey = `${bucketKey}::${s.id}`;
        return (
          !s.book &&
          !isPresentInResults(s) &&
          !settledResolveKeysRef.current.has(rKey) &&
          !inFlightResolveKeysRef.current.has(rKey)
        );
      })
      .slice(0, 10);
    if (needResolve.length === 0) return;

    const controller = new AbortController();
    const resolveKeys = needResolve.map((s) => `${bucketKey}::${s.id}`);
    resolveKeys.forEach((k) => inFlightResolveKeysRef.current.add(k));

    Promise.allSettled(
      needResolve.map((cand) =>
        resolveSuggestionBook(cand, activeCategory, languageFilter, controller.signal)
      )
    )
      .then((settled) => {
        if (controller.signal.aborted) return;
        resolveKeys.forEach((k) => settledResolveKeysRef.current.add(k));
        const resolvedBooks = settled
          .filter(
            (r): r is PromiseFulfilledResult<WorldBookResult | null> =>
              r.status === 'fulfilled' && Boolean(r.value)
          )
          .map((r) => r.value!)
          .filter(Boolean);
        if (resolvedBooks.length > 0) {
          addLockedBooksToBucket(trimmed, languageFilter, resolvedBooks);
          setResults((prev) => mergeWithLockedBooks(prev, trimmed, activeCategory, languageFilter));
        }
      })
      .finally(() => {
        resolveKeys.forEach((k) => inFlightResolveKeysRef.current.delete(k));
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, query, activeCategory, languageFilter, isActive]);

  const handleSearchGlobalWebScans = async (targetQuery = query) => {
    const cleanQ = targetQuery.trim();
    if (cleanQ.length < 2 || globalWebLoading) return;
    await runLocked('global-web-scan', async () => {
      setGlobalWebLoading(true);
      setGlobalWebNotice(null);
      try {
        const webResults = await fetchGlobalWebBookScans(cleanQ, languageFilter);
        if (webResults.length > 0) {
          addLockedBooksToBucket(cleanQ, languageFilter, webResults);
          setResults((prev) => mergeWithLockedBooks(prev, cleanQ, activeCategory, languageFilter));
          setSourceCounts((prev) => ({
            ...prev,
            globalWeb: Math.max(prev.globalWeb || 0, webResults.length),
          }));
          setGlobalWebNotice(
            `Found & locked ${webResults.length} worldwide web/library edition${
              webResults.length === 1 ? '' : 's'
            } for “${cleanQ}”.`
          );
        } else {
          setGlobalWebNotice(
            `Global web scan checked Archive, Wikimedia, OpenAlex & Wikipedia for “${cleanQ}”.`
          );
        }
      } finally {
        setGlobalWebLoading(false);
      }
    });
  };

  // Auto-run Global Web Scan once per query if live search finishes with empty results
  useEffect(() => {
    const cleanQ = query.trim();
    if (!isActive || loading || globalWebLoading || error || cleanQ.length < 2 || results.length > 0) {
      return;
    }
    const bucketKey = getSyncBucketKey(cleanQ, languageFilter);
    if (autoGlobalWebRanBucketRef.current.has(bucketKey)) return;
    autoGlobalWebRanBucketRef.current.add(bucketKey);
    void handleSearchGlobalWebScans(cleanQ);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, results.length, query, languageFilter, isActive, error]);

  const clearCoverSearch = () => {
    coverAbortRef.current?.abort();
    setCoverSearching(false);
    setCoverPreviewUrl(null);
    setCoverError(null);
    setCoverExtracted(null);
    setCoverManualTitle('');
  };

  const handleCoverImageFile = async (file: File) => {
    if (!file || !file.type.startsWith('image/')) {
      setCoverError('Please select a valid image file (JPG, PNG, or WebP) of a book cover.');
      return;
    }
    coverAbortRef.current?.abort();
    const controller = new AbortController();
    coverAbortRef.current = controller;

    setCoverSearching(true);
    setCoverError(null);
    setCoverExtracted(null);

    try {
      const payload = await new Promise<{ dataUrl: string; base64: string; mimeType: string }>(
        (resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('Unable to read the selected cover image file.'));
          reader.onload = () => {
            const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
            if (!rawDataUrl) {
              reject(new Error('Selected image file is empty.'));
              return;
            }
            const img = new Image();
            img.onload = () => {
              try {
                const maxDim = 1280;
                const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
                const targetW = Math.max(1, Math.round((img.width || 800) * scale));
                const targetH = Math.max(1, Math.round((img.height || 1100) * scale));
                const canvas = document.createElement('canvas');
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                  const base64 = rawDataUrl.replace(/^data:[^;]+;base64,/i, '');
                  resolve({ dataUrl: rawDataUrl, base64, mimeType: file.type || 'image/jpeg' });
                  return;
                }
                ctx.drawImage(img, 0, 0, targetW, targetH);
                const compressedUrl = canvas.toDataURL('image/jpeg', 0.88);
                resolve({
                  dataUrl: compressedUrl,
                  base64: compressedUrl.replace(/^data:[^;]+;base64,/i, ''),
                  mimeType: 'image/jpeg',
                });
              } catch {
                const base64 = rawDataUrl.replace(/^data:[^;]+;base64,/i, '');
                resolve({ dataUrl: rawDataUrl, base64, mimeType: file.type || 'image/jpeg' });
              }
            };
            img.onerror = () => {
              const base64 = rawDataUrl.replace(/^data:[^;]+;base64,/i, '');
              resolve({ dataUrl: rawDataUrl, base64, mimeType: file.type || 'image/jpeg' });
            };
            img.src = rawDataUrl;
          };
          reader.readAsDataURL(file);
        }
      );

      if (controller.signal.aborted) return;
      setCoverPreviewUrl(payload.dataUrl);

      const response = await searchBooksByCoverImage(
        payload.base64,
        payload.mimeType,
        languageFilter,
        controller.signal
      );
      if (controller.signal.aborted) return;

      setCoverExtracted(response.extracted);
      setCoverManualTitle(response.extracted.title || response.searchQuery);
      skipNextSuggestRef.current = true;
      skipNextDebouncedSearchRef.current = true;
      setSuggestionsOpen(false);

      if (activeCategory !== 'All Books') {
        skipNextCategoryEffectRef.current = true;
        setActiveCategory('All Books');
      }
      setResolvedPrimaryGenre('All Books');
      setQuery(response.searchQuery);
      setSettledQuery(response.searchQuery);
      if (response.searchQuery.length >= 2) {
        setSearchHistory(saveSearchHistoryQuery(response.searchQuery));
      }
      setSortBy('relevance');
      setCurrentPage(1);
      setResults(response.results);
      if (response.sourceCounts) {
        setSourceCounts({
          archive: response.sourceCounts.archive || 0,
          openLibrary: response.sourceCounts.openLibrary || 0,
          gutenberg: response.sourceCounts.gutenberg || 0,
          loc: response.sourceCounts.loc || 0,
          arxiv: response.sourceCounts.arxiv || 0,
          oapen: response.sourceCounts.oapen || 0,
          standardEbooks: response.sourceCounts.standardEbooks || 0,
          googleBooks: response.sourceCounts.googleBooks || 0,
          wikisource: response.sourceCounts.wikisource || 0,
          openStax: response.sourceCounts.openStax || 0,
          libreTexts: response.sourceCounts.libreTexts || 0,
          ncert: response.sourceCounts.ncert || 0,
          ncbi: response.sourceCounts.ncbi || 0,
          core: response.sourceCounts.core || 0,
          storyWeaver: response.sourceCounts.storyWeaver || 0,
          wikimediaCommons: response.sourceCounts.wikimediaCommons || 0,
          globalWeb: response.sourceCounts.globalWeb || 0,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setCoverError(
        err instanceof Error ? err.message : 'Unable to identify this book cover right now.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setCoverSearching(false);
      }
    }
  };

  const handleSelectSuggestion = (item: BookTitleSuggestion) => {
    skipNextSuggestRef.current = true;
    skipNextDebouncedSearchRef.current = true;
    suggestAbortRef.current?.abort();
    exactQueryRef.current = false;
    pinnedSuggestionBookRef.current = item.book || null;
    if (item.book) {
      addLockedBooksToBucket(item.title, languageFilter, [item.book]);
      setResults((prev) =>
        mergeWithLockedBooks(prev, item.title, activeCategory, languageFilter)
      );
    }
    setQuery(item.title);
    setSearchHistory(saveSearchHistoryQuery(item.title));
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setSortBy('relevance');
    void runSearch(item.title, activeCategory, languageFilter, searchScope, false);

    // Ensure clicked suggestion resolves from any digital library or worldwide web scan if not already bundled
    if (!item.book) {
      void resolveSuggestionBook(item, activeCategory, languageFilter).then((resolved) => {
        if (!resolved) return;
        pinnedSuggestionBookRef.current = resolved;
        addLockedBooksToBucket(item.title, languageFilter, [resolved]);
        setResults((prev) =>
          mergeWithLockedBooks(prev, item.title, activeCategory, languageFilter)
        );
      });
    }
  };

  const handleSelectHistoryEntry = (entry: string) => {
    skipNextSuggestRef.current = true;
    skipNextDebouncedSearchRef.current = true;
    suggestAbortRef.current?.abort();
    exactQueryRef.current = false;
    setQuery(entry);
    setSearchHistory(saveSearchHistoryQuery(entry));
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setSortBy('relevance');
    runSearch(entry, activeCategory, languageFilter, searchScope, false);
  };

  const handleRemoveHistoryEntry = (entry: string) => {
    const next = removeSearchHistoryEntry(entry);
    setSearchHistory(next);
    setActiveSuggestionIdx(-1);
  };

  const handleClearAllHistory = () => {
    const next = clearSearchHistory();
    setSearchHistory(next);
    setActiveSuggestionIdx(-1);
    if (query.trim().length < 2) {
      setSuggestionsOpen(false);
    }
  };

  const handleCategorySelect = (nextCategory: string) => {
    const queryAutoGenre = identifyPrimaryGenre(query, 'All Books', WORLD_BOOK_CATEGORIES);
    const queryWasGenrePhrase =
      queryAutoGenre !== 'All Books' && queryAutoGenre !== nextCategory;
    let nextQuery = query;
    if (queryWasGenrePhrase) {
      skipNextSuggestRef.current = true;
      skipNextDebouncedSearchRef.current = true;
      setQuery('');
      nextQuery = '';
    }
    setResolvedPrimaryGenre(nextCategory);
    if (nextCategory === activeCategory) {
      runSearch(nextQuery, nextCategory, languageFilter, searchScope);
      return;
    }
    setActiveCategory(nextCategory);
    if (queryWasGenrePhrase) {
      skipNextCategoryEffectRef.current = true;
      runSearch('', nextCategory, languageFilter, searchScope);
    }
  };

  const handleGenreGroupSelect = (
    groupId: string,
    options?: { preserveCategory?: boolean }
  ) => {
    setActiveGenreGroup(groupId);
    if (options?.preserveCategory) return;
    const curatedCategory = resolveGenreTabCategory(groupId);
    handleCategorySelect(curatedCategory);
  };

  const handleSubmitSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    if (detectedDirectUrl) {
      if (!isAnyTransferActive) {
        await runLocked(`url:${detectedDirectUrl}`, () => onImportFromUrl(detectedDirectUrl));
      }
      return;
    }
    await runLocked(
      'submit-search',
      () => {
        if (query.trim().length >= 2) {
          setSearchHistory(saveSearchHistoryQuery(query));
        }
        setSortBy('relevance');
        return runSearch(query, activeCategory, languageFilter, searchScope);
      },
      { cooldownMs: 250 }
    );
  };

  const handlePopularClick = (term: string) => {
    skipNextSuggestRef.current = true;
    skipNextDebouncedSearchRef.current = true;
    exactQueryRef.current = false;
    setQuery(term);
    setSearchHistory(saveSearchHistoryQuery(term));
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setSortBy('relevance');
    runSearch(term, activeCategory, languageFilter, searchScope, false);
  };

  const effectivePrimaryGenre =
    activeCategory === 'All Books'
      ? 'All Books'
      : resolvedPrimaryGenre !== 'All Books'
      ? resolvedPrimaryGenre
      : activeCategory;

  const activeAdvancedFilterCount = useMemo(() => {
    let count = 0;
    if (advancedFilters.authorQuery?.trim()) count++;
    if (advancedFilters.subjectQuery?.trim()) count++;
    if (advancedFilters.publisherQuery?.trim()) count++;
    if (advancedFilters.yearPreset && advancedFilters.yearPreset !== 'all') count++;
    if (advancedFilters.yearFrom !== undefined || advancedFilters.yearTo !== undefined) count++;
    if (advancedFilters.granularFormat && advancedFilters.granularFormat !== 'all') count++;
    if (advancedFilters.pageCountRange && advancedFilters.pageCountRange !== 'all') count++;
    if (advancedFilters.volumeMode && advancedFilters.volumeMode !== 'all') count++;
    if (advancedFilters.volumeQuery?.trim()) count++;
    if (advancedFilters.accessType && advancedFilters.accessType !== 'all') count++;
    if (advancedFilters.availability && advancedFilters.availability !== 'all') count++;
    return count;
  }, [advancedFilters]);

  const availablePublishers = useMemo(() => {
    const pubs = new Set<string>();
    for (const b of results) {
      const p = (b.publisher || '').trim();
      if (p) pubs.add(p);
    }
    return Array.from(pubs).slice(0, 30);
  }, [results]);

  const availableSubjects = useMemo(() => {
    const subjs = new Set<string>();
    for (const b of results) {
      for (const s of b.subjects || []) {
        const clean = (s || '').trim();
        if (clean && !/^(original scan|scanned book)$/i.test(clean)) {
          subjs.add(clean);
        }
      }
    }
    return Array.from(subjs).slice(0, 35);
  }, [results]);

  const resetAllFilters = () => {
    setSearchScope('all');
    setLanguageFilter('all');
    setFormatFilter('all');
    setDownloadableOnly(false);
    setAdvancedFilters({});
  };

  const displayedResults = useMemo(() => {
    const normFilterLang =
      languageFilter !== 'all' ? normalizeWorldLanguageCode(languageFilter) : 'all';
    const activeFilterText = detectedDirectUrl ? '' : query.trim();
    const isQuerySettled = activeFilterText === settledQuery.trim();
    const effectiveGranularFormat: GranularFormatFilter =
      advancedFilters.granularFormat && advancedFilters.granularFormat !== 'all'
        ? advancedFilters.granularFormat
        : formatFilter;

    const baseFiltered = results.filter((book) => {
      if (downloadableOnly) {
        const access = resolveBookAccessInfo(book);
        if (!access.isDownloadable) {
          return false;
        }
      }
      if (normFilterLang !== 'all') {
        const bLang = normalizeWorldLanguageCode(book.language || 'en');
        const matchesExact = bLang === normFilterLang;
        const matchesChinese =
          normFilterLang.startsWith('zh') && bLang.startsWith('zh');
        if (!matchesExact && !matchesChinese) return false;
      }
      if (formatFilter === 'pdf') {
        if (!book.formats.pdf && !book.iaIdentifier) return false;
      } else if (formatFilter === 'epub_txt') {
        if (!book.formats.epub && !book.formats.txt) return false;
      }
      return true;
    });

    const advancedFiltered = filterWorldBooksAdvanced(baseFiltered, {
      ...advancedFilters,
      granularFormat: effectiveGranularFormat,
    });

    // Apply scoped instant filtering from the top search bar (Author / Title / Language) without flashing empty mid-debounce
    const scopedFiltered =
      activeFilterText && searchScope !== 'all'
        ? (() => {
            const matches = advancedFiltered.filter((book) =>
              matchesBookFilterQuery(
                {
                  title: book.title,
                  author: book.author,
                  language: book.language,
                  subjects: book.subjects,
                  edition: book.edition,
                  volumeInfo: book.volumeInfo,
                  partInfo: book.partInfo,
                  publisher: book.publisher,
                },
                activeFilterText,
                searchScope
              )
            );
            if (matches.length > 0 || isQuerySettled) return matches;
            return advancedFiltered;
          })()
        : advancedFiltered;

    // Strictly filter UI results by the identified primary genre before rendering
    const filtered =
      effectivePrimaryGenre !== 'All Books'
        ? filterBooksStrictlyByGenre(scopedFiltered, effectivePrimaryGenre)
        : scopedFiltered;

    // Cluster same parent-series installments together under best group relevance score
    const scoreById = new Map<string, number>();
    const groupBestScore = new Map<string, number>();
    if (sortBy === 'relevance') {
      const scoringQuery =
        queryCorrection?.wasAutoCorrected && !exactQueryRef.current
          ? queryCorrection.correctedQuery
          : activeFilterText;
      for (const b of filtered) {
        const s = scoreWorldBookRelevance(b, scoringQuery, effectivePrimaryGenre, languageFilter);
        scoreById.set(b.id, s);
        const gk =
          b.seriesGroupKey ||
          `${normalizeSearchText(extractParentBookTitle(b.title))}::${normalizeAuthorNameForMatch(b.author || '').dedupKey}`;
        const prev = groupBestScore.get(gk);
        if (prev === undefined || s > prev) {
          groupBestScore.set(gk, s);
        }
      }
    }

    return [...filtered].sort((a, b) => {
      if (sortBy === 'relevance') {
        const ga =
          a.seriesGroupKey ||
          `${normalizeSearchText(extractParentBookTitle(a.title))}::${normalizeAuthorNameForMatch(a.author || '').dedupKey}`;
        const gb =
          b.seriesGroupKey ||
          `${normalizeSearchText(extractParentBookTitle(b.title))}::${normalizeAuthorNameForMatch(b.author || '').dedupKey}`;
        if (ga !== gb) {
          const grpDiff = (groupBestScore.get(gb) || 0) - (groupBestScore.get(ga) || 0);
          if (grpDiff !== 0) return grpDiff;
        } else {
          const ordA =
            typeof a.volumeSortOrder === 'number'
              ? a.volumeSortOrder
              : extractVolumeSortOrder(a.title, a.volumeInfo, a.iaIdentifier);
          const ordB =
            typeof b.volumeSortOrder === 'number'
              ? b.volumeSortOrder
              : extractVolumeSortOrder(b.title, b.volumeInfo, b.iaIdentifier);
          if (ordA !== ordB) return ordA - ordB;
        }
        const relDiff = (scoreById.get(b.id) || 0) - (scoreById.get(a.id) || 0);
        if (relDiff !== 0) return relDiff;
        return b.downloadCount - a.downloadCount;
      }
      if (sortBy === 'rating') return (b.rating || 0) - (a.rating || 0);
      if (sortBy === 'pages') return (b.pageCount || 0) - (a.pageCount || 0);
      if (sortBy === 'year') return (b.publishedYear || 0) - (a.publishedYear || 0);
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      return b.downloadCount - a.downloadCount;
    });
  }, [
    results,
    downloadableOnly,
    languageFilter,
    formatFilter,
    advancedFilters,
    sortBy,
    query,
    settledQuery,
    queryCorrection,
    detectedDirectUrl,
    effectivePrimaryGenre,
    searchScope,
  ]);

  const displayedRecommendedResults = useMemo(() => {
    if (effectivePrimaryGenre === 'All Books' || recommendedResults.length === 0) {
      return [];
    }
    const normFilterLang =
      languageFilter !== 'all' ? normalizeWorldLanguageCode(languageFilter) : 'all';
    const primaryIds = new Set(displayedResults.map((b) => b.id));
    const primaryTa = new Set(
      displayedResults.map(
        (b) => `${normalizeSearchText(b.title)}::${normalizeSearchText(b.author)}`
      )
    );
    const effectiveGranularFormat: GranularFormatFilter =
      advancedFilters.granularFormat && advancedFilters.granularFormat !== 'all'
        ? advancedFilters.granularFormat
        : formatFilter;

    const langAndPrimaryFiltered = recommendedResults.filter((book) => {
      const taKey = `${normalizeSearchText(book.title)}::${normalizeSearchText(book.author)}`;
      if (primaryIds.has(book.id) || primaryTa.has(taKey)) return false;
      if (downloadableOnly) {
        const access = resolveBookAccessInfo(book);
        if (!access.isDownloadable) return false;
      }
      if (normFilterLang !== 'all') {
        const bLang = normalizeWorldLanguageCode(book.language || 'en');
        const matchesExact = bLang === normFilterLang;
        const matchesChinese =
          normFilterLang.startsWith('zh') && bLang.startsWith('zh');
        if (!matchesExact && !matchesChinese) return false;
      }
      if (formatFilter === 'pdf') {
        if (!book.formats.pdf && !book.iaIdentifier) return false;
      } else if (formatFilter === 'epub_txt') {
        if (!book.formats.epub && !book.formats.txt) return false;
      }
      return true;
    });

    return filterWorldBooksAdvanced(langAndPrimaryFiltered, {
      ...advancedFilters,
      granularFormat: effectiveGranularFormat,
    }).slice(0, 12);
  }, [
    effectivePrimaryGenre,
    recommendedResults,
    displayedResults,
    downloadableOnly,
    languageFilter,
    formatFilter,
    advancedFilters,
  ]);

  useEffect(() => {
    setCurrentPage(1);
    setStreamedExtraCount(0);
  }, [
    query,
    activeCategory,
    languageFilter,
    formatFilter,
    downloadableOnly,
    advancedFilters,
    sortBy,
    searchScope,
  ]);

  const aggregatedGroups = useMemo(
    () => aggregateBooksByParentTitle(displayedResults),
    [displayedResults]
  );

  const aggregatedRecommendedGroups = useMemo(
    () => aggregateBooksByParentTitle(displayedRecommendedResults),
    [displayedRecommendedResults]
  );

  const unstreamedCount = Math.max(0, aggregatedGroups.length - streamedExtraCount);
  const totalPages = Math.max(1, Math.ceil(unstreamedCount / Math.max(1, pageSize)));
  const safePage = Math.max(1, Math.min(currentPage, totalPages));

  const paginatedGroups = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    const extraWindow = safePage >= totalPages ? streamedExtraCount : 0;
    return aggregatedGroups.slice(start, start + pageSize + extraWindow);
  }, [aggregatedGroups, safePage, totalPages, pageSize, streamedExtraCount]);

  const paginatedResults = useMemo(
    () => paginatedGroups.flatMap((g) => g.installments.slice(0, 6)),
    [paginatedGroups]
  );

  // Non-blocking metadata extraction for visible paginated search results missing or estimating pageCount
  useEffect(() => {
    let cancelled = false;
    const candidates = paginatedResults
      .filter((b) => {
        if (enrichedPageCounts[b.id] || probedIdsRef.current.has(b.id)) return false;
        if (!b.formats.pdf && !b.iaIdentifier) return false;
        const isExact =
          b.pageCount &&
          (b.pageCountSource === 'pdf-header' ||
            b.pageCountSource === 'pdfjs' ||
            b.pageCountSource === 'pdf-bytes');
        return !isExact;
      })
      .slice(0, 6);

    if (candidates.length === 0) return;

    candidates.forEach((item) => {
      probedIdsRef.current.add(item.id);
      extractWorldResultMetadata(item)
        .then((meta) => {
          if (cancelled || !meta?.pageCount) return;
          setEnrichedPageCounts((prev) =>
            prev[item.id] ? prev : { ...prev, [item.id]: meta.pageCount! }
          );
        })
        .catch(() => {});
    });

    return () => {
      cancelled = true;
    };
  }, [paginatedResults, enrichedPageCounts]);

  const handlePageChange = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, totalPages));
    setStreamedExtraCount(0);
    setCurrentPage(clamped);
    catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Infinite Discovery: automatically stream next upstream API batch when student scrolls to bottom of last page
  useEffect(() => {
    if (!isActive || loading || loadingMore || !hasMoreUpstream || loadMoreError) return;
    if (safePage < totalPages) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void handleLoadMoreBooks();
        }
      },
      { rootMargin: '260px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, loading, loadingMore, hasMoreUpstream, loadMoreError, safePage, totalPages, upstreamPage]);

  return (
    <section className="px-4 sm:px-6 py-5 sm:py-7 space-y-5">
      {/* Hidden local file input for Upload Local PDF CTA */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.epub,.txt,application/pdf,application/epub+zip,text/plain"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Hidden image input for Search by Front Cover Photo */}
      <input
        ref={coverFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/*"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) {
            void handleCoverImageFile(picked);
            e.target.value = '';
          }
        }}
      />

      {/* Editorial Discovery Hero Header matching screenshot */}
      <div className="space-y-3">
        <p className="text-[11px] uppercase tracking-[0.14em] font-medium text-[#78716C] dark:text-[#A8A095]">
          World Books Search Engine · Full Books · {WORLD_BOOK_CATEGORIES.length} Categories
        </p>

        <h1 className="font-serif text-2xl sm:text-4xl font-bold tracking-tight text-[#1C1917] dark:text-[#F5F2EB] leading-tight">
          World Books &amp; Full PDF Discovery Hub
        </h1>

        <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] max-w-3xl leading-relaxed">
          Search full books with covers across Gutendex (Project Gutenberg), Open Library, Internet
          Archive, Library of Congress, OAPEN/DOAB, arXiv Open, Standard Ebooks, and Google Books.
          Every legally open result supports online reading, {targetLangLabel} translation,
          audiobook narration, bookmarking, and instant 1-click PDF/EPUB/TXT download.
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Local PDF
          </button>

          <button
            type="button"
            disabled={coverSearching}
            onClick={() => coverFileInputRef.current?.click()}
            className="h-[38px] px-3.5 rounded-md border border-[#B45309]/40 bg-[#FEF3C7]/45 dark:bg-[#2D2016] hover:bg-[#FEF3C7]/75 dark:hover:bg-[#3A281A] disabled:opacity-60 text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
          >
            {coverSearching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Camera className="w-3.5 h-3.5" />
            )}
            {coverSearching ? 'Scanning Cover Photo…' : 'Search by Book Cover'}
          </button>
        </div>
      </div>

      {/* Unified Master Search Engine (Title / Author / Language / Genre / Direct Website URL) */}
      <div className="space-y-2">
        <form onSubmit={handleSubmitSearch} className="flex flex-col sm:flex-row gap-2.5">
          <div
            ref={searchContainerRef}
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault();
              }
            }}
            onDrop={(e) => {
              const droppedFile = e.dataTransfer?.files?.[0];
              if (droppedFile && droppedFile.type.startsWith('image/')) {
                e.preventDefault();
                void handleCoverImageFile(droppedFile);
              }
            }}
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              for (let i = 0; i < items.length; i++) {
                if (items[i].type.startsWith('image/')) {
                  const pastedImg = items[i].getAsFile();
                  if (pastedImg) {
                    e.preventDefault();
                    void handleCoverImageFile(pastedImg);
                    break;
                  }
                }
              }
            }}
            className="relative flex-1 min-w-0"
          >
            {detectedDirectUrl ? (
              <Globe className="w-4 h-4 text-[#9A3412] dark:text-[#FDBA74] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            ) : (
              <Search className="w-4 h-4 text-[#78716C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
            <input
              ref={searchInputRef}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={
                suggestionsOpen &&
                !detectedDirectUrl &&
                (query.trim().length >= 2 || filteredHistorySuggestions.length > 0)
              }
              aria-controls="world-book-suggestions"
              aria-activedescendant={
                activeSuggestionIdx >= 0 ? `world-suggest-opt-${activeSuggestionIdx}` : undefined
              }
              value={query}
              onFocus={() => {
                if (
                  !detectedDirectUrl &&
                  (query.trim().length >= 2 || filteredHistorySuggestions.length > 0)
                ) {
                  setSuggestionsOpen(true);
                }
              }}
              onChange={(e) => {
                const cleanValue = e.target.value.replace(/[\r\n\t]+/g, ' ');
                pinnedSuggestionBookRef.current = null;
                exactQueryRef.current = false;
                setQueryCorrection(null);
                setQuery(cleanValue);
                setActiveSuggestionIdx(-1);
                if (
                  !detectDirectBookUrl(cleanValue) &&
                  (cleanValue.trim().length >= 2 || getSearchHistorySuggestions(cleanValue).length > 0)
                ) {
                  setSuggestionsOpen(true);
                } else {
                  setSuggestionsOpen(false);
                }
              }}
              onKeyDown={(e) => {
                const totalNavItems = filteredHistorySuggestions.length + suggestions.length;
                if (!suggestionsOpen || totalNavItems === 0) {
                  if (e.key === 'Escape') setSuggestionsOpen(false);
                  return;
                }
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveSuggestionIdx((prev) =>
                    prev < totalNavItems - 1 ? prev + 1 : 0
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveSuggestionIdx((prev) =>
                    prev > 0 ? prev - 1 : totalNavItems - 1
                  );
                } else if (e.key === 'Enter' && activeSuggestionIdx >= 0) {
                  e.preventDefault();
                  if (activeSuggestionIdx < filteredHistorySuggestions.length) {
                    const chosenHistory = filteredHistorySuggestions[activeSuggestionIdx];
                    if (chosenHistory) {
                      handleSelectHistoryEntry(chosenHistory);
                    }
                  } else {
                    const chosenBook =
                      suggestions[activeSuggestionIdx - filteredHistorySuggestions.length];
                    if (chosenBook) {
                      handleSelectSuggestion(chosenBook);
                    }
                  }
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setSuggestionsOpen(false);
                  setActiveSuggestionIdx(-1);
                }
              }}
              placeholder={
                searchScope === 'title'
                  ? 'Search & filter by book title, or paste any book URL (.pdf, .epub, .txt)...'
                  : searchScope === 'author'
                  ? 'Search & filter by author name, or paste any book URL (.pdf, .epub, .txt)...'
                  : searchScope === 'language'
                  ? 'Search & filter by language (e.g. Hindi, Urdu, French), or paste any book URL...'
                  : 'Search by book title, author, topic, genre, ISBN, or paste any website book URL (.pdf, .epub, .txt)...'
              }
              className="w-full h-[44px] pl-10 pr-24 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-sm text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
            />

            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {(suggestLoading || coverSearching) && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309]" />
              )}
              {query.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear search query"
                  onClick={() => {
                    skipNextDebouncedSearchRef.current = true;
                    exactQueryRef.current = false;
                    setQueryCorrection(null);
                    setQuery('');
                    setSuggestions([]);
                    setSuggestionsOpen(searchHistory.length > 0);
                    setActiveSuggestionIdx(-1);
                    setSortBy('relevance');
                    runSearch('', activeCategory, languageFilter, searchScope, false);
                    searchInputRef.current?.focus();
                  }}
                  className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                disabled={coverSearching}
                onClick={() => coverFileInputRef.current?.click()}
                aria-label="Upload front cover image to find exact book PDF"
                title="Search by uploading a book front cover photo (or paste/drop cover image)"
                className="w-7 h-7 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#9A3412] dark:text-[#FDBA74] cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-4 h-4" />
              </button>
              <button
                type="submit"
                disabled={loading || coverSearching || (Boolean(detectedDirectUrl) && isAnyTransferActive)}
                aria-label="Enter search"
                title="Search (Enter)"
                className="w-7 h-7 rounded bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
              >
                <CornerDownLeft className="w-3.5 h-3.5" />
              </button>
            </div>

          {suggestionsOpen &&
            !detectedDirectUrl &&
            (query.trim().length >= 2 || filteredHistorySuggestions.length > 0) && (
            <div
              id="world-book-suggestions"
              role="listbox"
              aria-label="Recent searches and matching book titles"
              className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] shadow-xl overflow-hidden"
            >
              {/* Browser LocalStorage Search History Section */}
              {filteredHistorySuggestions.length > 0 && (
                <div className="border-b border-[#EBE6DF] dark:border-[#2E2924]">
                  <div className="px-3 py-1.5 bg-[#F3EFE6]/70 dark:bg-[#1B1815] flex items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                    <span className="font-medium flex items-center gap-1.5">
                      <Clock className="w-3 h-3 text-[#B45309]" />
                      Recent Searches
                    </span>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleClearAllHistory();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Clear all
                    </button>
                  </div>

                  <ul className="max-h-44 overflow-y-auto divide-y divide-[#EBE6DF]/60 dark:divide-[#2E2924]">
                    {filteredHistorySuggestions.slice(0, 8).map((entry, hIdx) => {
                      const isFocused = hIdx === activeSuggestionIdx;
                      return (
                        <li
                          key={entry}
                          id={`world-suggest-opt-${hIdx}`}
                          role="option"
                          aria-selected={isFocused}
                          onMouseEnter={() => setActiveSuggestionIdx(hIdx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectHistoryEntry(entry);
                          }}
                          className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isFocused
                              ? 'bg-[#F3EFE6] dark:bg-[#2A2622]'
                              : 'hover:bg-[#F3EFE6]/70 dark:hover:bg-[#2A2622]/70'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-2.5">
                            <Clock className="w-3.5 h-3.5 text-[#78716C] shrink-0" />
                            <span className="text-xs sm:text-sm text-[#1C1917] dark:text-[#F5F2EB] truncate">
                              {query.trim() ? renderHighlightedMatch(entry, query) : entry}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove "${entry}" from search history`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleRemoveHistoryEntry(entry);
                            }}
                            className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] flex items-center justify-center text-[#78716C] hover:text-[#9A3412] dark:hover:text-[#FDBA74] shrink-0 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {query.trim().length >= 2 && (
                <>
                  <div className="px-3 py-1.5 border-b border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#1B1815] flex items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                    <span className="font-medium flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-[#B45309]" />
                      Matching Book Titles
                    </span>
                    {activeCategory !== 'All Books' && (
                      <span className="truncate text-[#9A3412] dark:text-[#FDBA74] font-medium">
                        Filtered: {activeCategory}
                      </span>
                    )}
                  </div>

                  {suggestLoading && suggestions.length === 0 ? (
                    <div className="px-3.5 py-3 flex items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309]" />
                      <span>Finding matching titles…</span>
                    </div>
                  ) : suggestions.length === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      No quick title suggestions for “{query.trim()}”
                      {activeCategory !== 'All Books' ? ` in ${activeCategory}` : ''}. Press Enter to search all repositories.
                    </div>
                  ) : (
                    <ul className="max-h-72 overflow-y-auto divide-y divide-[#EBE6DF]/70 dark:divide-[#2E2924]">
                      {suggestions.map((item, idx) => {
                        const navIdx = filteredHistorySuggestions.length + idx;
                        const isFocused = navIdx === activeSuggestionIdx;
                        return (
                          <li
                            key={item.id}
                            id={`world-suggest-opt-${navIdx}`}
                            role="option"
                            aria-selected={isFocused}
                            onMouseEnter={() => setActiveSuggestionIdx(navIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectSuggestion(item);
                            }}
                            className={`px-3 py-2 flex items-center gap-3 cursor-pointer transition-colors ${
                              isFocused
                                ? 'bg-[#F3EFE6] dark:bg-[#2A2622]'
                                : 'hover:bg-[#F3EFE6]/70 dark:hover:bg-[#2A2622]/70'
                            }`}
                          >
                            <div className="w-7 h-10 rounded-xs overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF] dark:bg-[#161412] shrink-0 flex items-center justify-center">
                              <BookCoverImage
                                title={item.title}
                                author={item.author}
                                category={item.category || activeCategory}
                                coverUrl={item.coverUrl}
                                iaIdentifier={item.iaIdentifier}
                                alt=""
                                className="w-full h-full object-cover"
                              />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-xs sm:text-sm font-serif text-[#1C1917] dark:text-[#F5F2EB] truncate">
                                  {renderHighlightedMatch(item.title, query)}
                                </span>
                                {item.matchType === 'exact' && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#B45309]/15 text-[#9A3412] dark:text-[#FDBA74] text-[10px] font-semibold uppercase tracking-wide shrink-0">
                                    Exact
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] truncate">
                                {item.author}
                                {item.publishedYear ? ` · ${item.publishedYear}` : ''}
                                {` · ${item.source}`}
                                {item.category ? ` · ${item.category}` : ''}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSuggestionsOpen(false);
                      setActiveSuggestionIdx(-1);
                      if (query.trim().length >= 2) {
                        setSearchHistory(saveSearchHistoryQuery(query));
                      }
                      setSortBy('relevance');
                      runSearch(query, activeCategory, languageFilter);
                    }}
                    className="w-full px-3 py-2 border-t border-[#EBE6DF] dark:border-[#2E2924] bg-[#F8F5EE] dark:bg-[#1B1815] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-left text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] flex items-center justify-between cursor-pointer"
                  >
                    <span className="truncate">
                      Search all books for “{query.trim()}”
                      {activeCategory !== 'All Books' ? ` in ${activeCategory}` : ''}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                </>
              )}
            </div>
            )}
          </div>

          <select
            aria-label="Filter search by category"
            value={activeCategory}
            onChange={(e) => handleCategorySelect(e.target.value)}
            className="h-[44px] sm:max-w-[195px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30 cursor-pointer shrink-0"
          >
            {WORLD_BOOK_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'All Books' ? 'All Categories' : cat}
              </option>
            ))}
          </select>

          {detectedDirectUrl ? (
            <button
              type="submit"
              disabled={isAnyTransferActive}
              className="h-[44px] px-5 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-60 text-[#FBF9F5] dark:text-[#161412] text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {importingBookId === 'direct-url' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              1-Click Fetch &amp; Read URL
            </button>
          ) : (
            <button
              type="submit"
              disabled={loading}
              className="h-[44px] px-5 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-60 text-[#FBF9F5] text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {loading ? 'Searching…' : 'Search Books'}
            </button>
          )}
        </form>

        {/* Linked Scope Selector (All | Title | Author | Language) & Direct URL Status */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] uppercase tracking-wider font-medium text-[#78716C] dark:text-[#A8A095]">
              Search by:
            </span>
            <div
              role="group"
              aria-label="Unified search field scope"
              className="inline-flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] overflow-hidden"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'title', label: 'Title' },
                  { id: 'author', label: 'Author' },
                  { id: 'language', label: 'Language' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSearchScope(opt.id)}
                  className={`h-[30px] px-3 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    searchScope === opt.id
                      ? 'bg-[#B45309] text-[#FBF9F5]'
                      : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {detectedDirectUrl ? (
            <p className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              Direct book URL ready — press Enter or click “1-Click Fetch &amp; Read URL”
            </p>
          ) : matchedGenresFromQuery.length > 0 ? (
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              Genre tags updated from search ({matchedGenresFromQuery.slice(0, 2).join(', ')})
            </p>
          ) : null}
        </div>

        {/* Smart AI Spell Correction Banner with 1-Click Exact Query Fallback */}
        {queryCorrection?.wasAutoCorrected && !detectedDirectUrl && (
          <div className="px-3 py-2 rounded-md border border-[#B45309]/35 bg-[#FEF3C7]/45 dark:bg-[#2D2016] text-xs text-[#1C1917] dark:text-[#F5F2EB] flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FDBA74] shrink-0" />
              <span>
                Showing results for{' '}
                <strong className="font-semibold">“{queryCorrection.correctedQuery}”</strong>{' '}
                <span className="text-[#57534E] dark:text-[#B8B0A4]">
                  (auto-corrected from “{queryCorrection.originalQuery}”)
                </span>
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                exactQueryRef.current = true;
                void runSearch(query, activeCategory, languageFilter, searchScope, true);
              }}
              className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer shrink-0"
            >
              Search exact spelling “{queryCorrection.originalQuery}” instead
            </button>
          </div>
        )}

        {/* Uploaded Book Front Cover Match Panel */}
        {(coverPreviewUrl || coverError) && (
          <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-col sm:flex-row items-start gap-3.5">
            {coverPreviewUrl && (
              <div className="w-16 h-24 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF] dark:bg-[#161412] shrink-0">
                <img
                  src={coverPreviewUrl}
                  alt="Uploaded book front cover"
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74] flex items-center gap-1.5">
                  {coverSearching ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Reading Book Cover &amp; Searching Full Book PDF…
                    </>
                  ) : coverError ? (
                    'Cover Recognition Error'
                  ) : (
                    <>
                      <Camera className="w-3.5 h-3.5" />
                      Cover Matched Book Details
                    </>
                  )}
                </p>
                <button
                  type="button"
                  onClick={clearCoverSearch}
                  aria-label="Clear cover search"
                  className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {coverError && (
                <div className="space-y-2">
                  <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{coverError}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={coverManualTitle}
                      onChange={(e) => setCoverManualTitle(e.target.value)}
                      placeholder="Type book title from cover to find full PDF..."
                      className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] min-w-[220px] flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cleanT = coverManualTitle.trim();
                        if (!cleanT) return;
                        skipNextSuggestRef.current = true;
                        skipNextDebouncedSearchRef.current = true;
                        setQuery(cleanT);
                        setActiveCategory('All Books');
                        void runSearch(cleanT, 'All Books', languageFilter, 'all');
                      }}
                      className="h-[32px] px-3 rounded bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium cursor-pointer"
                    >
                      Search Libraries
                    </button>
                  </div>
                </div>
              )}

              {!coverSearching && !coverError && coverExtracted && (
                <div className="space-y-1.5">
                  <p className="text-sm font-serif font-bold text-[#1C1917] dark:text-[#F5F2EB]">
                    {coverExtracted.title}
                    {coverExtracted.volume ? ` · ${coverExtracted.volume}` : ''}
                  </p>
                  <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    {[
                      coverExtracted.author,
                      coverExtracted.publisher,
                      coverExtracted.language ? resolveLanguageDisplay(coverExtracted.language) : '',
                      coverExtracted.isbn ? `ISBN ${coverExtracted.isbn}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Searched across global PDF repositories and web scans'}
                  </p>
                  {coverExtracted.searchQueries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] text-[#78716C] dark:text-[#A8A095]">Try variant:</span>
                      {coverExtracted.searchQueries.slice(0, 3).map((sq) => (
                        <button
                          key={sq}
                          type="button"
                          onClick={() => {
                            skipNextSuggestRef.current = true;
                            skipNextDebouncedSearchRef.current = true;
                            setQuery(sq);
                            void runSearch(sq, 'All Books', languageFilter, 'all');
                          }}
                          className="px-2 py-0.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                        >
                          {sq}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => coverFileInputRef.current?.click()}
                        className="px-2 py-0.5 rounded border border-[#B45309]/35 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
                      >
                        Upload Another Cover
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Popular Searches Strip */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#78716C] dark:text-[#A8A095]">
        <span>Popular searches:</span>
        {POPULAR_SEARCHES.map((term, idx) => (
          <React.Fragment key={term}>
            <button
              type="button"
              onClick={() => handlePopularClick(term)}
              className="text-[#44403C] dark:text-[#D6CFC4] hover:text-[#B45309] dark:hover:text-[#FDBA74] hover:underline cursor-pointer whitespace-nowrap transition-colors"
            >
              {term}
            </button>
            {idx < POPULAR_SEARCHES.length - 1 && <span aria-hidden="true">·</span>}
          </React.Fragment>
        ))}
      </div>

      {/* Consolidated Single Unified Genre Filter Bar */}
      <UnifiedGenreFilter
        activeCategory={activeCategory}
        activeGenreGroup={activeGenreGroup}
        showAllGenres={showAll40}
        matchedCategories={matchedGenresFromQuery}
        onSelectCategory={handleCategorySelect}
        onSelectGenreGroup={handleGenreGroupSelect}
        onToggleShowAll={() => setShowAll40((v) => !v)}
      />

      {/* Language, Format & Sort Controls */}
      <div className="space-y-2.5">

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by book language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30 cursor-pointer"
          >
            <option value="all">All World Languages</option>
            {WORLD_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.name}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Format filter"
            className="inline-flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] overflow-hidden"
          >
            {(
              [
                { id: 'all', label: 'All Formats' },
                { id: 'pdf', label: 'PDF' },
                { id: 'epub_txt', label: 'EPUB / Text' },
              ] as const
            ).map((opt) => {
              const active = formatFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormatFilter(opt.id)}
                  className={`h-[34px] px-3 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                      : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Sort results"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30 cursor-pointer"
          >
            <option value="relevance">Sort: Best Match (Relevance)</option>
            <option value="downloads">Sort: Most Downloaded</option>
            <option value="rating">Sort: Highest Rated</option>
            <option value="pages">Sort: Most Pages</option>
            <option value="year">Sort: Recently Published</option>
            <option value="title">Sort: Title A–Z</option>
          </select>

          <button
            type="button"
            onClick={() => setDownloadableOnly((v) => !v)}
            className={`h-[36px] px-3 rounded-md border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              downloadableOnly
                ? 'bg-[#1C1917] border-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:border-[#F5F2EB] dark:text-[#161412]'
                : 'bg-[#FBF9F5] border-[#D6CEBE] text-[#57534E] hover:text-[#1C1917] dark:bg-[#201D1A] dark:border-[#3A342E] dark:text-[#B8B0A4]'
            }`}
          >
            Full Download Ready
          </button>

          <button
            type="button"
            aria-expanded={showAdvancedFilters}
            onClick={() => setShowAdvancedFilters((v) => !v)}
            className={`h-[36px] px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              showAdvancedFilters || activeAdvancedFilterCount > 0
                ? 'bg-[#FEF3C7]/60 border-[#B45309]/50 text-[#9A3412] dark:bg-[#2D2016] dark:border-[#B45309]/60 dark:text-[#FDBA74]'
                : 'bg-[#FBF9F5] border-[#D6CEBE] text-[#57534E] hover:text-[#1C1917] dark:bg-[#201D1A] dark:border-[#3A342E] dark:text-[#B8B0A4]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              Advanced Filters
              {activeAdvancedFilterCount > 0 ? ` (${activeAdvancedFilterCount})` : ''}
            </span>
          </button>
        </div>

        {/* Collapsible Advanced Multi-Facet Filter Panel */}
        {showAdvancedFilters && (
          <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EBE6DF] dark:border-[#2E2924]">
              <span className="text-[11px] uppercase tracking-wider font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                Refine by Metadata, Scan Quality, Volumes &amp; Copyright Access
              </span>
              {activeAdvancedFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => setAdvancedFilters({})}
                  className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
                >
                  Clear advanced filters
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Author</span>
                <input
                  type="text"
                  value={advancedFilters.authorQuery || ''}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({ ...prev, authorQuery: e.target.value }))
                  }
                  placeholder="e.g. Premchand, Tagore"
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                />
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Subject / Topic</span>
                <input
                  type="text"
                  list="world-subjects-datalist"
                  value={advancedFilters.subjectQuery || ''}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({ ...prev, subjectQuery: e.target.value }))
                  }
                  placeholder="e.g. Physics, History, Sanskrit"
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                />
                <datalist id="world-subjects-datalist">
                  {availableSubjects.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Publisher / Repository</span>
                <input
                  type="text"
                  list="world-publishers-datalist"
                  value={advancedFilters.publisherQuery || ''}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({ ...prev, publisherQuery: e.target.value }))
                  }
                  placeholder="e.g. Oxford, Gita Press, NCERT"
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                />
                <datalist id="world-publishers-datalist">
                  {availablePublishers.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Granular Format &amp; Scan</span>
                <select
                  value={advancedFilters.granularFormat || 'all'}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({
                      ...prev,
                      granularFormat: e.target.value as GranularFormatFilter,
                    }))
                  }
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  <option value="all">All Book Formats</option>
                  <option value="searchable_pdf">Searchable PDF (OCR / Digital)</option>
                  <option value="scanned_pdf">Scanned PDF Editions</option>
                  <option value="pdf">All PDF Books</option>
                  <option value="epub">EPUB Only</option>
                  <option value="txt">Plain Text (TXT)</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Publication Era</span>
                <select
                  value={advancedFilters.yearPreset || 'all'}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({
                      ...prev,
                      yearPreset: e.target.value as YearPresetFilter,
                    }))
                  }
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  <option value="all">All Publication Years</option>
                  <option value="recent_5">Recent (Last 5 Years)</option>
                  <option value="2000_plus">Modern (2000–Present)</option>
                  <option value="1950_1999">Mid-Century (1950–1999)</option>
                  <option value="pre_1950">Classic / Heritage (Pre-1950)</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Page Count</span>
                <select
                  value={advancedFilters.pageCountRange || 'all'}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({
                      ...prev,
                      pageCountRange: e.target.value as PageCountRangeFilter,
                    }))
                  }
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  <option value="all">Any Page Count</option>
                  <option value="short">Short (&lt;100 pages)</option>
                  <option value="medium">Standard (100–300 pages)</option>
                  <option value="long">Comprehensive (&gt;300 pages)</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Volumes &amp; Parts</span>
                <select
                  value={advancedFilters.volumeMode || 'all'}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({
                      ...prev,
                      volumeMode: e.target.value as VolumeModeFilter,
                    }))
                  }
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  <option value="all">All Editions &amp; Volumes</option>
                  <option value="multi_volume">Multi-Volume / Parts Only</option>
                  <option value="single_volume">Single-Volume Books</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Copyright &amp; Legal Access</span>
                <select
                  value={advancedFilters.accessType || 'all'}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({
                      ...prev,
                      accessType: e.target.value as AccessFilterMode,
                    }))
                  }
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  <option value="all">All Legal Access Types</option>
                  <option value="free_open">Free / Public Domain</option>
                  <option value="open_license">Open Educational / CC License</option>
                  <option value="preview_only">Preview Only (Rights-Protected)</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">OCR &amp; Reading Availability</span>
                <select
                  value={advancedFilters.availability || 'all'}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({
                      ...prev,
                      availability: e.target.value as AvailabilityFilterMode,
                    }))
                  }
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  <option value="all">Any Availability</option>
                  <option value="downloadable">Downloadable Full File</option>
                  <option value="online_readable">Online Readable / Previewable</option>
                  <option value="ocr_searchable">OCR Searchable Text Ready</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span className="font-medium block">Specific Volume / Part</span>
                <input
                  type="text"
                  value={advancedFilters.volumeQuery || ''}
                  onChange={(e) =>
                    setAdvancedFilters((prev) => ({ ...prev, volumeQuery: e.target.value }))
                  }
                  placeholder="e.g. Vol 2, Part 3, Bhag 1"
                  className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
                />
              </label>

              <div className="space-y-1 text-[11px] text-[#57534E] dark:text-[#B8B0A4] sm:col-span-2">
                <span className="font-medium block">Custom Year Range (From – To)</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1000}
                    max={2100}
                    value={advancedFilters.yearFrom ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      const num = val ? Number.parseInt(val, 10) : undefined;
                      setAdvancedFilters((prev) => ({
                        ...prev,
                        yearFrom: Number.isFinite(num) ? num : undefined,
                      }));
                    }}
                    placeholder="From (e.g. 1900)"
                    className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB]"
                  />
                  <span className="text-[#78716C]">–</span>
                  <input
                    type="number"
                    min={1000}
                    max={2100}
                    value={advancedFilters.yearTo ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      const num = val ? Number.parseInt(val, 10) : undefined;
                      setAdvancedFilters((prev) => ({
                        ...prev,
                        yearTo: Number.isFinite(num) ? num : undefined,
                      }));
                    }}
                    placeholder="To (e.g. 2025)"
                    className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB]"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#78716C] dark:text-[#A8A095] font-mono tabular-nums">
          <p>
            {aggregatedGroups.length < displayedResults.length
              ? `${aggregatedGroups.length} ${aggregatedGroups.length === 1 ? 'title' : 'titles'} (${displayedResults.length} volumes/parts)`
              : `${displayedResults.length} results`}{' '}
            · Archive {sourceCounts.archive} · Open Library{' '}
            {sourceCounts.openLibrary} · Gutenberg {sourceCounts.gutenberg}
            {(sourceCounts.loc || 0) > 0 ? ` · Library of Congress ${sourceCounts.loc}` : ''} ·
            OAPEN/DOAB {sourceCounts.oapen} · arXiv {sourceCounts.arxiv} · Standard Ebooks{' '}
            {sourceCounts.standardEbooks} · Wikisource {sourceCounts.wikisource}
            {(sourceCounts.wikimediaCommons || 0) > 0
              ? ` · Wikimedia ${sourceCounts.wikimediaCommons}`
              : ''}
            {(sourceCounts.globalWeb || 0) > 0 ? ` · Web Scans ${sourceCounts.globalWeb}` : ''}
            {(sourceCounts.openStax || 0) > 0 ? ` · OpenStax ${sourceCounts.openStax}` : ''}
            {(sourceCounts.libreTexts || 0) > 0 ? ` · LibreTexts ${sourceCounts.libreTexts}` : ''}
            {(sourceCounts.ncert || 0) > 0 ? ` · NCERT ${sourceCounts.ncert}` : ''}
            {(sourceCounts.ncbi || 0) > 0 ? ` · NCBI/PMC ${sourceCounts.ncbi}` : ''}
            {(sourceCounts.core || 0) > 0 ? ` · CORE/DOAJ ${sourceCounts.core}` : ''}
            {(sourceCounts.storyWeaver || 0) > 0 ? ` · StoryWeaver ${sourceCounts.storyWeaver}` : ''}
            {sourceCounts.googleBooks > 0 ? ` · Google Books ${sourceCounts.googleBooks}` : ''}
          </p>
          <div className="flex items-center gap-3 shrink-0 font-sans">
            {query.trim().length >= 2 && !detectedDirectUrl && (
              <button
                type="button"
                disabled={globalWebLoading || loading}
                onClick={() => void handleSearchGlobalWebScans(query)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {globalWebLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                {globalWebLoading ? 'Scanning Global Web…' : 'Search Worldwide Web & Libraries'}
              </button>
            )}
            {(searchScope !== 'all' ||
              languageFilter !== 'all' ||
              formatFilter !== 'all' ||
              downloadableOnly ||
              activeAdvancedFilterCount > 0) && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
            {activeCategory !== 'All Books' && (
              <button
                type="button"
                onClick={() => handleCategorySelect('All Books')}
                className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer shrink-0"
              >
                Category: {activeCategory} ×
              </button>
            )}
          </div>
        </div>
        {globalWebNotice && (
          <div className="px-3 py-1.5 rounded border border-[#B45309]/30 bg-[#FEF3C7]/35 dark:bg-[#2D2016] text-xs text-[#9A3412] dark:text-[#FDBA74] flex items-center justify-between gap-2">
            <span>{globalWebNotice}</span>
            <button
              type="button"
              onClick={() => setGlobalWebNotice(null)}
              aria-label="Dismiss global web scan notice"
              className="w-5 h-5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#3A342E] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Featured / Sponsored Study Picks Strip */}
      <FeaturedStudyPicksStrip
        onSearchPick={(pick) => {
          skipNextDebouncedSearchRef.current = true;
          setQuery(pick.searchQuery);
          setActiveCategory(pick.category);
          setSortBy('relevance');
          runSearch(pick.searchQuery, pick.category, languageFilter, searchScope);
        }}
        onOpenStore={onOpenStoreWithBook ? (q) => onOpenStoreWithBook(q || '') : undefined}
      />

      {/* Live Download / Import / PDF Generation Progress Bar */}
      {isAnyTransferActive && importProgress && (
        <div className="p-4 rounded-lg border border-[#B45309]/40 bg-[#F3EFE6] dark:bg-[#201D1A]">
          <div className="flex items-center justify-between text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] mb-2">
            <span>{importProgress.stage}</span>
            <span className="font-mono tabular-nums">{importProgress.percent}%</span>
          </div>
          <div className="w-full h-1.5 bg-[#D6CEBE] dark:bg-[#3A342E] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#B45309] transition-all duration-150"
              style={{ width: `${importProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Non-blocking Background Refresh Indicator while Cached Feed Renders Instantly */}
      {isBackgroundRefreshing && !loading && (
        <div className="px-3.5 py-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A] flex items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309] shrink-0" />
            <span>Showing cached catalog instantly — refreshing live archives in background…</span>
          </span>
        </div>
      )}

      {/* Non-blocking Timed-Out Sources Bar with Retry All Sources (preserves live results) */}
      {!loading && (retryingFailed || failedSources.length > 0) && (
        <div className="px-3.5 py-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <span className="inline-flex items-center gap-2 min-w-0">
            {retryingFailed ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309] shrink-0" />
                <span>Retrying timed-out libraries without clearing live results…</span>
              </>
            ) : (
              <span className="truncate">
                Timed out: {failedSources.join(', ')}
              </span>
            )}
          </span>
          <button
            type="button"
            disabled={retryingFailed || failedSources.length === 0}
            onClick={handleRetryFailedSources}
            className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            Retry All Sources
          </button>
        </div>
      )}

      {/* Loading Skeleton Grid */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3.5"
            >
              <div className="flex gap-3.5">
                <div className="w-[76px] h-[110px] rounded bb-skeleton shrink-0" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="h-3 w-36 rounded bb-skeleton" />
                  <div className="h-4 w-4/5 rounded bb-skeleton" />
                  <div className="h-3 w-1/2 rounded bb-skeleton" />
                  <div className="h-3 w-2/3 rounded bb-skeleton mt-2" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="h-9 rounded bb-skeleton" />
                <div className="h-9 rounded bb-skeleton" />
                <div className="h-9 rounded bb-skeleton" />
                <div className="h-9 rounded bb-skeleton" />
              </div>
            </div>
          ))}
        </div>
      )}

      {error && !loading && (
        <div className="p-4 rounded-lg border border-[#9A3412]/40 bg-[#FEF2F2] dark:bg-[#2D1816] text-sm text-[#9A3412] dark:text-[#FCA5A5] flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => runSearch(query, activeCategory)}
            className="h-[34px] px-3 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry Search
          </button>
        </div>
      )}

      {!loading && !error && displayedResults.length === 0 && (
        <div className="py-14 px-4 text-center border border-[#D6CEBE] dark:border-[#3A342E] rounded-lg bg-[#F3EFE6]/40 dark:bg-[#201D1A] space-y-2.5">
          <p className="font-serif text-lg text-[#1C1917] dark:text-[#F5F2EB]">
            No full editions matched {activeCategory !== 'All Books' ? `“${activeCategory}”` : 'these filters'}
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            Switch language/format/category filter back to All, try another search keyword, or paste a book URL above.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {(searchScope !== 'all' ||
              languageFilter !== 'all' ||
              formatFilter !== 'all' ||
              downloadableOnly ||
              activeAdvancedFilterCount > 0) && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="h-[34px] px-3.5 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium cursor-pointer transition-colors"
              >
                Reset Search Filters
              </button>
            )}
            {activeCategory !== 'All Books' && (
              <button
                type="button"
                onClick={() => handleCategorySelect('All Books')}
                className="h-[34px] px-3.5 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium cursor-pointer transition-colors"
              >
                Search across All Categories
              </button>
            )}
            {query.trim().length >= 2 && !detectedDirectUrl && (
              <button
                type="button"
                disabled={globalWebLoading}
                onClick={() => void handleSearchGlobalWebScans(query)}
                className="h-[34px] px-3.5 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] hover:opacity-90 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {globalWebLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                {globalWebLoading ? 'Scanning Worldwide Libraries…' : 'Search Worldwide Web & Libraries'}
              </button>
            )}
            <button
              type="button"
              onClick={() => runSearch(query, activeCategory)}
              className="h-[34px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry Live Search
            </button>
          </div>
        </div>
      )}

      {/* 2-Column Editorial Book Discovery Cards (Aggregated Parent Titles + Multi-Volume Installment Shelves) */}
      {(() => {
        const renderBookCard = (
          book: WorldBookResult,
          cardCategory: string,
          embedded = false
        ) => {
          const handoffBook = prepareNormalizedBookHandoff(
            book,
            cardCategory,
            enrichedPageCounts[book.id]
          );
          const coverCategory =
            cardCategory === 'All Books'
              ? handoffBook.subjects[0] || 'Public Domain'
              : cardCategory;
          const effPdf = handoffBook.normalized?.pdfUrl || handoffBook.formats.pdf;
          const effEpub = handoffBook.normalized?.epubUrl || handoffBook.formats.epub;
          const effTxt = handoffBook.normalized?.textUrl || handoffBook.formats.txt;
          const isStreamable = Boolean(
            effPdf || effEpub || effTxt || handoffBook.iaIdentifier
          );
          const isImportingThis = importingBookId === handoffBook.id;
          const isDownloadingThis = downloadingFileId === handoffBook.id;
          const isSavingOriginalThis = downloadingOriginalId === handoffBook.id;
          const bookPrimaryUrl =
            effPdf || effEpub || effTxt || handoffBook.previewUrl || '';
          const titleAuthorKey = `${handoffBook.title.trim().toLowerCase()}::${handoffBook.author.trim().toLowerCase()}`;
          const isBookmarked = Boolean(
            savedBookUrls.has(handoffBook.id) ||
              savedBookUrls.has(titleAuthorKey) ||
              (effPdf && savedBookUrls.has(effPdf)) ||
              (effEpub && savedBookUrls.has(effEpub)) ||
              (effTxt && savedBookUrls.has(effTxt)) ||
              (handoffBook.previewUrl && savedBookUrls.has(handoffBook.previewUrl)) ||
              (bookPrimaryUrl && savedBookUrls.has(bookPrimaryUrl))
          );
          const formatSummary = classifyBookFormats(handoffBook);
          const accessSummary = resolveBookAccessInfo(handoffBook);
          const isCopyrightRestricted = !accessSummary.isDownloadable;
          const displayEdition = extractEditionLabel(handoffBook.title, handoffBook.edition);
          const displayPublisher = (handoffBook.publisher || '').trim();
          const originalExtLabel = effPdf
            ? 'PDF'
            : effEpub
            ? 'EPUB'
            : effTxt
            ? 'TXT'
            : 'File';

          const hasInstantScanCopy = Boolean(getCachedScanCopy(handoffBook.id)?.pdfBlob);
          const isLocallyReady = isBookmarked || hasInstantScanCopy;

          return (
            <article
              key={handoffBook.id}
              onMouseEnter={() => prewarmCardQuickAction(handoffBook)}
              onTouchStart={() => prewarmCardQuickAction(handoffBook)}
              onFocus={() => prewarmCardQuickAction(handoffBook)}
              className={
                embedded
                  ? 'flex flex-col justify-between'
                  : 'p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-col justify-between'
              }
            >
              {/* Top Info Section: Cover + Title/Author/Stats + Bookmark Icon */}
              <div className="flex gap-3.5 items-start">
                <div className="w-[76px] h-[110px] shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF] dark:bg-[#2A2622]">
                  <BookCoverImage
                    title={handoffBook.title}
                    author={handoffBook.author}
                    category={coverCategory}
                    coverUrl={handoffBook.coverUrl}
                    iaIdentifier={handoffBook.iaIdentifier}
                    alt={`Cover of ${handoffBook.title}`}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="min-w-0 flex-1 flex flex-col justify-between min-h-[110px]">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                        <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] truncate">
                          {getSourceAndFormatLabel(handoffBook)}
                        </p>
                        {(() => {
                          const volBadge = formatVolumeBadgeLabel(
                            handoffBook.volumeInfo,
                            handoffBook.title,
                            handoffBook.iaIdentifier
                          );
                          return volBadge ? (
                            <span className="px-1.5 py-0.5 rounded bg-[#1C1917]/8 dark:bg-[#F5F2EB]/12 border border-[#D6CEBE] dark:border-[#3A342E] text-[#1C1917] dark:text-[#F5F2EB] text-[10px] font-semibold uppercase tracking-wide shrink-0">
                              {volBadge}
                            </span>
                          ) : null;
                        })()}
                        {handoffBook.partInfo && (
                          <span className="px-1.5 py-0.5 rounded bg-[#EBE6DF]/70 dark:bg-[#2A2622] text-[#57534E] dark:text-[#B8B0A4] text-[10px] font-medium shrink-0">
                            {handoffBook.partInfo}
                          </span>
                        )}
                        {formatSummary.isScanned && (
                          <span
                            title={
                              formatSummary.hasSearchableText
                                ? 'Original scanned book pages with OCR searchable text layer'
                                : 'Original scanned book edition'
                            }
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] text-[#57534E] dark:text-[#D6CFC4] text-[10px] font-medium shrink-0"
                          >
                            <ScanText className="w-2.5 h-2.5 shrink-0" />
                            {formatSummary.hasSearchableText ? 'Scanned · OCR' : 'Scanned Book'}
                          </span>
                        )}
                        {query.trim().length >= 2 &&
                          classifyTitleMatch(handoffBook.title, handoffBook.author, query).matchType ===
                            'exact' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#B45309]/15 text-[#9A3412] dark:text-[#FDBA74] text-[10px] font-semibold uppercase tracking-wide shrink-0">
                              Exact Title
                            </span>
                          )}
                      </div>
                      <button
                        type="button"
                        disabled={isAnyTransferActive}
                        aria-busy={isPending(`bookmark:${handoffBook.id}`)}
                        onClick={() =>
                          void runLocked(`bookmark:${handoffBook.id}`, () =>
                            onBookmarkWorldBook(handoffBook, cardCategory)
                          )
                        }
                        aria-label={`Bookmark ${handoffBook.title}`}
                        title="Save & bookmark to Library"
                        className={`w-7 h-7 rounded border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                          isBookmarked
                            ? 'border-[#B45309] bg-[#FEF3C7]/40 dark:bg-[#2D2016] text-[#B45309]'
                            : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#78716C] dark:text-[#A8A095] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                        }`}
                      >
                        <Bookmark
                          className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`}
                        />
                      </button>
                    </div>

                    <h2 className="font-serif text-[15px] font-bold text-[#1C1917] dark:text-[#F5F2EB] leading-snug line-clamp-2 mt-0.5">
                      {!detectedDirectUrl && (searchScope === 'all' || searchScope === 'title')
                        ? renderHighlightedMatch(book.title, query)
                        : book.title}
                    </h2>

                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate mt-0.5">
                      {!detectedDirectUrl && (searchScope === 'all' || searchScope === 'author')
                        ? renderHighlightedMatch(book.author, query)
                        : book.author}
                      {displayPublisher ? ` · ${displayPublisher}` : ''}
                      {displayEdition ? ` · ${displayEdition}` : ''}
                    </p>
                  </div>

                  {/* Metadata Line: Language · Pages · Year · DL · Star Rating · Legal Access */}
                  <div className="space-y-1 pt-2">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#57534E] dark:text-[#B8B0A4] tabular-nums">
                      <span>
                        {!detectedDirectUrl && (searchScope === 'all' || searchScope === 'language')
                          ? renderHighlightedMatch(resolveLanguageDisplay(book.language), query)
                          : resolveLanguageDisplay(book.language)}
                      </span>
                      {(enrichedPageCounts[book.id] ?? book.pageCount) ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{enrichedPageCounts[book.id] ?? book.pageCount} pages</span>
                        </>
                      ) : null}
                      {book.publishedYear ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{book.publishedYear}</span>
                        </>
                      ) : null}
                      <span aria-hidden="true">·</span>
                      <span>{formatDownloads(book.downloadCount)}</span>
                      {book.rating ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-0.5 text-[#B45309] dark:text-[#FDBA74] font-medium">
                            <Star className="w-3 h-3 fill-current" />
                            {book.rating.toFixed(1)}
                          </span>
                        </>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#78716C] dark:text-[#A8A095]">
                      <span className="inline-flex items-center gap-1 truncate">
                        <ShieldCheck className="w-3 h-3 shrink-0 text-[#B45309] dark:text-[#FDBA74]" />
                        {accessSummary.licenseLabel}
                      </span>
                      {formatSummary.availableFormats.length > 0 && (
                        <span className="font-mono uppercase tracking-wide shrink-0">
                          {[
                            effPdf ? 'PDF' : '',
                            effEpub ? 'EPUB' : '',
                            effTxt ? 'TXT' : '',
                            handoffBook.scanInfo?.ocrAvailable ? 'OCR' : '',
                          ]
                            .filter(Boolean)
                            .join(' / ')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Action Grid: Quick View + Save File + Read/Translate/Listen/1-Click PDF (Copyright Compliant) */}
              <div className="space-y-2 mt-3.5">
                {(() => {
                  const activePctNum =
                    importProgress &&
                    importProgress.percent > 0 &&
                    importProgress.percent <= 100
                      ? importProgress.percent
                      : 0;
                  const activePct =
                    activePctNum > 0 && activePctNum < 100
                      ? ` ${activePctNum}%`
                      : '';
                  const warmQuickView = () => {
                    prewarmCardQuickAction(handoffBook);
                    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
                      void fetchQuickViewPreview(handoffBook).catch(() => {});
                    }
                  };
                  if (isCopyrightRestricted) {
                    const legalUrl = accessSummary.legalAccessUrl || handoffBook.previewUrl;
                    return (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isAnyTransferActive}
                          aria-busy={scanLoadingBookId === handoffBook.id}
                          onMouseEnter={warmQuickView}
                          onTouchStart={warmQuickView}
                          onClick={() =>
                            void runLocked(
                              `quickview:${handoffBook.id}`,
                              () => onOpenScanCopy(handoffBook, cardCategory),
                              { cooldownMs: 250 }
                            )
                          }
                          title="Quick View: inspect legal summary & edition metadata"
                          className="relative overflow-hidden h-[36px] px-2.5 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          {scanLoadingBookId === handoffBook.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                          )}
                          {scanLoadingBookId === handoffBook.id ? 'Loading…' : 'Quick View'}
                        </button>
                        {legalUrl ? (
                          <a
                            href={legalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Copyright-protected edition — open authorized preview at publisher/library"
                            className="h-[36px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            <Globe className="w-3.5 h-3.5 shrink-0" />
                            Legal Preview Only
                          </a>
                        ) : (
                          <span className="h-[36px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#161412] text-[#78716C] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
                            Rights Protected
                          </span>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isAnyTransferActive}
                        aria-busy={scanLoadingBookId === handoffBook.id}
                        onMouseEnter={warmQuickView}
                        onTouchStart={warmQuickView}
                        onClick={() =>
                          void runLocked(
                            `quickview:${handoffBook.id}`,
                            () => onOpenScanCopy(handoffBook, cardCategory),
                            { cooldownMs: 250 }
                          )
                        }
                        title="Quick View: instant summary, table of contents & opening pages before downloading"
                        className="relative overflow-hidden h-[36px] px-2.5 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        {scanLoadingBookId === handoffBook.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {scanLoadingBookId === handoffBook.id ? 'Loading…' : 'Quick View'}
                      </button>

                      <button
                        type="button"
                        disabled={isAnyTransferActive}
                        aria-busy={isSavingOriginalThis}
                        onClick={() =>
                          void runLocked(
                            `save-menu:${handoffBook.id}`,
                            () => onOpenSaveFileMenu(handoffBook, cardCategory),
                            { cooldownMs: 250 }
                          )
                        }
                        title="Save original PDF or translate & export in 115+ languages"
                        className="relative overflow-hidden h-[36px] px-2.5 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        {isSavingOriginalThis && activePctNum > 0 && (
                          <span
                            aria-hidden="true"
                            className="absolute inset-y-0 left-0 bg-white/20 transition-all duration-200 pointer-events-none"
                            style={{ width: `${activePctNum}%` }}
                          />
                        )}
                        {isSavingOriginalThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                        ) : (
                          <Download className="w-3.5 h-3.5 shrink-0 relative z-10" />
                        )}
                        <span className="relative z-10">
                          {isSavingOriginalThis
                            ? `Saving${activePct || '…'}`
                            : `Save File (${originalExtLabel === 'File' ? 'PDF' : originalExtLabel})`}
                        </span>
                      </button>

                      {isStreamable ? (
                        <>
                          <button
                            type="button"
                            disabled={isAnyTransferActive}
                            aria-busy={isImportingThis && importingActionMode === 'read'}
                            onClick={() =>
                              void runLocked(`read:${handoffBook.id}`, () =>
                                onImportWorldBook(handoffBook, cardCategory, 'read')
                              )
                            }
                            title={
                              isImportingThis && importingActionMode === 'read' && importProgress?.stage
                                ? importProgress.stage
                                : isLocallyReady
                                ? 'Instant Open — cached locally for zero-wait reading'
                                : 'Open & Read Offline without OCR delay'
                            }
                            className="relative overflow-hidden h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isImportingThis && importingActionMode === 'read' && activePctNum > 0 && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 bg-[#B45309]/15 dark:bg-[#B45309]/25 transition-all duration-200 pointer-events-none"
                                style={{ width: `${activePctNum}%` }}
                              />
                            )}
                            {isImportingThis && importingActionMode === 'read' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                            ) : (
                              <BookOpen className="w-3.5 h-3.5 shrink-0 relative z-10" />
                            )}
                            <span className="relative z-10">
                              {isImportingThis && importingActionMode === 'read'
                                ? `Opening${activePct || '…'}`
                                : isLocallyReady
                                ? 'Instant Read'
                                : 'Read Online'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isAnyTransferActive}
                            aria-busy={isImportingThis && importingActionMode === 'translate'}
                            onClick={() =>
                              void runLocked(`translate:${handoffBook.id}`, () =>
                                onImportWorldBook(handoffBook, cardCategory, 'translate')
                              )
                            }
                            title={
                              isImportingThis && importingActionMode === 'translate' && importProgress?.stage
                                ? importProgress.stage
                                : `Open Synchronized Dual View translated into ${targetLangLabel}`
                            }
                            className="relative overflow-hidden h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isImportingThis && importingActionMode === 'translate' && activePctNum > 0 && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 bg-[#B45309]/15 dark:bg-[#B45309]/25 transition-all duration-200 pointer-events-none"
                                style={{ width: `${activePctNum}%` }}
                              />
                            )}
                            {isImportingThis && importingActionMode === 'translate' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                            ) : (
                              <Languages className="w-3.5 h-3.5 text-[#B45309] shrink-0 relative z-10" />
                            )}
                            <span className="relative z-10">
                              {isImportingThis && importingActionMode === 'translate'
                                ? `Preparing${activePct || '…'}`
                                : 'Translate & Read'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isAnyTransferActive}
                            aria-busy={isImportingThis && importingActionMode === 'listen'}
                            onClick={() =>
                              void runLocked(`listen:${handoffBook.id}`, () =>
                                onImportWorldBook(handoffBook, cardCategory, 'listen')
                              )
                            }
                            title={
                              isImportingThis && importingActionMode === 'listen' && importProgress?.stage
                                ? importProgress.stage
                                : 'Continuous Audiobook Studio with background & screen-off playback'
                            }
                            className="relative overflow-hidden h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isImportingThis && importingActionMode === 'listen' && activePctNum > 0 && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 bg-[#B45309]/15 dark:bg-[#B45309]/25 transition-all duration-200 pointer-events-none"
                                style={{ width: `${activePctNum}%` }}
                              />
                            )}
                            {isImportingThis && importingActionMode === 'listen' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                            ) : (
                              <Headphones className="w-3.5 h-3.5 shrink-0 relative z-10" />
                            )}
                            <span className="relative z-10">
                              {isImportingThis && importingActionMode === 'listen'
                                ? `Starting${activePct || '…'}`
                                : 'Listen Now'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isAnyTransferActive}
                            aria-busy={isDownloadingThis}
                            onClick={() =>
                              void runLocked(`pdf:${handoffBook.id}`, () =>
                                onDownloadWorldBookFile(handoffBook)
                              )
                            }
                            title={
                              hasInstantScanCopy
                                ? 'Instant PDF Download — already verified in memory (0ms)'
                                : '1-Click full PDF download with HTTP range resume & local cache'
                            }
                            className="relative overflow-hidden h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isDownloadingThis && activePctNum > 0 && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 bg-[#B45309]/15 dark:bg-[#B45309]/25 transition-all duration-200 pointer-events-none"
                                style={{ width: `${activePctNum}%` }}
                              />
                            )}
                            {isDownloadingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                            ) : (
                              <Download className="w-3.5 h-3.5 shrink-0 relative z-10" />
                            )}
                            <span className="relative z-10">
                              {isDownloadingThis
                                ? `Downloading${activePct || '…'}`
                                : hasInstantScanCopy
                                ? 'Instant PDF'
                                : '1-Click PDF'}
                            </span>
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isAnyTransferActive}
                            aria-busy={isDownloadingThis}
                            onClick={() =>
                              void runLocked(`pdf:${handoffBook.id}`, () =>
                                onDownloadWorldBookFile(handoffBook)
                              )
                            }
                            className="relative overflow-hidden h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isDownloadingThis && activePctNum > 0 && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 bg-[#B45309]/15 dark:bg-[#B45309]/25 transition-all duration-200 pointer-events-none"
                                style={{ width: `${activePctNum}%` }}
                              />
                            )}
                            {isDownloadingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                            ) : (
                              <Download className="w-3.5 h-3.5 shrink-0 relative z-10" />
                            )}
                            <span className="relative z-10">
                              {isDownloadingThis
                                ? `Downloading${activePct || '…'}`
                                : hasInstantScanCopy
                                ? 'Instant PDF'
                                : '1-Click PDF'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isAnyTransferActive}
                            aria-busy={isImportingThis && importingActionMode === 'read'}
                            onClick={() =>
                              void runLocked(`read:${handoffBook.id}`, () =>
                                onImportWorldBook(handoffBook, cardCategory, 'read')
                              )
                            }
                            className="relative overflow-hidden h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isImportingThis && importingActionMode === 'read' && activePctNum > 0 && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 bg-[#B45309]/15 dark:bg-[#B45309]/25 transition-all duration-200 pointer-events-none"
                                style={{ width: `${activePctNum}%` }}
                              />
                            )}
                            {isImportingThis && importingActionMode === 'read' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 relative z-10" />
                            ) : (
                              <BookOpen className="w-3.5 h-3.5 shrink-0 relative z-10" />
                            )}
                            <span className="relative z-10">
                              {isImportingThis && importingActionMode === 'read'
                                ? `Opening${activePct || '…'}`
                                : isLocallyReady
                                ? 'Instant Read'
                                : 'Open Edition'}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  );
                })()}
                {onOpenStoreWithBook && (
                  <button
                    type="button"
                    onClick={() => onOpenStoreWithBook(handoffBook.title)}
                    className="w-full h-[30px] px-2.5 rounded-md border border-dashed border-[#D6CEBE] dark:border-[#3A342E] hover:border-[#1D4ED8]/50 hover:bg-[#1D4ED8]/5 text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <ShoppingBag className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Compare Print Prices / Buy Physical Copy</span>
                  </button>
                )}
              </div>
            </article>
          );
        };

        const renderAggregatedGroupCard = (
          group: AggregatedBookGroup,
          cardCategory: string
        ) => {
          if (!group.isMultiVolume) {
            return renderBookCard(group.primaryBook, cardCategory);
          }

          const activeInstallment =
            group.installments.find((b) => b.id === selectedVolumeByGroup[group.groupKey]) ||
            group.primaryBook;

          const hasVolumeParts = group.installments.some((inst) =>
            Boolean(extractNormalizedVolumeKey(inst.title, inst.volumeInfo, inst.iaIdentifier))
          );
          const distinctEditionsCount = new Set(
            group.installments
              .map((inst) => extractNormalizedEditionKey(inst.title, inst.edition))
              .filter(Boolean)
          ).size;
          const distinctLangsCount = new Set(
            group.installments.map((inst) => normalizeWorldLanguageCode(inst.language || 'en') || 'en')
          ).size;
          const groupKindLabel =
            hasVolumeParts && (distinctEditionsCount > 1 || distinctLangsCount > 1)
              ? `${group.installments.length} Volumes, Parts & Editions`
              : !hasVolumeParts && (distinctEditionsCount > 0 || distinctLangsCount > 1)
              ? `${group.installments.length} Editions & Translations`
              : `${group.installments.length} Volumes & Parts`;

          return (
            <section
              key={`group:${group.groupKey}`}
              data-parent-series={group.parentTitle}
              className="md:col-span-2 p-4 rounded-lg border border-[#B45309]/45 dark:border-[#78350F] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3.5"
            >
              {/* Parent Series Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E5DEC9] dark:border-[#3A342E]">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-0.5">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#9A3412]/12 border border-[#9A3412]/25 text-[#9A3412] dark:text-[#FDBA74] text-[10px] font-semibold uppercase tracking-wide">
                      <Layers className="w-3 h-3 shrink-0" />
                      {groupKindLabel}
                    </span>
                    <span className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] truncate">
                      {group.author} · {formatDownloads(group.totalDownloads)}
                    </span>
                  </div>
                  <h2 className="font-serif text-base sm:text-[17px] font-bold text-[#1C1917] dark:text-[#F5F2EB] leading-snug">
                    {!detectedDirectUrl && (searchScope === 'all' || searchScope === 'title')
                      ? renderHighlightedMatch(group.parentTitle, query)
                      : group.parentTitle}
                  </h2>
                </div>
              </div>

              {/* Active Selected Volume / Part Card */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-6">
                  {renderBookCard(activeInstallment, cardCategory, true)}
                </div>

                {/* All Related Installments Together */}
                <div className="lg:col-span-6 rounded-md border border-[#E5DEC9] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412]/80 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#B8B0A4]">
                      All Related Installments ({group.installments.length})
                    </span>
                    <span className="text-[10px] text-[#78716C] dark:text-[#A8A095]">
                      Select any volume, part or edition
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                    {group.installments.map((inst, idx) => {
                      const isSelected = inst.id === activeInstallment.id;
                      const instHandoff = prepareNormalizedBookHandoff(
                        inst,
                        cardCategory,
                        enrichedPageCounts[inst.id]
                      );
                      const instVolKey = extractNormalizedVolumeKey(
                        inst.title,
                        inst.volumeInfo,
                        inst.iaIdentifier
                      );
                      const instEdition = extractEditionLabel(inst.title, inst.edition);
                      const instLangCode = normalizeWorldLanguageCode(inst.language || 'en');
                      const instLangMeta = findWorldLanguage(instLangCode);
                      const instLangDisplay =
                        distinctLangsCount > 1
                          ? instLangMeta?.shortLabel || instLangMeta?.name || instLangCode.toUpperCase()
                          : '';
                      const instBadge =
                        formatVolumeBadgeLabel(
                          inst.volumeInfo,
                          inst.title,
                          inst.iaIdentifier
                        ) ||
                        instEdition ||
                        (idx === 0 && !instVolKey ? 'Complete' : `Edition ${idx + 1}`);
                      const instFmt = classifyBookFormats(instHandoff);
                      const instAccess = resolveBookAccessInfo(instHandoff);
                      const instHasPdf = Boolean(
                        instHandoff.normalized?.pdfUrl ||
                          instHandoff.formats.pdf ||
                          instHandoff.iaIdentifier
                      );
                      const instPages = enrichedPageCounts[inst.id] ?? inst.pageCount;

                      return (
                        <div
                          key={inst.id}
                          className={`rounded border px-2.5 py-2 transition-colors flex items-center justify-between gap-2 ${
                            isSelected
                              ? 'border-[#9A3412] bg-[#FEF3C7]/45 dark:bg-[#2D2016]'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:border-[#B45309]/60'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedVolumeByGroup((prev) => ({
                                ...prev,
                                [group.groupKey]: inst.id,
                              }))
                            }
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                                  isSelected
                                    ? 'bg-[#9A3412] text-[#FBF9F5]'
                                    : 'bg-[#1C1917]/8 dark:bg-[#F5F2EB]/12 text-[#1C1917] dark:text-[#F5F2EB]'
                                }`}
                              >
                                {instBadge}
                              </span>
                              <span className="text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                                {inst.title}
                              </span>
                            </div>
                            <div className="flex items-center flex-wrap gap-1.5 text-[10px] text-[#78716C] dark:text-[#A8A095] mt-0.5 tabular-nums">
                              <span>
                                {!instAccess.isDownloadable
                                  ? 'Preview'
                                  : instHasPdf
                                  ? instFmt.isScanned && instFmt.hasSearchableText
                                    ? 'PDF · OCR'
                                    : 'PDF'
                                  : instHandoff.formats.epub
                                  ? 'EPUB'
                                  : 'TXT'}
                              </span>
                              {instVolKey && instEdition ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate max-w-[110px]">{instEdition}</span>
                                </>
                              ) : null}
                              {instLangDisplay ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{instLangDisplay}</span>
                                </>
                              ) : null}
                              {inst.publishedYear ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{inst.publishedYear}</span>
                                </>
                              ) : null}
                              {instPages ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{instPages}p</span>
                                </>
                              ) : null}
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {instAccess.isDownloadable ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isAnyTransferActive}
                                  title={`Open ${instBadge}`}
                                  onClick={() =>
                                    void runLocked(`read:${instHandoff.id}`, () =>
                                      onImportWorldBook(instHandoff, cardCategory, 'read')
                                    )
                                  }
                                  className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-50 text-[10px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                                >
                                  Read
                                </button>
                                <button
                                  type="button"
                                  disabled={isAnyTransferActive}
                                  title={`Download PDF (${instBadge})`}
                                  onClick={() =>
                                    void runLocked(`pdf:${instHandoff.id}`, () =>
                                      onDownloadWorldBookFile(instHandoff)
                                    )
                                  }
                                  className="h-[26px] w-[26px] rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#E5DEC9] disabled:opacity-50 flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                                >
                                  <Download className="w-3 h-3" />
                                </button>
                              </>
                            ) : instAccess.legalAccessUrl || instHandoff.previewUrl ? (
                              <a
                                href={instAccess.legalAccessUrl || instHandoff.previewUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#EBE6DF] text-[10px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center"
                              >
                                Preview
                              </a>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          );
        };

        return (
          <ErrorBoundary
            scope="World Books Catalog"
            compact
            resetKeys={[query, activeCategory, languageFilter, safePage, results.length]}
          >
            {!loading && aggregatedGroups.length > 0 && (
              <div ref={catalogTopRef} className="space-y-5 scroll-mt-4">
                {effectivePrimaryGenre !== 'All Books' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[#D6CEBE]/70 dark:border-[#3A342E]">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                        Primary Genre Results
                      </p>
                      <h2 className="font-serif text-lg sm:text-xl font-bold text-[#1C1917] dark:text-[#F5F2EB]">
                        {effectivePrimaryGenre}
                      </h2>
                    </div>
                    <span className="text-xs text-[#57534E] dark:text-[#B8B0A4] tabular-nums">
                      {aggregatedGroups.length} verified{' '}
                      {aggregatedGroups.length === 1 ? 'title' : 'titles'} (
                      {displayedResults.length} editions)
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {paginatedGroups.map((group) =>
                    renderAggregatedGroupCard(group, effectivePrimaryGenre)
                  )}
                </div>

                <CatalogPagination
                  currentPage={safePage}
                  totalItems={aggregatedGroups.length}
                  pageSize={pageSize}
                  onPageChange={handlePageChange}
                  onPageSizeChange={(nextSize) => {
                    setStreamedExtraCount(0);
                    setPageSize(nextSize);
                    setCurrentPage(1);
                  }}
                  itemLabel="titles"
                />

                {(hasMoreUpstream || loadMoreError) && (
                  <div
                    ref={loadMoreSentinelRef}
                    className="flex flex-col items-center gap-2 pt-1"
                  >
                    {loadMoreError && (
                      <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{loadMoreError}</p>
                    )}
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={handleLoadMoreBooks}
                      className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Fetching more live books…
                        </>
                      ) : (
                        <>Load More Books from Live Archives (Batch {upstreamPage + 1})</>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Secondary General Popular & Recommended Discovery Section */}
            {!loading &&
              effectivePrimaryGenre !== 'All Books' &&
              (recommendedLoading || displayedRecommendedResults.length > 0) && (
                <section
                  aria-label="Popular and recommended books beyond primary genre"
                  className="pt-6 mt-4 border-t border-[#D6CEBE] dark:border-[#3A342E] space-y-4"
                >
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#78716C] dark:text-[#A8A095]">
                        Continuous Discovery · Beyond {effectivePrimaryGenre}
                      </p>
                      <h2 className="font-serif text-lg sm:text-xl font-bold text-[#1C1917] dark:text-[#F5F2EB]">
                        Popular &amp; Recommended Books Across All Categories
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCategorySelect('All Books')}
                      className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
                    >
                      Browse All Categories
                    </button>
                  </div>

                  {recommendedLoading && displayedRecommendedResults.length === 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
                      {[0, 1].map((idx) => (
                        <div
                          key={idx}
                          className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3"
                        >
                          <div className="flex gap-3.5">
                            <div className="w-[76px] h-[110px] rounded bb-skeleton shrink-0" />
                            <div className="flex-1 space-y-2 py-1">
                              <div className="h-3 w-32 rounded bb-skeleton" />
                              <div className="h-4 w-3/4 rounded bb-skeleton" />
                              <div className="h-3 w-1/2 rounded bb-skeleton" />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="h-9 rounded bb-skeleton" />
                            <div className="h-9 rounded bb-skeleton" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {aggregatedRecommendedGroups.map((group) =>
                        renderAggregatedGroupCard(
                          group,
                          group.primaryBook.subjects[0] || 'All Books'
                        )
                      )}
                    </div>
                  )}
                </section>
              )}
          </ErrorBoundary>
        );
      })()}

      <AdSlot
        isProUser={Boolean(isProUser)}
        placement="world_grid_bottom"
        slotId="world-catalog-bottom"
        onUpgradeClick={onOpenProModal}
      />
    </section>
  );
};
