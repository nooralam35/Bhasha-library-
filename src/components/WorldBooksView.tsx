import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Globe,
  Headphones,
  Languages,
  LayoutGrid,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { findWorldLanguage, normalizeWorldLanguageCode, WORLD_LANGUAGES } from '../data/languages';
import { extractWorldResultMetadata } from '../services/documentMetadata';
import {
  classifyTitleMatch,
  computeCategoryScore,
  matchesBookFilterQuery,
  normalizeSearchText,
  scoreWorldBookRelevance,
  type BookSearchScope,
} from '../services/searchRelevance';
import {
  fetchBookTitleSuggestions,
  prewarmWorldBookFormats,
  searchWorldBooks,
  type BookTitleSuggestion,
  type FederatedSearchResponse,
} from '../services/worldBooks';
import {
  WORLD_BOOK_CATEGORIES,
  WORLD_BOOK_GENRE_GROUPS,
  type WorldBookResult,
} from '../types';
import { BookCoverImage } from './BookCoverImage';
import { CatalogPagination } from './CatalogPagination';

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
}) => {
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('All Books');
  const [activeGenreGroup, setActiveGenreGroup] = useState('all');
  const [genreSearch, setGenreSearch] = useState('');
  const [showAll40, setShowAll40] = useState(false);

  const [languageFilter, setLanguageFilter] = useState('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [downloadableOnly, setDownloadableOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const [instantFilterQuery, setInstantFilterQuery] = useState('');
  const [instantFilterScope, setInstantFilterScope] = useState<BookSearchScope>('all');

  const [directUrl, setDirectUrl] = useState('');

  const [results, setResults] = useState<WorldBookResult[]>([]);
  const [sourceCounts, setSourceCounts] = useState<FederatedSearchResponse['sourceCounts']>({
    archive: 0,
    openLibrary: 0,
    gutenberg: 0,
    arxiv: 0,
    oapen: 0,
    standardEbooks: 0,
    googleBooks: 0,
    wikisource: 0,
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [upstreamPage, setUpstreamPage] = useState(1);
  const [hasMoreUpstream, setHasMoreUpstream] = useState(false);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [enrichedPageCounts, setEnrichedPageCounts] = useState<Record<string, number>>({});
  const probedIdsRef = useRef<Set<string>>(new Set());

  // Real-time auto-suggestion state
  const [suggestions, setSuggestions] = useState<BookTitleSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const abortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextSuggestRef = useRef(false);
  const catScrollRef = useRef<HTMLDivElement | null>(null);
  const catalogTopRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const didMountRef = useRef(false);

  const isAnyTransferActive = Boolean(
    importingBookId || downloadingFileId || downloadingOriginalId
  );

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

  const runSearch = async (searchText: string, category: string, lang = languageFilter) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLoadMoreError(null);
    setUpstreamPage(1);
    setCurrentPage(1);

    try {
      const response = await searchWorldBooks(searchText, category, controller.signal, 1, lang);
      if (controller.signal.aborted) return;
      setResults(response.results);
      setSourceCounts(response.sourceCounts);
      setFailedSources(response.failedSources || []);
      setHasMoreUpstream(Boolean(response.hasMore));
      setUpstreamPage(response.page || 1);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setFailedSources([]);
      setHasMoreUpstream(false);
      setError(err instanceof Error ? err.message : 'Unable to query global archives.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  };

  const handleLoadMoreBooks = async () => {
    if (loading || loadingMore || !hasMoreUpstream) return;
    const nextPage = upstreamPage + 1;
    const controller = new AbortController();
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const response = await searchWorldBooks(
        query,
        activeCategory,
        controller.signal,
        nextPage,
        languageFilter
      );
      let addedCount = 0;
      setResults((prev) => {
        const seenIds = new Set(prev.map((b) => b.id));
        const seenTitleAuthor = new Set(
          prev.map((b) => `${normalizeSearchText(b.title)}::${normalizeSearchText(b.author)}`)
        );
        const uniqueAdditions = response.results.filter((item) => {
          const taKey = `${normalizeSearchText(item.title)}::${normalizeSearchText(item.author)}`;
          if (seenIds.has(item.id) || seenTitleAuthor.has(taKey)) return false;
          seenIds.add(item.id);
          seenTitleAuthor.add(taKey);
          return true;
        });
        addedCount = uniqueAdditions.length;
        return [...prev, ...uniqueAdditions];
      });
      setSourceCounts((prev) => ({
        archive: prev.archive + (response.sourceCounts.archive || 0),
        openLibrary: prev.openLibrary + (response.sourceCounts.openLibrary || 0),
        gutenberg: prev.gutenberg + (response.sourceCounts.gutenberg || 0),
        arxiv: prev.arxiv + (response.sourceCounts.arxiv || 0),
        oapen: prev.oapen + (response.sourceCounts.oapen || 0),
        standardEbooks: prev.standardEbooks + (response.sourceCounts.standardEbooks || 0),
        googleBooks: prev.googleBooks + (response.sourceCounts.googleBooks || 0),
        wikisource: prev.wikisource + (response.sourceCounts.wikisource || 0),
      }));
      setUpstreamPage(nextPage);
      setHasMoreUpstream(Boolean(response.hasMore) && addedCount > 0);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setLoadMoreError(
        err instanceof Error ? err.message : 'Unable to fetch the next batch of books.'
      );
    } finally {
      setLoadingMore(false);
    }
  };

  // Initial, category, and language change search
  useEffect(() => {
    runSearch(query, activeCategory, languageFilter);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, languageFilter]);

  // Fast real-time title auto-suggestions while typing
  useEffect(() => {
    if (skipNextSuggestRef.current) {
      skipNextSuggestRef.current = false;
      return;
    }
    suggestAbortRef.current?.abort();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSuggestLoading(false);
      setActiveSuggestionIdx(-1);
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
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, activeCategory, languageFilter]);

  // Smart debounced live search as user types (skip initial mount)
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length === 1) return;
    const timer = window.setTimeout(() => {
      runSearch(trimmed, activeCategory, languageFilter);
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const handleSelectSuggestion = (item: BookTitleSuggestion) => {
    skipNextSuggestRef.current = true;
    suggestAbortRef.current?.abort();
    setQuery(item.title);
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setSortBy('relevance');
    runSearch(item.title, activeCategory, languageFilter);
  };

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setSortBy('relevance');
    runSearch(query, activeCategory, languageFilter);
  };

  const handlePopularClick = (term: string) => {
    skipNextSuggestRef.current = true;
    setQuery(term);
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setSortBy('relevance');
    runSearch(term, activeCategory, languageFilter);
  };

  const handleDirectUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = directUrl.trim();
    if (!trimmed || isAnyTransferActive) return;
    await onImportFromUrl(trimmed);
  };

  const scrollCategoryStrip = (direction: 'left' | 'right') => {
    if (!catScrollRef.current) return;
    const delta = direction === 'left' ? -240 : 240;
    catScrollRef.current.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const visibleGenreTags = useMemo(() => {
    const groupObj =
      WORLD_BOOK_GENRE_GROUPS.find((g) => g.id === activeGenreGroup) || WORLD_BOOK_GENRE_GROUPS[0];
    let tags = groupObj.categories;
    const filterTxt = genreSearch.trim().toLowerCase();
    if (filterTxt) {
      tags = WORLD_BOOK_CATEGORIES.filter((c) => c.toLowerCase().includes(filterTxt));
    }
    if (!showAll40 && !filterTxt && activeGenreGroup === 'all') {
      return tags.slice(0, 16);
    }
    return tags;
  }, [activeGenreGroup, genreSearch, showAll40]);

  const hiddenGenreCount = Math.max(0, WORLD_BOOK_CATEGORIES.length - 16);

  const displayedResults = useMemo(() => {
    const normFilterLang =
      languageFilter !== 'all' ? normalizeWorldLanguageCode(languageFilter) : 'all';
    const baseFiltered = results.filter((book) => {
      if (downloadableOnly) {
        if (!book.formats.pdf && !book.formats.epub && !book.formats.txt && !book.iaIdentifier) {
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
      if (
        !matchesBookFilterQuery(
          {
            title: book.title,
            author: book.author,
            language: book.language,
            subjects: book.subjects,
          },
          instantFilterQuery,
          instantFilterScope
        )
      ) {
        return false;
      }
      return true;
    });

    // Enforce category filtering when a specific category is active
    const filtered =
      activeCategory !== 'All Books'
        ? baseFiltered.filter((book) => computeCategoryScore(book, activeCategory).matches)
        : baseFiltered;

    const effectiveRelevanceQuery = instantFilterQuery.trim() || query;
    return [...filtered].sort((a, b) => {
      if (sortBy === 'relevance') {
        const relDiff =
          scoreWorldBookRelevance(b, effectiveRelevanceQuery, activeCategory) -
          scoreWorldBookRelevance(a, effectiveRelevanceQuery, activeCategory);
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
    sortBy,
    query,
    activeCategory,
    instantFilterQuery,
    instantFilterScope,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    query,
    activeCategory,
    languageFilter,
    formatFilter,
    downloadableOnly,
    sortBy,
    instantFilterQuery,
    instantFilterScope,
  ]);

  const totalPages = Math.max(1, Math.ceil(displayedResults.length / Math.max(1, pageSize)));
  const safePage = Math.max(1, Math.min(currentPage, totalPages));

  const paginatedResults = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return displayedResults.slice(start, start + pageSize);
  }, [displayedResults, safePage, pageSize]);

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
    setCurrentPage(clamped);
    catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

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

      {/* Editorial Discovery Hero Header matching screenshot */}
      <div className="space-y-3">
        <p className="text-[11px] uppercase tracking-[0.14em] font-medium text-[#78716C] dark:text-[#A8A095]">
          World Books Search Engine · Full Books · 40 Categories
        </p>

        <h1 className="font-serif text-2xl sm:text-4xl font-bold tracking-tight text-[#1C1917] dark:text-[#F5F2EB] leading-tight">
          World Books &amp; Full PDF Discovery Hub
        </h1>

        <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] max-w-3xl leading-relaxed">
          Search full books with covers across Gutendex (Project Gutenberg), Open Library, Internet
          Archive, OAPEN/DOAB, arXiv Open, Standard Ebooks, and Google Books. Every result opens
          directly for online reading, {targetLangLabel} translation, audiobook narration,
          bookmarking, and instant 1-click PDF/file download (up to 150 MB).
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
        </div>
      </div>

      {/* Search Bar Row with Real-Time Title Auto-Suggestions & Category Filter */}
      <form onSubmit={handleSubmitSearch} className="flex flex-col sm:flex-row gap-2.5">
        <div ref={searchContainerRef} className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#78716C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={suggestionsOpen && query.trim().length >= 2}
            aria-controls="world-book-suggestions"
            aria-activedescendant={
              activeSuggestionIdx >= 0 ? `world-suggest-opt-${activeSuggestionIdx}` : undefined
            }
            value={query}
            onFocus={() => {
              if (query.trim().length >= 2) {
                setSuggestionsOpen(true);
              }
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim().length >= 2) {
                setSuggestionsOpen(true);
              } else {
                setSuggestionsOpen(false);
              }
            }}
            onKeyDown={(e) => {
              if (!suggestionsOpen || suggestions.length === 0) {
                if (e.key === 'Escape') setSuggestionsOpen(false);
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveSuggestionIdx((prev) =>
                  prev < suggestions.length - 1 ? prev + 1 : 0
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveSuggestionIdx((prev) =>
                  prev > 0 ? prev - 1 : suggestions.length - 1
                );
              } else if (e.key === 'Enter' && activeSuggestionIdx >= 0) {
                const chosen = suggestions[activeSuggestionIdx];
                if (chosen) {
                  e.preventDefault();
                  handleSelectSuggestion(chosen);
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSuggestionsOpen(false);
                setActiveSuggestionIdx(-1);
              }
            }}
            placeholder="Search by book title, author, topic, or ISBN (e.g. Python, Physics, Pride and Prejudice)..."
            className="w-full h-[44px] pl-10 pr-14 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-sm text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
          />

          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
            {suggestLoading && (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309]" />
            )}
            {query.length > 0 && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => {
                  setQuery('');
                  setSuggestions([]);
                  setSuggestionsOpen(false);
                  setActiveSuggestionIdx(-1);
                  searchInputRef.current?.focus();
                }}
                className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {suggestionsOpen && query.trim().length >= 2 && (
            <div
              id="world-book-suggestions"
              role="listbox"
              aria-label="Suggested matching book titles"
              className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] shadow-xl overflow-hidden"
            >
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
                <ul className="max-h-80 overflow-y-auto divide-y divide-[#EBE6DF]/70 dark:divide-[#2E2924]">
                  {suggestions.map((item, idx) => {
                    const isFocused = idx === activeSuggestionIdx;
                    return (
                      <li
                        key={item.id}
                        id={`world-suggest-opt-${idx}`}
                        role="option"
                        aria-selected={isFocused}
                        onMouseEnter={() => setActiveSuggestionIdx(idx)}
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
            </div>
          )}
        </div>

        <select
          aria-label="Filter search by category"
          value={activeCategory}
          onChange={(e) => setActiveCategory(e.target.value)}
          className="h-[44px] sm:max-w-[195px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30 cursor-pointer shrink-0"
        >
          {WORLD_BOOK_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'All Books' ? 'All Categories' : cat}
            </option>
          ))}
        </select>

        <button
          type="submit"
          disabled={loading}
          className="h-[44px] px-5 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-60 text-[#FBF9F5] text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          {loading ? 'Searching…' : 'Search Books'}
        </button>
      </form>

      {/* Always-Visible Any-Website Direct Book URL Fetcher */}
      <form
        onSubmit={handleDirectUrlSubmit}
        className="flex flex-col sm:flex-row gap-2 p-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A]/80"
      >
        <div className="relative flex-1 min-w-0">
          <Globe className="w-4 h-4 text-[#9A3412] dark:text-[#FDBA74] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="url"
            value={directUrl}
            onChange={(e) => setDirectUrl(e.target.value)}
            placeholder="Paste any website book URL (.pdf, .epub, .txt, or article) for 1-click full book download & read (up to 150 MB)..."
            className="w-full h-[38px] pl-9 pr-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs sm:text-sm text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30"
          />
        </div>
        <button
          type="submit"
          disabled={!directUrl.trim() || isAnyTransferActive}
          className="h-[38px] px-4 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          {importingBookId === 'direct-url' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          1-Click Fetch &amp; Read URL
        </button>
      </form>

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

      {/* Primary Underline Category Bar matching screenshot */}
      <div className="flex items-center gap-1.5 border-b border-[#D6CEBE] dark:border-[#3A342E] pb-1">
        <button
          type="button"
          onClick={() => scrollCategoryStrip('left')}
          aria-label="Scroll categories left"
          className="w-7 h-8 flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] shrink-0 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div
          ref={catScrollRef}
          className="flex-1 flex items-center gap-5 overflow-x-auto no-scrollbar"
        >
          {WORLD_BOOK_CATEGORIES.slice(0, 14).map((cat) => {
            const active = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`pb-2 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1C1917] dark:border-[#F5F2EB] text-[#1C1917] dark:text-[#F5F2EB]'
                    : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => scrollCategoryStrip('right')}
          aria-label="Scroll categories right"
          className="w-7 h-8 flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] shrink-0 cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveGenreGroup('all');
            setShowAll40((v) => !v);
          }}
          className={`h-[32px] px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            showAll40
              ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5] dark:border-[#F5F2EB] dark:bg-[#F5F2EB] dark:text-[#161412]'
              : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#F3EFE6]'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          All 40
        </button>
      </div>

      {/* Genres Filter Container matching screenshot */}
      <div className="p-3.5 sm:p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EBE6DF] dark:border-[#322D28]">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider uppercase text-[#78716C] dark:text-[#A8A095] shrink-0">
              <Tag className="w-3 h-3" />
              Genres
            </span>

            {WORLD_BOOK_GENRE_GROUPS.map((group) => {
              const active = activeGenreGroup === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setActiveGenreGroup(group.id)}
                  className={`h-[28px] px-2.5 rounded text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                      : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  {group.label}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-48 shrink-0">
            <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={genreSearch}
              onChange={(e) => setGenreSearch(e.target.value)}
              placeholder="Filter genre tags..."
              className="w-full h-[30px] pl-8 pr-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-1 focus:ring-[#B45309]/40"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {visibleGenreTags.map((category) => {
            const active = category === activeCategory;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                className={`h-[30px] px-2.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#B45309] border-[#B45309] text-[#FBF9F5]'
                    : 'bg-[#F3EFE6]/70 dark:bg-[#2A2622] border-[#D6CEBE] dark:border-[#3A342E] text-[#44403C] dark:text-[#D6CFC4] hover:border-[#B45309]/50'
                }`}
              >
                {category}
              </button>
            );
          })}

          {activeGenreGroup === 'all' && !genreSearch.trim() && hiddenGenreCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAll40((v) => !v)}
              className="h-[30px] px-2.5 rounded border border-dashed border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] whitespace-nowrap cursor-pointer transition-colors"
            >
              {showAll40 ? 'Show fewer genres' : `+${hiddenGenreCount} more genres`}
            </button>
          )}
        </div>
      </div>

      {/* Instant Real-Time Filter Bar + Language, Format, Sort Controls */}
      <div className="space-y-2.5">
        <div className="p-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A] flex flex-col lg:flex-row gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={instantFilterQuery}
              onChange={(e) => setInstantFilterQuery(e.target.value)}
              placeholder={
                instantFilterScope === 'title'
                  ? 'Instant filter visible books by title...'
                  : instantFilterScope === 'author'
                  ? 'Instant filter visible books by author...'
                  : instantFilterScope === 'language'
                  ? 'Instant filter visible books by language (e.g. Hindi, Urdu, French)...'
                  : 'Instant filter results by title, author, or language...'
              }
              aria-label="Instant filter world books by title, author, or language"
              className="w-full h-[38px] pl-9 pr-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs sm:text-sm text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
            />
            {instantFilterQuery && (
              <button
                type="button"
                aria-label="Clear instant book filter"
                onClick={() => setInstantFilterQuery('')}
                className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#78716C] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Instant filter field"
            className="inline-flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] overflow-hidden shrink-0 self-start lg:self-auto"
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
                onClick={() => setInstantFilterScope(opt.id)}
                className={`h-[36px] px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  instantFilterScope === opt.id
                    ? 'bg-[#B45309] text-[#FBF9F5]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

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
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#78716C] dark:text-[#A8A095] font-mono tabular-nums">
          <p>
            {instantFilterQuery.trim() && results.length > 0
              ? `${displayedResults.length} of ${results.length} filtered results`
              : `${displayedResults.length} results`}{' '}
            · Archive {sourceCounts.archive} · Open Library {sourceCounts.openLibrary} · Gutenberg{' '}
            {sourceCounts.gutenberg} · OAPEN {sourceCounts.oapen} · arXiv {sourceCounts.arxiv} ·
            Standard Ebooks {sourceCounts.standardEbooks} · Google Books{' '}
            {sourceCounts.googleBooks} · Wikisource {sourceCounts.wikisource}
          </p>
          <div className="flex items-center gap-3 shrink-0 font-sans">
            {(instantFilterQuery ||
              instantFilterScope !== 'all' ||
              languageFilter !== 'all' ||
              formatFilter !== 'all' ||
              downloadableOnly) && (
              <button
                type="button"
                onClick={() => {
                  setInstantFilterQuery('');
                  setInstantFilterScope('all');
                  setLanguageFilter('all');
                  setFormatFilter('all');
                  setDownloadableOnly(false);
                }}
                className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
              >
                Reset instant filters
              </button>
            )}
            {activeCategory !== 'All Books' && (
              <button
                type="button"
                onClick={() => setActiveCategory('All Books')}
                className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer shrink-0"
              >
                Category: {activeCategory} ×
              </button>
            )}
          </div>
        </div>
      </div>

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

      {/* Loading Skeleton Grid */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3.5"
            >
              <div className="flex gap-3.5">
                <div className="w-[76px] h-[110px] rounded bg-[#EBE6DF] dark:bg-[#2A2622] shrink-0" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="h-3 w-36 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
                  <div className="h-4 w-4/5 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
                  <div className="h-3 w-1/2 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="h-9 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
                <div className="h-9 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
                <div className="h-9 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
                <div className="h-9 rounded bg-[#EBE6DF] dark:bg-[#2A2622]" />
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

      {!loading && !error && failedSources.length > 0 && displayedResults.length > 0 && (
        <div className="px-3.5 py-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A] text-xs text-[#57534E] dark:text-[#B8B0A4] flex flex-wrap items-center justify-between gap-2">
          <span>
            Some archives timed out ({failedSources.slice(0, 3).join(', ')}
            {failedSources.length > 3 ? ` +${failedSources.length - 3}` : ''}). Showing available live records.
          </span>
          <button
            type="button"
            onClick={() => runSearch(query, activeCategory)}
            className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Retry All Sources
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
            {(instantFilterQuery ||
              instantFilterScope !== 'all' ||
              languageFilter !== 'all' ||
              formatFilter !== 'all' ||
              downloadableOnly) && (
              <button
                type="button"
                onClick={() => {
                  setInstantFilterQuery('');
                  setInstantFilterScope('all');
                  setLanguageFilter('all');
                  setFormatFilter('all');
                  setDownloadableOnly(false);
                }}
                className="h-[34px] px-3.5 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium cursor-pointer transition-colors"
              >
                Clear Instant Filters
              </button>
            )}
            {activeCategory !== 'All Books' && (
              <button
                type="button"
                onClick={() => setActiveCategory('All Books')}
                className="h-[34px] px-3.5 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium cursor-pointer transition-colors"
              >
                Search across All Categories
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

      {/* 2-Column Editorial Book Discovery Cards matching screenshot */}
      {!loading && displayedResults.length > 0 && (
        <div ref={catalogTopRef} className="space-y-5 scroll-mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {paginatedResults.map((book) => {
            const coverCategory =
              activeCategory === 'All Books'
                ? book.subjects[0] || 'Public Domain'
                : activeCategory;
            const isStreamable = Boolean(
              book.formats.pdf || book.formats.epub || book.formats.txt || book.iaIdentifier
            );
            const isImportingThis = importingBookId === book.id;
            const isDownloadingThis = downloadingFileId === book.id;
            const isSavingOriginalThis = downloadingOriginalId === book.id;
            const bookPrimaryUrl =
              book.formats.pdf || book.formats.epub || book.formats.txt || book.previewUrl || '';
            const isBookmarked = Boolean(
              (bookPrimaryUrl && savedBookUrls.has(bookPrimaryUrl)) || savedBookUrls.has(book.id)
            );
            const originalExtLabel = book.formats.pdf
              ? 'PDF'
              : book.formats.epub
              ? 'EPUB'
              : book.formats.txt
              ? 'TXT'
              : 'File';

            return (
              <article
                key={book.id}
                onMouseEnter={() => prewarmWorldBookFormats(book)}
                onFocus={() => prewarmWorldBookFormats(book)}
                className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-col justify-between"
              >
                {/* Top Info Section: Cover + Title/Author/Stats + Bookmark Icon */}
                <div className="flex gap-3.5 items-start">
                  <div className="w-[76px] h-[110px] shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF] dark:bg-[#2A2622]">
                    <BookCoverImage
                      title={book.title}
                      author={book.author}
                      category={coverCategory}
                      coverUrl={book.coverUrl}
                      iaIdentifier={book.iaIdentifier}
                      alt={`Cover of ${book.title}`}
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-between min-h-[110px]">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] truncate">
                            {getSourceAndFormatLabel(book)}
                          </p>
                          {query.trim().length >= 2 &&
                            classifyTitleMatch(book.title, book.author, query).matchType ===
                              'exact' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#B45309]/15 text-[#9A3412] dark:text-[#FDBA74] text-[10px] font-semibold uppercase tracking-wide shrink-0">
                                Exact Title
                              </span>
                            )}
                        </div>
                        <button
                          type="button"
                          disabled={isAnyTransferActive}
                          onClick={() => onBookmarkWorldBook(book, activeCategory)}
                          aria-label={`Bookmark ${book.title}`}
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
                        {instantFilterScope === 'all' || instantFilterScope === 'title'
                          ? renderHighlightedMatch(book.title, instantFilterQuery || query)
                          : book.title}
                      </h2>

                      <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate mt-0.5">
                        {instantFilterScope === 'all' || instantFilterScope === 'author'
                          ? renderHighlightedMatch(book.author, instantFilterQuery || query)
                          : book.author}
                      </p>
                    </div>

                    {/* Metadata Line: Language · Pages · Year · DL · Star Rating */}
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#57534E] dark:text-[#B8B0A4] tabular-nums pt-2">
                      <span>
                        {instantFilterScope === 'all' || instantFilterScope === 'language'
                          ? renderHighlightedMatch(
                              resolveLanguageDisplay(book.language),
                              instantFilterQuery
                            )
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
                  </div>
                </div>

                {/* Bottom Action Grid: 1-Click Scan Copy + Read/Translate/Listen + Working Save File on ALL cards */}
                <div className="space-y-2 mt-3.5">
                  {(() => {
                    const activePct =
                      importProgress &&
                      importProgress.percent > 0 &&
                      importProgress.percent < 100
                        ? ` ${importProgress.percent}%`
                        : '';
                    return (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isAnyTransferActive}
                          onClick={() =>
                            onOpenScanCopy(
                              enrichedPageCounts[book.id]
                                ? {
                                    ...book,
                                    pageCount: enrichedPageCounts[book.id],
                                    pageCountSource: 'pdf-header',
                                  }
                                : book,
                              activeCategory
                            )
                          }
                          title="Quick View: inspect summary, table of contents & opening pages before initiating a full scan"
                          className="h-[36px] px-2.5 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          {scanLoadingBookId === book.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                          )}
                          {scanLoadingBookId === book.id ? 'Loading…' : 'Quick View'}
                        </button>

                        <button
                          type="button"
                          disabled={isAnyTransferActive}
                          onClick={() => onOpenSaveFileMenu(book, activeCategory)}
                          title="Save original scan PDF or translate & download in 115+ languages"
                          className="h-[36px] px-2.5 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          {isSavingOriginalThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <Download className="w-3.5 h-3.5 shrink-0" />
                          )}
                          {isSavingOriginalThis
                            ? `Saving${activePct || '…'}`
                            : `Save File (${originalExtLabel === 'File' ? 'PDF' : originalExtLabel})`}
                        </button>

                        {isStreamable ? (
                          <>
                            <button
                              type="button"
                              disabled={isAnyTransferActive}
                              onClick={() => onImportWorldBook(book, activeCategory, 'read')}
                              title="Import & Read Offline"
                              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isImportingThis && importingActionMode === 'read' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                              )}
                              {isImportingThis && importingActionMode === 'read'
                                ? `Opening${activePct || '…'}`
                                : 'Read Online'}
                            </button>

                            <button
                              type="button"
                              disabled={isAnyTransferActive}
                              onClick={() => onImportWorldBook(book, activeCategory, 'translate')}
                              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isImportingThis && importingActionMode === 'translate' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Languages className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                              )}
                              {isImportingThis && importingActionMode === 'translate'
                                ? `Preparing${activePct || '…'}`
                                : 'Translate & Read'}
                            </button>

                            <button
                              type="button"
                              disabled={isAnyTransferActive}
                              onClick={() => onImportWorldBook(book, activeCategory, 'listen')}
                              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isImportingThis && importingActionMode === 'listen' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Headphones className="w-3.5 h-3.5 shrink-0" />
                              )}
                              {isImportingThis && importingActionMode === 'listen'
                                ? `Starting${activePct || '…'}`
                                : 'Listen Now'}
                            </button>

                            <button
                              type="button"
                              disabled={isAnyTransferActive}
                              onClick={() => onDownloadWorldBookFile(book)}
                              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isDownloadingThis ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Download className="w-3.5 h-3.5 shrink-0" />
                              )}
                              {isDownloadingThis ? `Downloading${activePct || '…'}` : '1-Click PDF'}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isAnyTransferActive}
                              onClick={() => onDownloadWorldBookFile(book)}
                              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isDownloadingThis ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Download className="w-3.5 h-3.5 shrink-0" />
                              )}
                              {isDownloadingThis ? `Downloading${activePct || '…'}` : '1-Click PDF'}
                            </button>

                            <button
                              type="button"
                              disabled={isAnyTransferActive}
                              onClick={() => onImportWorldBook(book, activeCategory, 'read')}
                              className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isImportingThis && importingActionMode === 'read' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                              )}
                              {isImportingThis && importingActionMode === 'read'
                                ? `Opening${activePct || '…'}`
                                : 'Open Edition'}
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </article>
            );
          })}
          </div>

          <CatalogPagination
            currentPage={safePage}
            totalItems={displayedResults.length}
            pageSize={pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setCurrentPage(1);
            }}
            itemLabel="books"
          />

          {(hasMoreUpstream || loadMoreError) && (
            <div className="flex flex-col items-center gap-2 pt-1">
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
    </section>
  );
};
