import React, { useState } from 'react';
import { CheckCircle2, Circle, Headphones, Trash2, Volume2, X } from 'lucide-react';
import { speakPhraseOnce, unlockAudioPlayback } from '../services/audiobookEngine';
import type { BookmarkRecord, BookRecord, VocabularyRecord } from '../types';

interface DrawerPanelProps {
  open: boolean;
  book: BookRecord | null;
  activeChapterIndex: number;
  bookmarks: BookmarkRecord[];
  vocabulary: VocabularyRecord[];
  onClose: () => void;
  onSelectChapter: (chapterIndex: number) => void;
  onListenChapter: (chapterIndex: number) => void;
  onJumpToBookmark: (bookmark: BookmarkRecord) => void;
  onDeleteBookmark: (id: string) => void;
  onToggleVocabMastered: (id: string) => void;
  onDeleteVocab: (id: string) => void;
}

type DrawerTab = 'chapters' | 'bookmarks' | 'vocabulary';

export const DrawerPanel: React.FC<DrawerPanelProps> = ({
  open,
  book,
  activeChapterIndex,
  bookmarks,
  vocabulary,
  onClose,
  onSelectChapter,
  onListenChapter,
  onJumpToBookmark,
  onDeleteBookmark,
  onToggleVocabMastered,
  onDeleteVocab,
}) => {
  const [tab, setTab] = useState<DrawerTab>('chapters');

  if (!open) return null;

  const bookBookmarks = book
    ? bookmarks.filter((b) => b.bookId === book.id)
    : bookmarks;

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/35 backdrop-blur-[1px]"
      />

      {/* Slide-over Drawer */}
      <aside
        aria-label="Chapters, Bookmarks, and Vocabulary"
        className="relative z-10 w-[330px] max-w-[88vw] h-full bg-[#FBF9F5] dark:bg-[#1B1815] border-r border-[#D6CEBE] dark:border-[#3A342E] flex flex-col shadow-2xl"
      >
        <div className="h-[52px] px-4 border-b border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <span className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB] truncate block">
              {book ? book.title : 'BhashaBook Study'}
            </span>
            {book && (
              <span className="text-[11px] font-mono text-[#57534E] dark:text-[#B8B0A4] tabular-nums block">
                {book.totalPages || book.chapters.length} pages · {book.chapters.length} chapters
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Sub-tabs */}
        <div className="p-2 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] grid grid-cols-3 gap-1 shrink-0">
          {(
            [
              { id: 'chapters', label: 'Chapters', count: book?.chapters.length || 0 },
              { id: 'bookmarks', label: 'Bookmarks', count: bookBookmarks.length },
              { id: 'vocabulary', label: 'Vocab', count: vocabulary.length },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`h-[34px] px-2 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              {item.label} ({item.count})
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto bb-main-scroll p-3 space-y-2">
          {tab === 'chapters' && (
            <>
              {!book ? (
                <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] p-3">
                  Open a book from Library or World Books to view chapters.
                </p>
              ) : (
                book.chapters.map((ch) => {
                  const active = ch.index === activeChapterIndex;
                  return (
                    <div
                      key={ch.index}
                      className={`p-2.5 rounded-md border flex items-center justify-between gap-2 ${
                        active
                          ? 'border-[#9A3412] bg-[#F3EFE6] dark:bg-[#2B221C]'
                          : 'border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectChapter(ch.index);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] line-clamp-2">
                          {ch.title}
                        </div>
                        <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] font-mono tabular-nums mt-0.5">
                          Ch {ch.index + 1} · {ch.wordCount.toLocaleString()} words
                          {ch.startPage
                            ? ch.endPage && ch.endPage > ch.startPage
                              ? ` · p. ${ch.startPage}–${ch.endPage}`
                              : ` · p. ${ch.startPage}`
                            : ''}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          unlockAudioPlayback();
                          onListenChapter(ch.index);
                          onClose();
                        }}
                        aria-label={`Listen to ${ch.title}`}
                        className="h-[34px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <Headphones className="w-3.5 h-3.5" />
                        Listen
                      </button>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'bookmarks' && (
            <>
              {bookBookmarks.length === 0 ? (
                <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] p-3">
                  No bookmarks yet. Tap “Bookmark Sentence” while reading to pin a passage.
                </p>
              ) : (
                bookBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="p-3 rounded-md border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] truncate">
                        {bm.chapterTitle}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteBookmark(bm.id)}
                        aria-label="Remove bookmark"
                        className="p-1 rounded text-[#78716C] dark:text-[#A8A095] hover:text-[#9A3412] dark:hover:text-[#FDBA74] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToBookmark(bm);
                        onClose();
                      }}
                      className="text-left w-full cursor-pointer"
                    >
                      <p className="font-serif text-xs text-[#1C1917] dark:text-[#F5F2EB] line-clamp-3 leading-relaxed">
                        “{bm.excerpt}”
                      </p>
                      <span className="text-[10px] font-mono text-[#57534E] dark:text-[#B8B0A4] mt-1 inline-block">
                        {bm.pageNumber ? `Page ${bm.pageNumber} · ` : ''}Sentence #{bm.sentenceIndex + 1} · Jump to passage
                      </span>
                    </button>
                  </div>
                ))
              )}
            </>
          )}

          {tab === 'vocabulary' && (
            <>
              {vocabulary.length === 0 ? (
                <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] p-3">
                  No vocabulary flashcards yet. Double-click any word in the Reader to translate and save it.
                </p>
              ) : (
                vocabulary.map((item) => (
                  <div
                    key={item.id}
                    className={`p-3 rounded-md border space-y-2 ${
                      item.mastered
                        ? 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412]/70 opacity-85'
                        : 'border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-serif text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB] break-words">
                          {item.word}
                        </div>
                        <div className="font-serif text-sm text-[#9A3412] dark:text-[#FDBA74] break-words">
                          {item.translation}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            unlockAudioPlayback();
                            speakPhraseOnce(item.word, item.sourceLang);
                          }}
                          aria-label={`Pronounce ${item.word}`}
                          className="p-1.5 rounded text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteVocab(item.id)}
                          aria-label={`Delete ${item.word}`}
                          className="p-1.5 rounded text-[#78716C] dark:text-[#A8A095] hover:text-[#9A3412] dark:hover:text-[#FDBA74] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {item.contextSentence && (
                      <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] line-clamp-2">
                        “{item.contextSentence}”
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-1 border-t border-[#EBE6DF] dark:border-[#2E2924]">
                      <span className="text-[10px] text-[#78716C] dark:text-[#A8A095] truncate max-w-[160px]">
                        {item.bookTitle}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleVocabMastered(item.id)}
                        className="text-[11px] font-medium flex items-center gap-1 text-[#1C1917] dark:text-[#F5F2EB] hover:text-[#9A3412] dark:hover:text-[#FDBA74] cursor-pointer"
                      >
                        {item.mastered ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#14532D] dark:text-[#4ADE80]" />
                            Mastered
                          </>
                        ) : (
                          <>
                            <Circle className="w-3.5 h-3.5 text-[#78716C] dark:text-[#A8A095]" />
                            Mark Mastered
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
