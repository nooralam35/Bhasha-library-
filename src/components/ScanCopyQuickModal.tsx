import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Languages,
  Loader2,
  RefreshCw,
  ScanLine,
  ShoppingBag,
  Star,
  User,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { normalizeLocalizedDigits, resolvePageJumpTarget } from '../services/documentMetadata';
import { buildAffiliatePlatformLinks, trackRevenueEvent } from '../services/monetization';
import type { QuickViewPreviewData, ScanCopyPayload } from '../services/worldBooks';
import type { WorldBookResult } from '../types';
import { AdSlot } from './AdSlot';
import { BookCoverImage } from './BookCoverImage';
import { ErrorBoundary } from './ErrorBoundary';
import { PdfPageCanvas } from './PdfPageCanvas';
import { useAsyncActionLock } from '../utils/actionLock';

interface ScanCopyQuickModalProps {
  book: WorldBookResult | null;
  preview: QuickViewPreviewData | null;
  previewLoading: boolean;
  payload: ScanCopyPayload | null;
  loading: boolean;
  progress: { stage: string; percent: number } | null;
  error: string | null;
  downloadingFile: boolean;
  isProUser?: boolean;
  onOpenProModal?: () => void;
  onOpenStoreWithBook?: (query: string) => void;
  onClose: () => void;
  onInitiateFullScan: () => void;
  onDownloadPdf: (book: WorldBookResult) => Promise<void>;
  onOpenSaveFileModal: (book: WorldBookResult) => void;
  onOpenFullPrintReader: (book: WorldBookResult) => Promise<void>;
}

type ModalTab = 'overview' | 'scan';
type PreviewSourceTab = 'images' | 'text';

