import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Columns2, Download, Headphones, Languages, Play, Trash2, Upload } from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { generateTypographicCoverSvg } from '../services/coverCropper';
import type { BookRecord, ReaderSubTab, ReadingProgress } from '../types';
import { CatalogPagination } from './CatalogPagination';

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
}) => {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const bookInputRef = useRef<HTMLInputElement>(null);
  const libraryTopRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const totalPages = Math.max(1, Math.ceil(books.length / Math.max(1, pageSize)));
  const safePage = Math.max(1, Math.min(currentPage, totalPages));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedBooks = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return books.slice(start, start + pageSize);
  }, [books, safePage, pageSize]);

  const resumeCandidate = useMemo(() => {
    if (books.length === 0) return null;
    if (activeBookId) {
      const found = books.find((b) => b.id === activeBookId);
      if (found) return found;
    }
    const sorted = Object.values(progressMap).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const p of sorted) {
      const found = books.find((b) => b.id === p.bookId);
      if (found) return found;
    }
    return null;
  }, [books, activeBookId, progressMap]);

  const resumeProg = resumeCandidate ? progressMap[resumeCandidate.id] : undefined;
  const resumeWasTranslating = Boolean(
    resumeProg?.readerSubTab === 'translated' ||
      resumeProg?.isDualPane ||
      (resumeCandidate?.id === activeBookId && (readerSubTab === 'translated' || isDualPane))
  );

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
          <p className="text-xs uppercase tracking-widest text-[#57534E] dark:text-[#B8B0A4]">
            Offline IndexedDB Archive
          </p>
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
            onClick={onExportJson}
            className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>

          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onImportJson(file);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => jsonInputRef.current?.click()}
            className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
        </div>
      </div>

      {/* Resume Last Reading & Translation Session Strip */}
      {resumeCandidate && (
        <div className="p-4 rounded-lg border border-[#9A3412]/45 bg-[#F6EFE4] dark:bg-[#231D17] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-16 shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF]">
              <BookCoverImage book={resumeCandidate} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#9A3412] dark:text-[#EA580C]">
                <span className="uppercase tracking-wider font-semibold">Last Session</span>
                {resumeWasTranslating && (
                  <span className="inline-flex items-center gap-1">
                    · <Languages className="w-3 h-3" /> Translating in {targetLangLabel}
                  </span>
                )}
              </div>
              <h2 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB] truncate mt-0.5">
                {resumeCandidate.title}
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] font-mono tabular-nums mt-0.5">
                Ch {(resumeProg?.chapterIndex ?? 0) + 1}
                {resumeProg?.pageNumber ? ` · p. ${resumeProg.pageNumber}` : ''}
                {resumeProg && resumeProg.percentage > 0 ? ` · ${resumeProg.percentage}%` : ''}
                {` · Target: ${targetLangLabel}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onResumeBook(resumeCandidate.id)}
              className="h-[38px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {resumeWasTranslating ? `Resume in ${targetLangLabel}` : 'Resume Reading'}
            </button>
            <button
              type="button"
              onClick={() => onListenBook(resumeCandidate.id)}
              className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Headphones className="w-3.5 h-3.5 text-[#9A3412]" />
              Resume Audio
            </button>
          </div>
        </div>
      )}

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
      {books.length === 0 ? (
        <div className="py-16 text-center border border-[#D6CEBE] dark:border-[#3A342E] rounded-lg bg-[#F3EFE6]/50 dark:bg-[#201D1A]">
          <p className="font-serif text-xl text-[#1C1917] dark:text-[#F5F2EB]">Your shelf is empty</p>
          <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] mt-1 max-w-md mx-auto">
            Import a PDF, EPUB, or TXT file from your device, or explore 40 categories in World Books.
          </p>
        </div>
      ) : (
        <div ref={libraryTopRef} className="space-y-5 scroll-mt-4">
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
                        {book.format.toUpperCase()} · {book.totalPages || book.chapters.length}{' '}
                        {(book.totalPages || book.chapters.length) === 1 ? 'page' : 'pages'} ·{' '}
                        {book.chapters.length} {book.chapters.length === 1 ? 'Ch' : 'Chs'} ·{' '}
                        {book.totalWords.toLocaleString()} words
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteBook(book.id)}
                        aria-label={`Delete ${book.title}`}
                        className="p-1.5 rounded text-[#78716C] hover:text-[#9A3412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <h2
                      onClick={() => (hasSavedState ? onResumeBook(book.id) : onOpenBook(book.id, 'reader'))}
                      className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-snug line-clamp-2 mt-1 cursor-pointer hover:text-[#9A3412]"
                    >
                      {book.title}
                    </h2>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate mt-0.5">{book.author}</p>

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
                      onClick={() => (hasSavedState ? onResumeBook(book.id) : onOpenBook(book.id, 'reader'))}
                      className={`h-[34px] px-2.5 rounded text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                        hasSavedState
                          ? 'bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5]'
                          : 'bg-[#1C1917] dark:bg-[#F5F2EB] hover:bg-[#292524] dark:hover:bg-[#E7E1D6] text-[#FBF9F5] dark:text-[#161412]'
                      }`}
                    >
                      {hasSavedState ? (
                        <Play className="w-3 h-3 fill-current" />
                      ) : (
                        <BookOpen className="w-3.5 h-3.5" />
                      )}
                      {hasSavedState ? 'Resume' : 'Read'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenBook(book.id, 'dual')}
                      className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      Dual-Pane
                    </button>
                    <button
                      type="button"
                      onClick={() => onListenBook(book.id)}
                      className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[#9A3412] dark:text-[#FDBA74] text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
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
            totalItems={books.length}
            pageSize={pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setCurrentPage(1);
            }}
            itemLabel={books.length === 1 ? 'volume' : 'volumes'}
          />
        </div>
      )}
    </section>
  );
};
