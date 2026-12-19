import React, { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, Tag } from 'lucide-react';
import { buildUnifiedGenreOptions } from '../services/searchRelevance';
import { WORLD_BOOK_CATEGORIES, WORLD_BOOK_GENRE_GROUPS } from '../types';

interface UnifiedGenreFilterProps {
  activeCategory: string;
  activeGenreGroup: string;
  showAllGenres: boolean;
  matchedCategories: string[];
  onSelectCategory: (category: string) => void;
  onSelectGenreGroup: (groupId: string, options?: { preserveCategory?: boolean }) => void;
  onToggleShowAll: () => void;
}

export const UnifiedGenreFilter: React.FC<UnifiedGenreFilterProps> = ({
  activeCategory,
  activeGenreGroup,
  showAllGenres,
  matchedCategories,
  onSelectCategory,
  onSelectGenreGroup,
  onToggleShowAll,
}) => {
  const stripScrollRef = useRef<HTMLDivElement | null>(null);

  const activeGroup = useMemo(
    () => WORLD_BOOK_GENRE_GROUPS.find((g) => g.id === activeGenreGroup) || WORLD_BOOK_GENRE_GROUPS[0],
    [activeGenreGroup]
  );

  // Merge all genre options from groups, query matches, and active selection into one deduplicated array
  const unifiedGenres = useMemo(
    () =>
      buildUnifiedGenreOptions({
        allCategories: WORLD_BOOK_CATEGORIES,
        groupCategories: activeGroup.categories,
        matchedCategories: activeGenreGroup === 'all' ? matchedCategories : [],
        activeCategory,
      }),
    [activeGroup, activeGenreGroup, matchedCategories, activeCategory]
  );

  const compactLimit = 16;
  const isCompactAllView = activeGenreGroup === 'all' && !showAllGenres;
  const visibleGenres = useMemo(
    () => (isCompactAllView ? unifiedGenres.slice(0, compactLimit) : unifiedGenres),
    [isCompactAllView, unifiedGenres]
  );
  const hiddenGenreCount = Math.max(0, unifiedGenres.length - visibleGenres.length);

  const scrollStrip = (direction: 'left' | 'right') => {
    if (!stripScrollRef.current) return;
    stripScrollRef.current.scrollBy({
      left: direction === 'left' ? -260 : 260,
      behavior: 'smooth',
    });
  };

  return (
    <div
      aria-label="Unified genre filter bar"
      className="p-3.5 sm:p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3"
    >
      {/* Unified Header Row: Genre Group Tabs + All 40 Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EBE6DF] dark:border-[#322D28]">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider uppercase text-[#78716C] dark:text-[#A8A095] shrink-0 mr-1">
            <Tag className="w-3 h-3" />
            Genres
          </span>

          {WORLD_BOOK_GENRE_GROUPS.map((group) => {
            const active = activeGenreGroup === group.id;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => onSelectGenreGroup(group.id)}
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

        <button
          type="button"
          onClick={() => {
            if (activeGenreGroup !== 'all') {
              onSelectGenreGroup('all', { preserveCategory: true });
              if (!showAllGenres) onToggleShowAll();
              return;
            }
            onToggleShowAll();
          }}
          className={`h-[30px] px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            showAllGenres && activeGenreGroup === 'all'
              ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5] dark:border-[#F5F2EB] dark:bg-[#F5F2EB] dark:text-[#161412]'
              : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          All {WORLD_BOOK_CATEGORIES.length}
        </button>
      </div>

      {/* Single Deduplicated Genre Filter Array */}
      {isCompactAllView ? (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => scrollStrip('left')}
            aria-label="Scroll genres left"
            className="w-7 h-8 flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div
            ref={stripScrollRef}
            className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            {visibleGenres.map((category) => {
              const active = category === activeCategory;
              const isMatched = matchedCategories.includes(category);
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => onSelectCategory(category)}
                  className={`h-[30px] px-2.5 rounded border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#B45309] border-[#B45309] text-[#FBF9F5]'
                      : isMatched
                      ? 'bg-[#FEF3C7]/70 dark:bg-[#2D2016] border-[#B45309]/50 text-[#9A3412] dark:text-[#FDBA74]'
                      : 'bg-[#F3EFE6]/70 dark:bg-[#2A2622] border-[#D6CEBE] dark:border-[#3A342E] text-[#44403C] dark:text-[#D6CFC4] hover:border-[#B45309]/50'
                  }`}
                >
                  {category}
                </button>
              );
            })}

            {hiddenGenreCount > 0 && (
              <button
                type="button"
                onClick={onToggleShowAll}
                className="h-[30px] px-2.5 rounded border border-dashed border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                +{hiddenGenreCount} more genres
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => scrollStrip('right')}
            aria-label="Scroll genres right"
            className="w-7 h-8 flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] shrink-0 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleGenres.map((category) => {
            const active = category === activeCategory;
            const isMatched = matchedCategories.includes(category);
            return (
              <button
                key={category}
                type="button"
                onClick={() => onSelectCategory(category)}
                className={`h-[30px] px-2.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#B45309] border-[#B45309] text-[#FBF9F5]'
                    : isMatched
                    ? 'bg-[#FEF3C7]/70 dark:bg-[#2D2016] border-[#B45309]/50 text-[#9A3412] dark:text-[#FDBA74]'
                    : 'bg-[#F3EFE6]/70 dark:bg-[#2A2622] border-[#D6CEBE] dark:border-[#3A342E] text-[#44403C] dark:text-[#D6CFC4] hover:border-[#B45309]/50'
                }`}
              >
                {category}
              </button>
            );
          })}

          {activeGenreGroup === 'all' && showAllGenres && (
            <button
              type="button"
              onClick={onToggleShowAll}
              className="h-[30px] px-2.5 rounded border border-dashed border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] whitespace-nowrap cursor-pointer transition-colors"
            >
              Show fewer genres
            </button>
          )}
        </div>
      )}
    </div>
  );
};
