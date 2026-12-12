import React, { useMemo } from 'react';
import { BookmarkPlus, Check, Loader2, Volume2, X } from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { speakPhraseOnce } from '../services/audiobookEngine';
import type { WordLookupState } from '../types';

interface WordPopoverProps {
  lookup: WordLookupState | null;
  isSaved: boolean;
  onClose: () => void;
  onSaveToVocabulary: (lookup: WordLookupState) => void;
}

export const WordPopover: React.FC<WordPopoverProps> = ({
  lookup,
  isSaved,
  onClose,
  onSaveToVocabulary,
}) => {
  const position = useMemo(() => {
    if (!lookup) return { left: 12, top: 64 };
    const cardWidth = Math.min(290, window.innerWidth - 24);
    const estHeight = 250;
    const pad = 12;

    const clampedLeft = Math.max(
      pad,
      Math.min(lookup.x - cardWidth / 2, window.innerWidth - cardWidth - pad)
    );

    const preferBelow = lookup.y + 18;
    const clampedTop =
      preferBelow + estHeight < window.innerHeight - 80
        ? preferBelow
        : Math.max(60, lookup.y - estHeight - 12);

    return { left: clampedLeft, top: clampedTop };
  }, [lookup]);

  if (!lookup) return null;

  const targetMeta = findWorldLanguage(lookup.targetLang);

  return (
    <div
      role="dialog"
      aria-label="Word translation lookup"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        maxWidth: '290px',
        width: 'min(290px, calc(100vw - 24px))',
      }}
      className="fixed z-50 rounded-xl border border-[#C8BEA8] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] shadow-xl p-3.5 space-y-2.5"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-[#57534E] dark:text-[#B8B0A4]">
            Tap-to-Translate · {lookup.sourceLang.toUpperCase()} → {targetMeta.shortLabel}
          </div>
          <div className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB] break-words mt-0.5">
            {lookup.word}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close lookup"
          className="p-1 rounded text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Translation Result */}
      <div className="p-2.5 rounded-md bg-[#F3EFE6] dark:bg-[#201D1A] border border-[#E5DEC9] dark:border-[#3A342E]">
        {lookup.loading ? (
          <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412] dark:text-[#EA580C]" />
            Translating…
          </div>
        ) : lookup.error ? (
          <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{lookup.error}</p>
        ) : (
          <p
            dir={targetMeta.rtl ? 'rtl' : 'ltr'}
            className="font-serif text-base font-medium text-[#9A3412] dark:text-[#FDBA74] break-words"
          >
            {lookup.translation}
          </p>
        )}
      </div>

      {/* Dual Web Speech Pronunciation Buttons */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => speakPhraseOnce(lookup.word, lookup.sourceLang)}
          className="flex-1 h-[34px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center justify-center gap-1 cursor-pointer transition-colors"
        >
          <Volume2 className="w-3.5 h-3.5" />
          Original
        </button>
        <button
          type="button"
          disabled={lookup.loading || !lookup.translation}
          onClick={() => speakPhraseOnce(lookup.translation, lookup.targetLang)}
          className="flex-1 h-[34px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-45 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center justify-center gap-1 cursor-pointer transition-colors"
        >
          <Volume2 className="w-3.5 h-3.5" />
          Translated
        </button>
      </div>

      {/* Context Sentence */}
      {lookup.contextSentence && (
        <p className="text-[11px] leading-relaxed text-[#57534E] dark:text-[#B8B0A4] line-clamp-3 border-t border-[#EBE6DF] dark:border-[#2E2924] pt-2">
          “{lookup.contextSentence}”
        </p>
      )}

      {/* Save to Vocabulary */}
      <button
        type="button"
        disabled={lookup.loading || !lookup.translation || isSaved}
        onClick={() => onSaveToVocabulary(lookup)}
        className="w-full h-[36px] rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] hover:bg-[#292524] dark:hover:bg-[#E7E1D6] disabled:bg-[#57534E] dark:disabled:bg-[#3A342E] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
      >
        {isSaved ? (
          <>
            <Check className="w-3.5 h-3.5" />
            Saved to Vocabulary
          </>
        ) : (
          <>
            <BookmarkPlus className="w-3.5 h-3.5" />
            + Save to Vocabulary
          </>
        )}
      </button>
    </div>
  );
};
