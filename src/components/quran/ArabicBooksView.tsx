import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  ExternalLink,
  Loader2,
  Search,
  Volume2,
} from 'lucide-react';
import {
  fetchArabicIslamicBooks,
  type ArabicBookCategory,
  type ArabicIslamicBookItem,
} from '../../services/quranPlatform';
import type { QuranBookmarkItem } from '../../services/quranOfflineStore';
import { unlockAudioPlayback } from '../../services/audiobookEngine';

interface ArabicBooksViewProps {
  bookmarks: QuranBookmarkItem[];
  onToggleBookmark: (item: QuranBookmarkItem) => void;
  onListenTranslated: (sentences: string[], langCode: string, title: string) => void;
}

const CATEGORIES: Array<{ id: ArabicBookCategory; label: string }> = [
  { id: 'all', label: 'All Islamic & Arabic' },
  { id: 'tafsir', label: 'Tafsir Books' },
  { id: 'hadith', label: 'Hadith Books' },
  { id: 'seerah', label: 'Seerah & History' },
  { id: 'fiqh', label: 'Fiqh & Usool' },
  { id: 'arabic_literature', label: 'Arabic Literature' },
];

export const ArabicBooksView: React.FC<ArabicBooksViewProps> = ({
  bookmarks,
  onToggleBookmark,
  onListenTranslated,
}) => {
  const [category, setCategory] = useState<ArabicBookCategory>('all');
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [books, setBooks] = useState<ArabicIslamicBookItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchArabicIslamicBooks({
      query: submittedQuery,
      category,
      signal: ctrl.signal,
    })
      .then((res) => {
        if (!ctrl.signal.aborted) setBooks(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Unable to reach Arabic book repositories right now.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [category, submittedQuery]);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Global Arabic & Islamic Books Library
            </h2>
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              Legally accessible classical Tafsir, Hadith, Seerah, Fiqh & Arabic literature via Internet Archive & Open Library.
            </p>
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => {
            const active = category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`h-[34px] px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622]'
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        {/* Search Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedQuery(query);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, Arabic book, author (e.g., Ibn Kathir, Al-Tabari, Ar-Raheeq, Riyadh)..."
              aria-label="Search Arabic Islamic Books"
              className="w-full h-[38px] pl-8 pr-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB]"
            />
          </div>
          <button
            type="submit"
            className="h-[38px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Search Books
          </button>
        </form>
      </div>

      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <Loader2 className="w-4 h-4 animate-spin text-[#9A3412]" />
          Discovering Arabic & Islamic library editions...
        </div>
      ) : error ? (
        <div className="p-4 rounded-lg border border-[#9A3412]/40 bg-[#F3EFE6] dark:bg-[#2D1816] text-xs text-[#9A3412] dark:text-[#FCA5A5]">
          {error}
        </div>
      ) : books.length === 0 ? (
        <div className="p-6 text-center rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#57534E] dark:text-[#B8B0A4]">
          No Arabic/Islamic volumes matched your query.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {books.map((book) => {
            const bmId = `book:${book.id}`;
            const isBookmarked = bookmarks.some((b) => b.id === bmId);
            return (
              <article
                key={book.id}
                className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex gap-3.5"
              >
                {book.coverUrl ? (
                  <img
                    src={book.coverUrl}
                    alt={book.title}
                    loading="lazy"
                    className="w-16 h-24 object-cover rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF] shrink-0"
                  />
                ) : (
                  <div className="w-16 h-24 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] flex items-center justify-center shrink-0">
                    <BookOpen className="w-5 h-5 text-[#9A3412]" />
                  </div>
                )}

                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div>
                    <h3 className="font-serif text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB] line-clamp-2">
                      {book.title}
                    </h3>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5 truncate">
                      {book.author}
                      {book.year ? ` · ${book.year}` : ''}
                      {book.volume ? ` · ${book.volume}` : ''}
                    </p>
                    <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] mt-0.5">
                      {book.sourceName} · {book.language} · {book.accessLabel}
                    </p>
                    <p className="text-xs text-[#44403C] dark:text-[#D6CEBE] mt-1.5 line-clamp-2">
                      {book.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <a
                      href={book.readUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-[30px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Read Source
                    </a>
                    {book.downloadPdfUrl && (
                      <a
                        href={book.downloadPdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        PDF
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        unlockAudioPlayback();
                        const speechLang = /[\u0600-\u06FF]/.test(book.title) ? 'ar' : 'en';
                        onListenTranslated(
                          [`${book.title}. By ${book.author}. ${book.description}`],
                          speechLang,
                          book.title
                        );
                      }}
                      className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Volume2 className="w-3 h-3" />
                      Listen
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onToggleBookmark({
                          id: bmId,
                          kind: 'book',
                          title: book.title,
                          subtitle: `${book.author} · ${book.sourceName}`,
                          url: book.readUrl,
                          createdAt: Date.now(),
                        })
                      }
                      className={`h-[30px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                        isBookmarked
                          ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                          : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
                      }`}
                    >
                      <Bookmark className="w-3 h-3" />
                      {isBookmarked ? 'Saved' : 'Save'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
