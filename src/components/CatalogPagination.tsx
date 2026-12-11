import React, { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface CatalogPaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
}

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

function buildPageTokens(currentPage: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const tokens: PageToken[] = [1];
  const leftSibling = Math.max(2, currentPage - 1);
  const rightSibling = Math.min(totalPages - 1, currentPage + 1);

  if (leftSibling > 2) {
    tokens.push('ellipsis-left');
  } else {
    for (let p = 2; p < leftSibling; p++) {
      tokens.push(p);
    }
  }

  for (let p = leftSibling; p <= rightSibling; p++) {
    tokens.push(p);
  }

  if (rightSibling < totalPages - 1) {
    tokens.push('ellipsis-right');
  } else {
    for (let p = rightSibling + 1; p < totalPages; p++) {
      tokens.push(p);
    }
  }

  tokens.push(totalPages);
  return tokens;
}

export const CatalogPagination: React.FC<CatalogPaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 40],
  itemLabel = 'books',
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const safePage = Math.max(1, Math.min(currentPage, totalPages));
  const startItem = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endItem = Math.min(totalItems, safePage * pageSize);

  const pageTokens = useMemo(
    () => buildPageTokens(safePage, totalPages),
    [safePage, totalPages]
  );

  if (totalItems === 0) return null;

  return (
    <nav
      aria-label="Book catalog pagination"
      className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] px-3.5 py-3 sm:px-4 sm:py-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
    >
      {/* Page Status & Range Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums">
          <span
            data-testid="pagination-current-page"
            className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]"
          >
            Page {safePage} of {totalPages}
          </span>
          <span aria-hidden="true" className="text-[#A8A095]">
            ·
          </span>
          <span>
            Showing {startItem}–{endItem} of {totalItems} {itemLabel}
          </span>
        </div>

        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5 text-xs text-[#57534E] dark:text-[#B8B0A4]">
            <span>Show</span>
            <select
              aria-label="Books per page"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-[30px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} / page
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Responsive Previous / Page Numbers / Next Controls */}
      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label="Previous Page"
          className="h-[38px] px-3 sm:px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#EBE6DF] dark:hover:bg-[#35302A] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-[#B45309]/40"
        >
          <ChevronLeft className="w-4 h-4 shrink-0" />
          <span>Previous Page</span>
        </button>

        {/* Compact Mobile Current Page Indicator */}
        <span className="sm:hidden inline-flex items-center justify-center h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] text-xs font-mono font-semibold tabular-nums text-[#1C1917] dark:text-[#F5F2EB]">
          {safePage} / {totalPages}
        </span>

        {/* Tablet & Desktop Numbered Pages */}
        <div className="hidden sm:flex items-center gap-1" role="list">
          {pageTokens.map((token) => {
            if (token === 'ellipsis-left' || token === 'ellipsis-right') {
              return (
                <span
                  key={token}
                  aria-hidden="true"
                  className="w-8 h-[36px] inline-flex items-center justify-center text-xs text-[#78716C] dark:text-[#A8A095] select-none"
                >
                  …
                </span>
              );
            }

            const isActive = token === safePage;
            return (
              <button
                key={token}
                type="button"
                onClick={() => onPageChange(token)}
                aria-label={`Page ${token}`}
                aria-current={isActive ? 'page' : undefined}
                className={`min-w-[36px] h-[36px] px-2.5 rounded-md text-xs font-mono font-semibold tabular-nums inline-flex items-center justify-center cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-[#B45309]/40 ${
                  isActive
                    ? 'bg-[#B45309] text-[#FBF9F5] border border-[#B45309]'
                    : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]'
                }`}
              >
                {token}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          aria-label="Next Page"
          className="h-[38px] px-3 sm:px-3.5 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-45 disabled:cursor-not-allowed text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-[#B45309]/40"
        >
          <span>Next Page</span>
          <ChevronRight className="w-4 h-4 shrink-0" />
        </button>
      </div>
    </nav>
  );
};
