import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Cloud, CloudOff, Columns2, Download, Headphones, Loader2, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import { findWorldLanguage, normalizeWorldLanguageCode, WORLD_LANGUAGES } from '../data/languages';
import { generateTypographicCoverSvg } from '../services/coverCropper';
import { getConnectionStatusLabel, type FirebaseSyncStatus } from '../services/firebaseService';
import { matchesBookFilterQuery, type BookSearchScope } from '../services/searchRelevance';
import type { BookRecord, ReaderSubTab, ReadingProgress } from '../types';
import { CatalogPagination } from './CatalogPagination';
import { ReadingStatsWidget } from './ReadingStatsWidget';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../utils/debounce';
import { useAsyncActionLock } from '../utils/actionLock';

function renderMatchedText(text: string, query: string): React.ReactNode {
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
        className="bg-[#FEF3C7] dark:bg-[#9A3412]/40 text-[#1C1917] dark:text-[#F5F2EB] rounded-[2px] px-0.5 font-semibold"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

interface LibraryViewProps {
  books: BookRecord[];
  activeBookId: string | null;
  progressMap: Record<string, ReadingProgress>;
  targetLangLabel: string;
  readerSubTab?: ReaderSubTab;
  isDualPane?: boolean;
  importProgress: { stage: string; percent: number } | null;
  onOpenBook: (bookId: string, mode: 'reader' | 'dual') => void;
  onResumeBook: (bookId: string) => void;
  onListenBook: (bookId: string) => void;
  onDeleteBook: (bookId: string) => void;
  onImportFiles: (files: FileList) => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onOpenWorldBooks: () => void;
  onOpenConverter: () => void;
  statsRevision?: number;
  onOpenReader?: () => void;
  onStatsReset?: () => void;
  isActive?: boolean;
  isLoading?: boolean;
  syncStatus?: FirebaseSyncStatus;
  onRetrySync?: () => void;
  onOpenAuthModal?: () => void;
}

const BookCoverImage: React.FC<{ book: BookRecord }> = ({ book }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const fallbackSvg = useMemo(
    () =>
      book.coverSvgDataUrl ||
      generateTypographicCoverSvg(book.title, book.author, book.category),
    [book.coverSvgDataUrl, book.title, book.author, book.category]
  );

  useEffect(() => {
    if (!book.coverBlob) {
      setBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(book.coverBlob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [book.coverBlob]);

  return (
    <img
      src={blobUrl || fallbackSvg}
      alt={`Cover for ${book.title}`}
      referrerPolicy="no-referrer"
      onError={(e) => {
        if (e.currentTarget.src !== fallbackSvg) {
          e.currentTarget.src = fallbackSvg;
        }
      }}
      className="w-full h-full object-cover"
    />
  );
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  books,
  activeBookId,
  progressMap,
  targetLangLabel,
  readerSubTab = 'original',
  isDualPane = false,
  importProgress,
  onOpenBook,
  onResumeBook,
  onListenBook,
  onDeleteBook,
  onImportFiles,
  onExportJson,
  onImportJson,
  onOpenWorldBooks,
  onOpenConverter,
  statsRevision = 0,
  onOpenReader,
  onStatsReset,
  isActive = true,
  isLoading = false,
  syncStatus = 'offline',
  onRetrySync,
  onOpenAuthModal,
}) => {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const bookInputRef = useRef<HTMLInputElement>(null);
  const libraryTopRef = useRef<HTMLDivElement>(null);
  const filterAbortRef = useRef<AbortController | null>(null);
  const { runLocked, isPending } = useAsyncActionLock();
  const [isDragging, setIsDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebouncedValue(searchQuery, SEARCH_DEBOUNCE_MS);
  const [searchScope, setSearchScope] = useState<BookSearchScope>('all');
  const [langFilter, setLangFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    filterAbortRef.current?.abort();
    if (!isActive) return;
    const controller = new AbortController();
    filterAbortRef.current = controller;
    return () => {
      controller.abort();
    };
  }, [isActive, searchQuery, searchScope, langFilter]);

  const filteredBooks = useMemo(() => {
    const normLangFilter =
      langFilter !== 'all' ? normalizeWorldLanguageCode(langFilter) : 'all';

    return books.filter((book) => {
      if (normLangFilter !== 'all') {
        const bLang = normalizeWorldLanguageCode(book.language);
        const matchesChinese = normLangFilter.startsWith('zh') && bLang.startsWith('zh');
        if (bLang !== normLangFilter && !matchesChinese) return false;
      }
      return matchesBookFilterQuery(
        {
          title: book.title,
          author: book.author,
          language: book.language,
          category: book.category,
          chapterTitles: book.chapters.slice(0, 12).map((c) => c.title),
        },
        debouncedSearchQuery,
        searchScope
      );
    });
  }, [books, debouncedSearchQuery, searchScope, langFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredBooks.length / Math.max(1, pageSize)));
  const safePage = Math.max(1, Math.min(currentPage, totalPages));

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchQuery, searchScope, langFilter]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedBooks = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredBooks.slice(start, start + pageSize);
  }, [filteredBooks, safePage, pageSize]);

  const handlePageChange = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, totalPages));
    setCurrentPage(clamped);
    libraryTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section className="px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header & Offline Backup Actions */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#D6CEBE] dark:border-[#3A342E]">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-xs uppercase tracking-widest text-[#57534E] dark:text-[#B8B0A4]">
              Offline IndexedDB Archive
            </p>
            <button
              type="button"
              disabled={syncStatus === 'syncing' || isPending('retry-cloud-sync')}
              onClick={() => {
                if (syncStatus === 'offline' && onRetrySync) {
                  void runLocked('retry-cloud-sync', onRetrySync, { cooldownMs: 600 });
                } else if (syncStatus === 'offline' && onOpenAuthModal) {
                  onOpenAuthModal();
                } else if (syncStatus === 'synced' && onRetrySync) {
                  void runLocked('retry-cloud-sync', onRetrySync, { cooldownMs: 600 });
                }
              }}
              title={
                syncStatus === 'synced'
                  ? 'Firebase cloud sync active — click to refresh'
                  : syncStatus === 'syncing'
                  ? 'Syncing reading progress and library with Firebase…'
                  : 'Running in offline IndexedDB local mode — click to sync or sign in'
              }
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                syncStatus === 'synced'
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : syncStatus === 'syncing'
                  ? 'text-[#9A3412] dark:text-[#FDBA74]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              {syncStatus === 'synced' ? (
                <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
              ) : syncStatus === 'syncing' ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CloudOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{getConnectionStatusLabel(syncStatus)}</span>
            </button>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] mt-1">
            Personal Library
          </h1>
          <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] mt-1">
            {books.length} {books.length === 1 ? 'volume' : 'volumes'} stored locally for offline reading, translation, and narration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenConverter}
            className="h-[38px] px-3 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
          >
            Manual Text Converter
          </button>

          <button
            type="button"
            disabled={isPending('export-json')}
            aria-busy={isPending('export-json')}
            onClick={() => void runLocked('export-json', onExportJson, { cooldownMs: 300 })}
            className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] disabled:opacity-60 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            {isPending('export-json') ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {isPending('export-json') ? 'Exporting…' : 'Export JSON'}
          </button>

          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void runLocked('import-json', () => onImportJson(file), { cooldownMs: 300 });
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            disabled={isPending('import-json')}
            onClick={() => jsonInputRef.current?.click()}
            className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-60 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
        </div>
      </div>

      {/* Parsing Progress Banner */}
      {importProgress && (
        <div className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A]">
          <div className="flex items-center justify-between text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] mb-2">
            <span>{importProgress.stage}</span>
            <span className="font-mono tabular-nums">{importProgress.percent}%</span>
          </div>
          <div className="w-full h-1.5 bg-[#D6CEBE] dark:bg-[#3A342E] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#9A3412] transition-all duration-150"
              style={{ width: `${importProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Weekly Reading Statistics Dashboard Widget */}
      <ReadingStatsWidget
        statsRevision={statsRevision}
        hasReadableBook={Boolean(activeBookId || books.length > 0)}
        onOpenReader={() => {
          if (onOpenReader) {
            onOpenReader();
          } else if (activeBookId) {
            onOpenBook(activeBookId, 'reader');
          } else if (books[0]) {
            onOpenBook(books[0].id, 'reader');
          }
        }}
        onOpenWorldBooks={onOpenWorldBooks}
        onStatsReset={onStatsReset}
      />

      {/* Drag & Drop Import Strip */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onImportFiles(e.dataTransfer.files);
          }
        }}
        className={`p-5 rounded-lg border border-dashed transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${
          isDragging
            ? 'border-[#9A3412] bg-[#F3EFE6] dark:bg-[#201D1A]'
            : 'border-[#C8BEA8] dark:border-[#3A342E] bg-[#F6F2EA] dark:bg-[#201D1A]'
        }`}
      >
        <div>
          <p className="text-sm font-medium text-[#1C1917] dark:text-[#F5F2EB]">
            Drop a PDF, EPUB, or TXT file to extract chapters &amp; clean cover art
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
            Parsed locally in your browser via Web Worker. Scanner borders are automatically cropped.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={bookInputRef}
            type="file"
            accept=".pdf,.epub,.txt"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onImportFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => bookInputRef.current?.click()}
            className="h-[38px] px-4 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] hover:bg-[#292524] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
          >
            Choose File
          </button>
          <button
            type="button"
            onClick={onOpenWorldBooks}
            className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EFEAE0] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
          >
            Browse World Books
          </button>
        </div>
      </div>

      {/* Books Grid */}
      {isLoading && books.length === 0 ? (
        <div
          aria-busy="true"
          aria-label="Loading saved books"
          className="grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex gap-4"
            >
              <div className="w-24 h-34 shrink-0 rounded bb-skeleton" />
              <div className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                <div className="space-y-2.5">
                  <div className="h-3 w-36 rounded bb-skeleton" />
                  <div className="h-4 w-4/5 rounded bb-skeleton" />
                  <div className="h-3 w-1/2 rounded bb-skeleton" />
                  <div className="h-1.5 w-full rounded-full bb-skeleton mt-2" />
                </div>
                <div className="flex items-center gap-1.5 pt-2">
                  <div className="h-[34px] w-18 rounded bb-skeleton" />
                  <div className="h-[34px] w-24 rounded bb-skeleton" />
                  <div className="h-[34px] w-20 rounded bb-skeleton" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : books.length === 0 ? (
        <div className="py-16 text-center border border-[#D6CEBE] dark:border-[#3A342E] rounded-lg bg-[#F3EFE6]/50 dark:bg-[#201D1A]">
          <p className="font-serif text-xl text-[#1C1917] dark:text-[#F5F2EB]">Your shelf is empty</p>
          <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] mt-1 max-w-md mx-auto">
            Import a PDF, EPUB, or TXT file from your device, or explore 40 categories in World Books.
          </p>
        </div>
      ) : (
        <div ref={libraryTopRef} className="space-y-4 scroll-mt-4">
          <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A] space-y-2.5">
            <div className="flex flex-col lg:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    searchScope === 'title'
                      ? 'Filter saved books by title...'
                      : searchScope === 'author'
                      ? 'Filter saved books by author...'
                      : searchScope === 'language'
                      ? 'Filter saved books by language (e.g. Hindi, Urdu, Arabic, English)...'
                      : 'Instant filter by title, author, or language...'
                  }
                  aria-label="Search personal library by title, author, or language"
                  className="w-full h-[38px] pl-9 pr-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs sm:text-sm text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear library search"
                    className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#78716C] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div
                  role="group"
                  aria-label="Library search filter field"
                  className="inline-flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] overflow-hidden"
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
                      className={`h-[36px] px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        searchScope === opt.id
                          ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                          : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter personal library by language"
                  value={langFilter}
                  onChange={(e) => setLangFilter(e.target.value)}
                  className="h-[38px] sm:max-w-[190px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30 cursor-pointer shrink-0"
                >
                  <option value="all">All Languages</option>
                  {WORLD_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <span className="font-mono tabular-nums">
                Showing {filteredBooks.length} of {books.length}{' '}
                {books.length === 1 ? 'volume' : 'volumes'}
              </span>
              {(searchQuery || langFilter !== 'all' || searchScope !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchScope('all');
                    setLangFilter('all');
                  }}
                  className="font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>
          </div>

          {filteredBooks.length === 0 ? (
            <div className="py-12 text-center border border-[#D6CEBE] dark:border-[#3A342E] rounded-lg bg-[#F3EFE6]/50 dark:bg-[#201D1A] space-y-2.5">
              <p className="font-serif text-lg text-[#1C1917] dark:text-[#F5F2EB]">
                No matching books found
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchScope('all');
                  setLangFilter('all');
                }}
                className="h-[34px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#EBE6DF] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer transition-colors"
              >
                Clear Filters
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {paginatedBooks.map((book) => {
            const prog = progressMap[book.id];
            const isActive = book.id === activeBookId;
            const hasSavedState = Boolean(
              isActive ||
                (prog &&
                  (prog.percentage > 0 ||
                    prog.chapterIndex > 0 ||
                    (prog.pageNumber ?? 1) > 1 ||
                    prog.readerSubTab === 'translated' ||
                    prog.isDualPane))
            );
            const savedTranslated = Boolean(
              prog?.readerSubTab === 'translated' ||
                prog?.isDualPane ||
                (isActive && (readerSubTab === 'translated' || isDualPane))
            );
            const savedLangShort = prog?.targetLang
              ? findWorldLanguage(prog.targetLang)?.shortLabel
              : undefined;

            const bookLangName =
              findWorldLanguage(normalizeWorldLanguageCode(book.language))?.name ||
              book.language ||
              'English';

            return (
              <article
                key={book.id}
                className={`p-4 rounded-lg border transition-colors flex gap-4 bg-[#FBF9F5] dark:bg-[#201D1A] ${
                  isActive ? 'border-[#9A3412]' : 'border-[#D6CEBE] dark:border-[#3A342E]'
                }`}
              >
                <div className="w-24 h-34 shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF]">
                  <BookCoverImage book={book} />
                </div>

                <div className="min-w-0 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] uppercase tracking-wider text-[#57534E] dark:text-[#B8B0A4] truncate">
                        {book.format.toUpperCase()} · {bookLangName} · {book.totalPages || book.chapters.length}{' '}
                        {(book.totalPages || book.chapters.length) === 1 ? 'page' : 'pages'} ·{' '}
                        {book.chapters.length} {book.chapters.length === 1 ? 'Ch' : 'Chs'} ·{' '}
                        {book.totalWords.toLocaleString()} words
                      </span>
                      <button
                        type="button"
                        disabled={isPending(`delete:${book.id}`)}
                        aria-busy={isPending(`delete:${book.id}`)}
                        onClick={() =>
                          void runLocked(`delete:${book.id}`, () => onDeleteBook(book.id))
                        }
                        aria-label={`Delete ${book.title}`}
                        className="p-1.5 rounded text-[#78716C] hover:text-[#9A3412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                      >
                        {isPending(`delete:${book.id}`) ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <h2
                      onClick={() =>
                        void runLocked(
                          `open:${book.id}`,
                          () => (hasSavedState ? onResumeBook(book.id) : onOpenBook(book.id, 'reader')),
                          { cooldownMs: 300 }
                        )
                      }
                      className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-snug line-clamp-2 mt-1 cursor-pointer hover:text-[#9A3412]"
                    >
                      {searchScope === 'all' || searchScope === 'title'
                        ? renderMatchedText(book.title, debouncedSearchQuery)
                        : book.title}
                    </h2>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate mt-0.5">
                      {searchScope === 'all' || searchScope === 'author'
                        ? renderMatchedText(book.author, debouncedSearchQuery)
                        : book.author}
                    </p>

                    {prog && (prog.percentage > 0 || savedTranslated || (prog.pageNumber ?? 1) > 1) && (
                      <div className="mt-2.5">
                        <div className="flex justify-between text-[11px] text-[#57534E] dark:text-[#B8B0A4] font-mono tabular-nums mb-1">
                          <span>
                            Ch {prog.chapterIndex + 1}
                            {prog.pageNumber ? ` · p.${prog.pageNumber}` : ''}
                            {savedTranslated ? ` · ${savedLangShort || targetLangLabel}` : ''}
                          </span>
                          <span>{prog.percentage}%</span>
                        </div>
                        <div className="w-full h-1 bg-[#EBE6DF] dark:bg-[#2E2924] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#9A3412]"
                            style={{ width: `${Math.min(100, prog.percentage)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924]">
                    <button
                      type="button"
                      disabled={isPending(`open:${book.id}`)}
                      onClick={() =>
                        void runLocked(
                          `open:${book.id}`,
                          () => (hasSavedState ? onResumeBook(book.id) : onOpenBook(book.id, 'reader')),
                          { cooldownMs: 300 }
                        )
                      }
                      className="h-[34px] px-2.5 rounded bg-[#1C1917] dark:bg-[#F5F2EB] hover:bg-[#292524] dark:hover:bg-[#E7E1D6] disabled:opacity-60 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Read
                    </button>
                    <button
                      type="button"
                      disabled={isPending(`dual:${book.id}`)}
                      onClick={() =>
                        void runLocked(
                          `dual:${book.id}`,
                          () => onOpenBook(book.id, 'dual'),
                          { cooldownMs: 300 }
                        )
                      }
                      className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      Dual-Pane
                    </button>
                    <button
                      type="button"
                      disabled={isPending(`listen:${book.id}`)}
                      onClick={() =>
                        void runLocked(
                          `listen:${book.id}`,
                          () => onListenBook(book.id),
                          { cooldownMs: 350 }
                        )
                      }
                      className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[#9A3412] dark:text-[#FDBA74] text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Headphones className="w-3.5 h-3.5" />
                      Listen
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
          </div>

              <CatalogPagination
                currentPage={safePage}
                totalItems={filteredBooks.length}
                pageSize={pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setCurrentPage(1);
                }}
                itemLabel={filteredBooks.length === 1 ? 'volume' : 'volumes'}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
};