export const ScanCopyQuickModal: React.FC<ScanCopyQuickModalProps> = ({
  book,
  preview,
  previewLoading,
  payload,
  loading,
  progress,
  error,
  downloadingFile,
  isProUser = false,
  onOpenProModal,
  onOpenStoreWithBook,
  onClose,
  onInitiateFullScan,
  onDownloadPdf,
  onOpenSaveFileModal,
  onOpenFullPrintReader,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('overview');
  const [previewSourceTab, setPreviewSourceTab] = useState<PreviewSourceTab>('images');
  const [previewPageIdx, setPreviewPageIdx] = useState(0);
  const [failedPreviewImgIdx, setFailedPreviewImgIdx] = useState<Record<number, boolean>>({});

  const [pageNumber, setPageNumber] = useState(1);
  const [pageJumpInput, setPageJumpInput] = useState('1');
  const [totalPages, setTotalPages] = useState(1);
  const [zoomPercent, setZoomPercent] = useState(105);
  const [imgLoadError, setImgLoadError] = useState(false);
  const [scanRetryNonce, setScanRetryNonce] = useState(0);

  const scanViewportRef = useRef<HTMLDivElement | null>(null);
  const pageJumpInputRef = useRef<HTMLInputElement | null>(null);
  const pageJumpFocusedRef = useRef(false);
  const pageJumpDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { runLocked, isPending } = useAsyncActionLock();

  const isScanImages = payload?.mode === 'scan-images' && (payload.scanImageUrls?.length || 0) > 0;
  const maxPages = isScanImages ? payload!.scanImageUrls!.length : Math.max(1, totalPages);

  // Reset modal evaluation state only when switching to a different book
  useEffect(() => {
    setActiveTab('overview');
    setPreviewPageIdx(0);
    setFailedPreviewImgIdx({});
    setPageNumber(1);
    setPageJumpInput('1');
    setTotalPages(book?.pageCount || 1);
    setImgLoadError(false);
  }, [book?.id]);

  // Switch automatically into Full Scan Viewer when full scan loading begins
  useEffect(() => {
    if (loading) {
      setActiveTab('scan');
    }
  }, [loading]);

  // Select best initial-pages preview mode once preview data arrives without resetting scan position
  useEffect(() => {
    if (!preview) return;
    if (preview.initialPageImages.length > 0) {
      setPreviewSourceTab('images');
      setPreviewPageIdx((idx) => Math.min(idx, Math.max(0, preview.initialPageImages.length - 1)));
    } else if (preview.initialPageExcerpts.length > 0) {
      setPreviewSourceTab('text');
      setPreviewPageIdx((idx) => Math.min(idx, Math.max(0, preview.initialPageExcerpts.length - 1)));
    }
  }, [preview]);

  // Automatically switch to text excerpts if every preview thumbnail fails to load
  useEffect(() => {
    if (!preview) return;
    const imgs = preview.initialPageImages || [];
    const exs = preview.initialPageExcerpts || [];
    if (imgs.length > 0 && exs.length > 0 && previewSourceTab === 'images') {
      const allFailed = imgs.every((_, idx) => Boolean(failedPreviewImgIdx[idx]));
      if (allFailed) {
        setPreviewSourceTab('text');
        setPreviewPageIdx(0);
      }
    }
  }, [failedPreviewImgIdx, preview, previewSourceTab]);

  // Initialize scan pagination when a new scan payload is loaded
  useEffect(() => {
    if (!payload) return;
    setPageNumber(1);
    setPageJumpInput('1');
    setTotalPages(
      payload.mode === 'scan-images' && payload.scanImageUrls
        ? payload.scanImageUrls.length
        : payload.totalPages || preview?.pageCount || book?.pageCount || 1
    );
    setImgLoadError(false);
  }, [payload]);

  // Keep fallback totalPages synced when preview metadata resolves before scan starts
  useEffect(() => {
    if (payload) return;
    const count = preview?.pageCount || book?.pageCount;
    if (count && count > 0) {
      setTotalPages((prev) => (prev <= 1 ? count : prev));
    }
  }, [payload, preview?.pageCount, book?.pageCount]);

  useEffect(() => {
    if (!pageJumpFocusedRef.current) {
      setPageJumpInput(String(pageNumber));
    }
    if (activeTab === 'scan' && scanViewportRef.current) {
      scanViewportRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pageNumber, activeTab]);

  useEffect(() => {
    return () => {
      if (pageJumpDebounceRef.current) {
        clearTimeout(pageJumpDebounceRef.current);
      }
    };
  }, []);

  const commitScanPageJump = useCallback(
    (rawValue: string) => {
      if (pageJumpDebounceRef.current) {
        clearTimeout(pageJumpDebounceRef.current);
        pageJumpDebounceRef.current = null;
      }
      const resolved = resolvePageJumpTarget(rawValue, maxPages, undefined, {
        allowZeroClamp: true,
      });
      if (!resolved) {
        setPageJumpInput(String(pageNumber));
        return;
      }
      setImgLoadError(false);
      setPageNumber(resolved.targetPage);
      setPageJumpInput(String(resolved.targetPage));
    },
    [maxPages, pageNumber]
  );

  useEffect(() => {
    if (!book) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (activeTab !== 'scan' || loading || !payload) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setImgLoadError(false);
        setPageNumber((p) => Math.max(1, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setImgLoadError(false);
        setPageNumber((p) => Math.min(maxPages, p + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [book, activeTab, loading, payload, maxPages, onClose]);

  if (!book) return null;

  // Enforce true single-page layout: display 1 independent scanned page at a time
  const visiblePageNumbers = [Math.max(1, Math.min(maxPages, pageNumber))];

  const resolvedSummary =
    preview?.summary ||
    book.description ||
    `“${book.title}” by ${book.author}${
      book.publishedYear ? ` (${book.publishedYear})` : ''
    } archived via ${book.sources.join(', ') || 'World Open Archive'}.`;

  const resolvedAuthorName = preview?.authorName || book.author;
  const resolvedAuthorDetails =
    preview?.authorDetails ||
    book.authorDetails ||
    (book.subjects.length > 0
      ? `Attributed author of works in ${book.subjects.slice(0, 3).join(', ')}.`
      : `Attributed author of “${book.title}”.`);
  const resolvedAuthorLifespan = preview?.authorLifespan;
  const resolvedPublisher = preview?.publisher || book.publisher;
  const resolvedYear = preview?.publishedYear ?? book.publishedYear;
  const resolvedPageCount = preview?.pageCount ?? book.pageCount;
  const resolvedLangCode = preview?.language || book.language || 'en';
  const resolvedLangName =
    findWorldLanguage(resolvedLangCode)?.name || resolvedLangCode.toUpperCase();
  const resolvedSubjects =
    preview?.subjects && preview.subjects.length > 0 ? preview.subjects : book.subjects.slice(0, 6);
  const resolvedToc = preview?.tableOfContents || [];

  const initialImages = preview?.initialPageImages || [];
  const initialExcerpts = preview?.initialPageExcerpts || [];
  const hasBothPreviewModes = initialImages.length > 0 && initialExcerpts.length > 0;
  const showImagePreview =
    initialImages.length > 0 && (previewSourceTab === 'images' || initialExcerpts.length === 0);
  const showTextPreview =
    initialExcerpts.length > 0 && (previewSourceTab === 'text' || initialImages.length === 0);

  const editionSubtitle =
    activeTab === 'overview'
      ? `Quick View · Summary, Author & Initial Pages`
      : payload
      ? payload.isNativeOriginalPdf
        ? `Website Original PDF · Complete ${maxPages} Pages · Without OCR`
        : payload.mode === 'scan-images'
        ? `Complete Archive Scan · ${maxPages} Pages · Without OCR`
        : `Formatted Print Copy · ${maxPages} Pages`
      : 'Original Scan Copy · Direct Print (No OCR)';

  const handleOpenScanTab = () => {
    setActiveTab('scan');
    if (!payload && !loading) {
      void runLocked('initiate-scan', () => onInitiateFullScan(), { cooldownMs: 400 });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-copy-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[93dvh] flex flex-col overflow-hidden rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar with Tab Switcher */}
        <div className="px-4 py-3 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/75 dark:bg-[#201D1A] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#FDBA74]">
              {editionSubtitle}
            </p>
            <h2
              id="scan-copy-modal-title"
              className="font-serif text-base sm:text-lg font-bold truncate"
            >
              {book.title}
            </h2>
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate">
              {resolvedAuthorName} · {book.sources[0] || 'World Archive'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Quick View stages"
              className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'overview'}
                onClick={() => setActiveTab('overview')}
                className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'overview'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Overview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'scan'}
                onClick={handleOpenScanTab}
                className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'scan'
                    ? 'bg-[#B45309] text-[#FBF9F5]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanLine className="w-3.5 h-3.5" />
                )}
                {payload ? 'Full Scan' : 'Initiate Full Scan'}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Quick View modal"
              className="w-8 h-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* OVERVIEW & INITIAL PAGES EVALUATION VIEW */}
        {activeTab === 'overview' && (
          <div className="flex-1 overflow-y-auto bg-[#EBE6DF]/45 dark:bg-[#12100E] p-4 sm:p-6">
            <div className="max-w-4xl mx-auto space-y-5">
              {/* Hero Card + Initiate Full Scan CTA */}
              <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1C1917] p-4 sm:p-5 flex flex-col sm:flex-row gap-4 sm:gap-5 shadow-sm">
                <div className="w-24 sm:w-28 aspect-[2/3] rounded-lg overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#26221E] shrink-0 self-start">
                  <BookCoverImage
                    title={book.title}
                    author={book.author}
                    category={book.subjects[0] || 'World Archive'}
                    coverUrl={book.coverUrl}
                    iaIdentifier={book.iaIdentifier}
                    extraCandidateUrls={preview?.initialPageImages?.slice(0, 1)}
                    alt={book.title}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E] dark:text-[#D6CFC4]">
                      <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                        {book.sources.slice(0, 3).join(' · ')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Globe className="w-3 h-3 text-[#B45309]" />
                        {resolvedLangName}
                      </span>
                      {resolvedYear ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <Calendar className="w-3 h-3" />
                            {resolvedYear}
                          </span>
                        </>
                      ) : null}
                      {resolvedPageCount ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{resolvedPageCount} pages</span>
                        </>
                      ) : null}
                      {book.rating ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[#9A3412] dark:text-[#FDBA74] font-medium font-mono tabular-nums">
                            <Star className="w-3 h-3 fill-current" />
                            {book.rating.toFixed(1)}
                          </span>
                        </>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      <span>Available editions:</span>
                      <span className="font-mono text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                        {[
                          book.formats.pdf ? 'PDF' : null,
                          book.formats.epub ? 'EPUB' : null,
                          book.formats.txt ? 'TXT' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Archive Scan / Record'}
                      </span>
                    </div>
                  </div>

                  {/* Evaluate before Full Scan Bar */}
                  <div className="pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924] flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      {payload
                        ? `Full scan copy (${maxPages} pages) is cached and ready to inspect.`
                        : 'Evaluate the summary, author background, and opening pages below before loading the full scan.'}
                    </p>
                    <button
                      type="button"
                      onClick={handleOpenScanTab}
                      className="h-9 px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors shadow-sm"
                    >
                      {loading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ScanLine className="w-3.5 h-3.5" />
                      )}
                      {payload ? `View Full Scan (${maxPages}p)` : 'Initiate Full Scan'}
                    </button>
                  </div>
                </div>
              </div>

              {previewLoading && (
                <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1C1917] px-4 py-2.5 flex items-center gap-2.5 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309] shrink-0" />
                  <span>Loading extended summary, author biography, and opening pages…</span>
                </div>
              )}

              {/* Summary & Author Details Grid */}
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <section className="md:col-span-3 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1C1917] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74]">
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Book Summary</span>
                  </div>
                  <p className="text-sm leading-relaxed text-[#292524] dark:text-[#E7E1D6] whitespace-pre-line">
                    {resolvedSummary}
                  </p>
                  {resolvedSubjects.length > 0 && (
                    <p className="pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924] text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      <strong className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                        Subjects:
                      </strong>{' '}
                      {resolvedSubjects.join(' · ')}
                    </p>
                  )}
                </section>

                <section className="md:col-span-2 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1C1917] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74]">
                    <User className="w-3.5 h-3.5" />
                    <span>Author Details</span>
                  </div>
                  <div>
                    <h3 className="font-serif text-base font-bold text-[#1C1917] dark:text-[#F5F2EB]">
                      {resolvedAuthorName}
                    </h3>
                    {resolvedAuthorLifespan && (
                      <p className="text-xs text-[#78716C] dark:text-[#A8A095] mt-0.5">
                        {resolvedAuthorLifespan}
                      </p>
                    )}
                  </div>
                  <p className="text-xs sm:text-[13px] leading-relaxed text-[#44403C] dark:text-[#D6CFC4]">
                    {resolvedAuthorDetails}
                  </p>
                  {resolvedPublisher && (
                    <div className="pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924] flex items-start gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      <Building2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#B45309]" />
                      <span>
                        <strong className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                          Publisher:
                        </strong>{' '}
                        {resolvedPublisher}
                      </span>
                    </div>
                  )}
                </section>
              </div>

              {resolvedToc.length > 0 && (
                <section className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1C1917] p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74]">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Table of Contents</span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#78716C] dark:text-[#A8A095]">
                      {resolvedToc.length} entries
                    </span>
                  </div>
                  <ol className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 max-h-44 overflow-y-auto pr-1 text-xs">
                    {resolvedToc.map((entry, idx) => (
                      <li
                        key={`${entry.title}-${idx}`}
                        className="flex items-baseline justify-between gap-2 py-1 border-b border-[#EBE6DF]/70 dark:border-[#2E2924]/70"
                      >
                        <span className="truncate text-[#292524] dark:text-[#E7E1D6]">
                          <span className="font-mono text-[11px] text-[#78716C] dark:text-[#A8A095] mr-1.5">
                            {idx + 1}.
                          </span>
                          {entry.title}
                        </span>
                        {entry.page ? (
                          <span className="font-mono tabular-nums text-[11px] text-[#78716C] dark:text-[#A8A095] shrink-0">
                            p. {entry.page}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              {/* Initial Pages Preview */}
              <section className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1C1917] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74]">
                    <FileText className="w-3.5 h-3.5" />
                    <span>Initial Pages Preview</span>
                  </div>

                  {hasBothPreviewModes && (
                    <div className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewSourceTab('images');
                          setPreviewPageIdx(0);
                        }}
                        className={`h-7 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                          previewSourceTab === 'images'
                            ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                            : 'text-[#57534E] dark:text-[#B8B0A4]'
                        }`}
                      >
                        <ImageIcon className="w-3 h-3" />
                        Scan Pages ({initialImages.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewSourceTab('text');
                          setPreviewPageIdx(0);
                        }}
                        className={`h-7 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                          previewSourceTab === 'text'
                            ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                            : 'text-[#57534E] dark:text-[#B8B0A4]'
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        Text Excerpts ({initialExcerpts.length})
                      </button>
                    </div>
                  )}
                </div>

                {showImagePreview && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                      {initialImages.map((imgUrl, idx) => (
                        <button
                          key={imgUrl}
                          type="button"
                          onClick={() => setPreviewPageIdx(idx)}
                          className={`group rounded-lg overflow-hidden border text-left transition-all cursor-pointer ${
                            previewPageIdx === idx
                              ? 'border-[#B45309] ring-2 ring-[#B45309]/30'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] hover:border-[#9A3412]/60'
                          }`}
                        >
                          <div className="aspect-[3/4] bg-[#EBE6DF] dark:bg-[#26221E] overflow-hidden">
                            {failedPreviewImgIdx[idx] ? (
                              <div className="w-full h-full flex items-center justify-center p-2 text-center text-[11px] text-[#78716C]">
                                Page {idx + 1} unavailable
                              </div>
                            ) : (
                                <img
                                  src={imgUrl}
                                  alt={`${book.title} preview page ${idx + 1}`}
                                  onError={() =>
                                    setFailedPreviewImgIdx((prev) => ({ ...prev, [idx]: true }))
                                  }
                                  className="w-full h-full object-contain bg-white group-hover:scale-[1.02] transition-transform"
                                />
                            )}
                          </div>
                          <div className="px-2 py-1 bg-[#F3EFE6]/80 dark:bg-[#201D1A] text-[11px] font-mono text-[#57534E] dark:text-[#B8B0A4]">
                            Page {idx + 1}
                          </div>
                        </button>
                      ))}
                    </div>

                    {initialImages[previewPageIdx] && (
                      <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF]/60 dark:bg-[#12100E] p-3 flex flex-col items-center gap-2">
                        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={previewPageIdx <= 0}
                              onClick={() => setPreviewPageIdx((i) => Math.max(0, i - 1))}
                              aria-label="Previous preview page"
                              className="h-6 w-6 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <span className="font-mono">
                              Opening Page {previewPageIdx + 1} of {initialImages.length}
                            </span>
                            <button
                              type="button"
                              disabled={previewPageIdx >= initialImages.length - 1}
                              onClick={() =>
                                setPreviewPageIdx((i) => Math.min(initialImages.length - 1, i + 1))
                              }
                              aria-label="Next preview page"
                              className="h-6 w-6 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={handleOpenScanTab}
                            className="text-[#9A3412] dark:text-[#FDBA74] font-medium hover:underline cursor-pointer"
                          >
                            Load complete book scan →
                          </button>
                        </div>

                        {failedPreviewImgIdx[previewPageIdx] ? (
                          <div className="w-full max-w-md py-8 px-4 text-center space-y-2.5">
                            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                              Preview scan image for page {previewPageIdx + 1} could not be fetched.
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setFailedPreviewImgIdx((prev) => {
                                    const next = { ...prev };
                                    delete next[previewPageIdx];
                                    return next;
                                  })
                                }
                                className="h-7 px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Retry Image
                              </button>
                              {initialExcerpts.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewSourceTab('text');
                                    setPreviewPageIdx(0);
                                  }}
                                  className="h-7 px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  Read Text Excerpts
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={handleOpenScanTab}
                                className="h-7 px-2.5 rounded bg-[#B45309] text-[#FBF9F5] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ScanLine className="w-3 h-3" />
                                Full Scan
                              </button>
                            </div>
                          </div>
                        ) : (
                          <img
                            src={initialImages[previewPageIdx]}
                            alt={`${book.title} selected initial page ${previewPageIdx + 1}`}
                            onError={() =>
                              setFailedPreviewImgIdx((prev) => ({
                                ...prev,
                                [previewPageIdx]: true,
                              }))
                            }
                            className="max-h-[460px] w-auto rounded border border-[#D6CEBE] dark:border-[#3A342E] shadow-sm bg-white"
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}

                {showTextPreview && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {initialExcerpts.map((ex, idx) => (
                        <button
                          key={`${ex.pageNumber}-${idx}`}
                          type="button"
                          onClick={() => setPreviewPageIdx(idx)}
                          className={`h-7 px-2.5 rounded border text-xs font-medium cursor-pointer transition-colors ${
                            previewPageIdx === idx
                              ? 'border-[#B45309] bg-[#B45309] text-[#FBF9F5]'
                              : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#26221E] text-[#57534E] dark:text-[#D6CFC4] hover:border-[#9A3412]/50'
                          }`}
                        >
                          {ex.label}
                        </button>
                      ))}
                    </div>

                    {initialExcerpts[previewPageIdx] && (
                      <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/45 dark:bg-[#141210] p-4 sm:p-5">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#78716C] dark:text-[#A8A095] mb-2.5 pb-2 border-b border-[#E5DEC9] dark:border-[#2E2924]">
                          <span>{initialExcerpts[previewPageIdx].label} · Opening Excerpt</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={previewPageIdx <= 0}
                              onClick={() => setPreviewPageIdx((i) => Math.max(0, i - 1))}
                              aria-label="Previous text excerpt"
                              className="h-6 w-6 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                            >
                              <ChevronLeft className="w-3 h-3" />
                            </button>
                            <span>
                              {previewPageIdx + 1} / {initialExcerpts.length}
                            </span>
                            <button
                              type="button"
                              disabled={previewPageIdx >= initialExcerpts.length - 1}
                              onClick={() =>
                                setPreviewPageIdx((i) => Math.min(initialExcerpts.length - 1, i + 1))
                              }
                              aria-label="Next text excerpt"
                              className="h-6 w-6 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                            >
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <p className="font-serif text-sm sm:text-[15px] leading-7 text-[#1C1917] dark:text-[#EFEAE1] whitespace-pre-wrap">
                          {initialExcerpts[previewPageIdx].text}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {!previewLoading && !showImagePreview && !showTextPreview && (
                  <div className="rounded-lg border border-dashed border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/40 dark:bg-[#141210] p-5 text-center space-y-3">
                    <p className="text-xs sm:text-sm text-[#57534E] dark:text-[#B8B0A4]">
                      Lightweight page thumbnails are not indexed separately for this source edition.
                      Initiate a full scan to stream the complete pages directly.
                    </p>
                    <button
                      type="button"
                      onClick={handleOpenScanTab}
                      className="h-9 px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <ScanLine className="w-3.5 h-3.5" />
                      Initiate Full Scan
                    </button>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {/* FULL SCAN VIEWER */}
        {activeTab === 'scan' && (
          <>
            {/* Navigation, Page Slider, View Mode & Zoom Strip */}
            {!loading && payload && (
              <div className="px-4 py-2 border-b border-[#EBE6DF] dark:border-[#2E2924] bg-[#FBF9F5] dark:bg-[#1B1815] flex flex-col gap-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pageNumber <= 1}
                      onClick={() => {
                        setImgLoadError(false);
                        setPageNumber((p) => Math.max(1, p - 1));
                      }}
                      aria-label="Previous scan page"
                      className="h-8 px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        commitScanPageJump(pageJumpInput);
                        pageJumpInputRef.current?.blur();
                      }}
                      className="flex items-center gap-1 text-xs font-mono tabular-nums px-1"
                    >
                      <span>Page</span>
                      <input
                        ref={pageJumpInputRef}
                        type="text"
                        inputMode="numeric"
                        enterKeyHint="go"
                        autoComplete="off"
                        value={pageJumpInput}
                        onFocus={(e) => {
                          pageJumpFocusedRef.current = true;
                          e.currentTarget.select();
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setPageJumpInput(raw);
                          if (pageJumpDebounceRef.current) {
                            clearTimeout(pageJumpDebounceRef.current);
                          }
                          const normalized = normalizeLocalizedDigits(raw).trim();
                          if (/^\d+$/.test(normalized)) {
                            const parsed = Number.parseInt(normalized, 10);
                            if (Number.isFinite(parsed) && parsed >= 1 && parsed <= maxPages) {
                              pageJumpDebounceRef.current = setTimeout(() => {
                                setImgLoadError(false);
                                setPageNumber(parsed);
                              }, 240);
                            }
                          }
                        }}
                        onBlur={() => {
                          pageJumpFocusedRef.current = false;
                          commitScanPageJump(pageJumpInput);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            if (pageJumpDebounceRef.current) {
                              clearTimeout(pageJumpDebounceRef.current);
                              pageJumpDebounceRef.current = null;
                            }
                            setPageJumpInput(String(pageNumber));
                            e.currentTarget.blur();
                          }
                        }}
                        aria-label="Jump to scan page"
                        className="w-14 h-7 px-1.5 text-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs focus:outline-none focus:ring-2 focus:ring-[#B45309]/40 focus:border-[#B45309]"
                      />
                      <span>/ {maxPages}</span>
                    </form>

                    <button
                      type="button"
                      disabled={pageNumber >= maxPages}
                      onClick={() => {
                        setImgLoadError(false);
                        setPageNumber((p) => Math.min(maxPages, p + 1));
                      }}
                      aria-label="Next scan page"
                      className="h-8 px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">

                    <button
                      type="button"
                      onClick={() => setZoomPercent((z) => Math.max(70, z - 15))}
                      aria-label="Zoom out scan"
                      className="w-8 h-8 rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-xs font-mono tabular-nums w-11 text-center">
                      {zoomPercent}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoomPercent((z) => Math.min(180, z + 15))}
                      aria-label="Zoom in scan"
                      className="w-8 h-8 rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {maxPages > 2 && (
                  <input
                    type="range"
                    min={1}
                    max={maxPages}
                    value={pageNumber}
                    onChange={(e) => {
                      setImgLoadError(false);
                      setPageNumber(Number(e.target.value));
                    }}
                    aria-label="Slide across all book pages"
                    className="w-full h-1.5 accent-[#B45309] cursor-pointer"
                  />
                )}
              </div>
            )}

            {/* Scan Page Viewport */}
            <div
              ref={scanViewportRef}
              className="flex-1 overflow-y-auto bg-[#EBE6DF]/65 dark:bg-[#12100E] p-3 sm:p-5 flex flex-col items-center"
            >
              {loading && (
                <div className="my-auto w-full max-w-md p-5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3 text-center">
                  <Loader2 className="w-6 h-6 animate-spin text-[#B45309] mx-auto" />
                  <p className="text-sm font-medium">
                    {progress?.stage || `Loading original scan PDF for ${book.title}…`}
                  </p>
                  <div className="w-full h-1.5 bg-[#D6CEBE] dark:bg-[#3A342E] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#B45309] transition-all duration-150"
                      style={{ width: `${progress?.percent ?? 22}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                    Streaming complete website original PDF page-by-page without OCR.
                  </p>
                </div>
              )}

              {!loading && error && (
                <div className="my-auto max-w-md p-5 rounded-lg border border-[#9A3412]/40 bg-[#FEF2F2] dark:bg-[#2D1816] text-center space-y-3">
                  <p className="text-sm font-semibold text-[#9A3412] dark:text-[#FCA5A5]">
                    Unable to load scan copy
                  </p>
                  <p className="text-xs text-[#57534E] dark:text-[#D6CFC4]">{error}</p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('overview')}
                      className="h-8 px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium cursor-pointer"
                    >
                      Back to Overview
                    </button>
                    <button
                      type="button"
                      onClick={onInitiateFullScan}
                      className="h-8 px-3 rounded bg-[#B45309] text-[#FBF9F5] text-xs font-medium cursor-pointer"
                    >
                      Retry Full Scan
                    </button>
                  </div>
                </div>
              )}

              {!loading && !error && !payload && (
                <div className="my-auto max-w-md p-6 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-center space-y-3">
                  <ScanLine className="w-7 h-7 text-[#B45309] mx-auto" />
                  <p className="text-sm font-semibold">Full Scan Not Started Yet</p>
                  <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    Click below to stream the full original pages without OCR.
                  </p>
                  <button
                    type="button"
                    onClick={onInitiateFullScan}
                    className="h-9 px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ScanLine className="w-3.5 h-3.5" />
                    Initiate Full Scan
                  </button>
                </div>
              )}

              {!loading && !error && payload?.mode === 'pdf' && payload.pdfBlob && (
                <div className="w-full flex flex-col items-center">
                  {visiblePageNumbers.map((pgNum) => (
                    <div key={`wrap-${book.id}`} className="w-full flex flex-col items-center gap-1">
                      <ErrorBoundary
                        scope="Scan PDF Viewer"
                        compact
                        resetKeys={[book.id, pgNum, zoomPercent, scanRetryNonce]}
                        onReset={() => setScanRetryNonce((n) => n + 1)}
                      >
                        <PdfPageCanvas
                          pdfBlob={payload.pdfBlob!}
                          pageNumber={pgNum}
                          zoomPercent={zoomPercent}
                          prefetchStepSize={1}
                          enablePrefetch={true}
                          isActive={activeTab === 'scan'}
                          onTotalPages={(total) => setTotalPages(total)}
                        />
                      </ErrorBoundary>
                    </div>
                  ))}
                </div>
              )}

              {!loading && !error && isScanImages && payload?.scanImageUrls && (
                <div className="w-full overflow-x-auto">
                  {visiblePageNumbers.map((pgNum) => {
                    const imgUrl = payload.scanImageUrls![pgNum - 1];
                    const zoomedWidthPx = Math.round((zoomPercent / 105) * 840);
                    return (
                      <div
                        key={pgNum}
                        className="mx-auto border border-[#D6CEBE] dark:border-[#3A342E] rounded bg-[#FBF9F5] shadow-sm overflow-hidden"
                        style={
                          zoomPercent > 105
                            ? { width: `${zoomedWidthPx}px`, maxWidth: 'none' }
                            : { width: `${Math.min(100, Math.round((zoomPercent / 105) * 86))}%`, maxWidth: '860px' }
                        }
                      >
                        {imgLoadError ? (
                          <div className="p-10 text-center text-xs text-[#57534E]">
                            Page {pgNum} scan unavailable. Click Save File (PDF) below to compile available scan pages.
                          </div>
                        ) : (
                          <img
                            src={imgUrl}
                            alt={`${book.title} scanned page ${pgNum}`}
                            onError={() => setImgLoadError(true)}
                            className="w-full h-auto block"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Buy Printed Copy Cross-Link + Optional Modal Footer AdSlot */}
        <div className="px-4 py-2 border-t border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#1B1815] space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 text-[#57534E] dark:text-[#B8B0A4]">
              <ShoppingBag className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
              <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                Buy Printed Copy:
              </span>
              {buildAffiliatePlatformLinks({
                title: book.title,
                author: book.author,
              })
                .slice(0, 3)
                .map((p) => (
                  <a
                    key={p.id}
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    onClick={() =>
                      trackRevenueEvent({
                        type: 'affiliate_click',
                        platform: p.id,
                        bookId: book.id,
                        bookTitle: book.title,
                        source: 'quick_view_modal',
                      })
                    }
                    className="h-[24px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    {p.shortLabel}
                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                  </a>
                ))}
            </div>

            {onOpenStoreWithBook && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenStoreWithBook(book.title);
                }}
                className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline whitespace-nowrap cursor-pointer"
              >
                Compare All 9 Stores →
              </button>
            )}
          </div>

          <AdSlot
            isProUser={isProUser}
            placement="modal_footer"
            slotId="quickview-modal-footer"
            onUpgradeClick={() => {
              onClose();
              onOpenProModal?.();
            }}
          />
        </div>

        {/* Action Footer */}
        <div className="px-4 py-3 border-t border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'overview' && !payload && (
              <button
                type="button"
                disabled={loading}
                onClick={handleOpenScanTab}
                className="h-[38px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-50 text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanLine className="w-3.5 h-3.5" />
                )}
                Initiate Full Scan
              </button>
            )}

            <button
              type="button"
              disabled={downloadingFile || isPending('download-pdf')}
              aria-busy={downloadingFile || isPending('download-pdf')}
              onClick={() => void runLocked('download-pdf', () => onDownloadPdf(book))}
              className={`h-[38px] px-4 rounded-md ${
                activeTab === 'overview' && !payload
                  ? 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] text-[#1C1917] dark:text-[#F5F2EB]'
                  : 'bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5]'
              } disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors`}
            >
              {downloadingFile || isPending('download-pdf') ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Save Complete PDF
            </button>

            <button
              type="button"
              onClick={() =>
                void runLocked(
                  'open-save-modal',
                  () => {
                    onClose();
                    onOpenSaveFileModal(book);
                  },
                  { cooldownMs: 300 }
                )
              }
              className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Languages className="w-3.5 h-3.5 text-[#9A3412]" />
              Save Translated File
            </button>

            <button
              type="button"
              disabled={isPending('open-full-reader')}
              aria-busy={isPending('open-full-reader')}
              onClick={() =>
                void runLocked(
                  'open-full-reader',
                  () => {
                    onClose();
                    return onOpenFullPrintReader(book);
                  },
                  { cooldownMs: 300 }
                )
              }
              className="h-[38px] px-3.5 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Open Full Reader (No OCR)
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
