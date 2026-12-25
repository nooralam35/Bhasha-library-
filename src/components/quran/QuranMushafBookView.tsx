import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Headphones,
  Highlighter,
  Loader2,
  Mic,
  ScrollText,
  StickyNote,
  Volume2,
} from 'lucide-react';
import {
  ALL_114_SURAHS,
  ALL_30_JUZ,
  stripLeadingBismillahForMushaf,
  toArabicIndicDigits,
  TOTAL_MUSHAF_PAGES,
  type QuranAyahRecord,
} from '../../data/quranMetadata';
import { groupAyahsByMushafPage } from '../../services/quranPlatform';
import type { HighlightColor, QuranNoteRecord } from '../../services/quranOfflineStore';
import { speakPhraseOnce, unlockAudioPlayback } from '../../services/audiobookEngine';

interface QuranMushafBookViewProps {
  browseBy: 'surah' | 'juz' | 'manzil' | 'ruku';
  selectedSurah: number;
  selectedJuz: number;
  ayahs: QuranAyahRecord[];
  translatedAyahs: string[];
  showTranslation: boolean;
  translating: boolean;
  effectiveLangCode: string;
  effectiveLangShortLabel: string;
  isRtlTranslation: boolean;
  arabicFontSize: number;
  lineSpacing: number;
  showTransliteration: boolean;
  activeAyahIndex: number;
  highlights: Record<string, { color: HighlightColor }>;
  notes: Record<string, QuranNoteRecord>;
  bookmarkedIds: Set<string>;
  savedJuzSet: Set<number>;
  onSelectAyah: (globalIndexInView: number) => void;
  onPlayQariAyah: (globalIndexInView: number) => void;
  onPlayReaderVoiceAyah: (globalIndexInView: number) => void;
  onInspectTafsir: (ayah: QuranAyahRecord) => void;
  onToggleBookmark: (ayah: QuranAyahRecord, resolvedTrans: string) => void;
  onCycleHighlight: (surah: number, ayah: number) => void;
  onOpenNote: (ayah: QuranAyahRecord) => void;
  onSelectJuzStep: (juzNumber: number) => void;
  onSelectSurahStep: (surahNumber: number) => void;
  onWordLookup: (word: string, contextSentence: string, x: number, y: number, srcLang: string) => void;
  onDownloadAll30Paras?: () => void;
  downloadingAllParas?: boolean;
  downloadAllProgress?: { completed: number; total: number; currentJuz: number } | null;
}

const INLINE_HIGHLIGHT_CLASSES: Record<HighlightColor, string> = {
  amber: 'bg-[#FEF3C7] dark:bg-[#78350F]/55 rounded px-1',
  emerald: 'bg-[#DCFCE7] dark:bg-[#14532D]/55 rounded px-1',
  sky: 'bg-[#E0F2FE] dark:bg-[#0C4A6E]/55 rounded px-1',
};

const MUSHAF_ARABIC_FONT =
  "font-['Noto_Naskh_Arabic','Source_Serif_4',Georgia,serif]";

const CornerFiligree: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 48 48"
    fill="none"
    className={`w-7 h-7 sm:w-8 sm:h-8 text-[#B45309]/45 dark:text-[#D97706]/40 pointer-events-none select-none ${className}`}
  >
    <path
      d="M4 44V16C4 9.373 9.373 4 16 4H44"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path
      d="M10 38V19C10 14.029 14.029 10 19 10H38"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      opacity="0.7"
    />
    <circle cx="15" cy="15" r="2.2" fill="currentColor" opacity="0.65" />
  </svg>
);

export const QuranMushafBookView: React.FC<QuranMushafBookViewProps> = ({
  browseBy,
  selectedSurah,
  selectedJuz,
  ayahs,
  translatedAyahs,
  showTranslation,
  translating,
  effectiveLangCode,
  effectiveLangShortLabel,
  isRtlTranslation,
  arabicFontSize,
  lineSpacing,
  showTransliteration,
  activeAyahIndex,
  highlights,
  notes,
  bookmarkedIds,
  savedJuzSet,
  onSelectAyah,
  onPlayQariAyah,
  onPlayReaderVoiceAyah,
  onInspectTafsir,
  onToggleBookmark,
  onCycleHighlight,
  onOpenNote,
  onSelectJuzStep,
  onSelectSurahStep,
  onWordLookup,
  onDownloadAll30Paras,
  downloadingAllParas = false,
  downloadAllProgress = null,
}) => {
  const [pageCursor, setPageCursor] = useState(0);
  const [turnDirection, setTurnDirection] = useState<'next' | 'prev' | null>(null);
  const [continuousScrollPages, setContinuousScrollPages] = useState(false);

  const pageGroups = useMemo(() => groupAyahsByMushafPage(ayahs), [ayahs]);
  const safePageCursor = Math.min(pageCursor, Math.max(0, pageGroups.length - 1));
  const pagesToRender = continuousScrollPages
    ? pageGroups
    : pageGroups.length > 0
    ? [pageGroups[safePageCursor]]
    : [];

  const ayahIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    ayahs.forEach((a, idx) => {
      m.set(`${a.surahNumber}:${a.numberInSurah}`, idx);
    });
    return m;
  }, [ayahs]);

  const activeAyah = ayahs[activeAyahIndex];
  const activeVerseKey = activeAyah ? `${activeAyah.surahNumber}:${activeAyah.numberInSurah}` : '';
  const activeAyahTrans =
    activeAyahIndex >= 0 ? translatedAyahs[activeAyahIndex] || activeAyah?.english || '' : '';

  const activeParaNum = browseBy === 'juz' ? selectedJuz : activeAyah?.juz || 1;
  const currentJuzMeta = ALL_30_JUZ[Math.max(0, Math.min(29, activeParaNum - 1))];
  const paraProgressPct = Math.round((activeParaNum / 30) * 100);

  const turnToPage = (nextCursor: number, dir: 'next' | 'prev') => {
    setTurnDirection(dir);
    setPageCursor(Math.max(0, Math.min(pageGroups.length - 1, nextCursor)));
  };

  return (
    <div className="space-y-5">
      {/* Clean 30-Para Book Chapter Navigator */}
      <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/75 dark:bg-[#201D1A] px-4 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#9A3412] dark:text-[#FDBA74]" />
              <span className="font-serif text-sm sm:text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                Complete 30-Para Quran Book (Mushaf) · Step-by-Step
              </span>
            </div>
            {currentJuzMeta && (
              <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                Para {currentJuzMeta.number} ·{' '}
                <span className={`${MUSHAF_ARABIC_FONT} font-semibold text-[#1C1917] dark:text-[#F5F2EB]`}>
                  {currentJuzMeta.nameArabic}
                </span>{' '}
                ({currentJuzMeta.nameEnglish}) · Surahs {currentJuzMeta.startSurah}:{currentJuzMeta.startAyah}–
                {currentJuzMeta.endSurah}:{currentJuzMeta.endAyah} · Pages {currentJuzMeta.startPage}–
                {currentJuzMeta.endPage}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setContinuousScrollPages((v) => !v)}
              className={`h-[34px] px-3 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                continuousScrollPages
                  ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622]'
              }`}
            >
              {continuousScrollPages ? 'Showing All Pages' : 'Page-by-Page Book'}
            </button>

            {onDownloadAll30Paras && (
              <button
                type="button"
                disabled={downloadingAllParas}
                onClick={onDownloadAll30Paras}
                className="h-[34px] px-3 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-60 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {downloadingAllParas ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Saving Para {downloadAllProgress?.currentJuz || 1}/30
                  </>
                ) : savedJuzSet.size >= 30 ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    All 30 Paras Offline
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    Save All 30 Paras Offline ({savedJuzSet.size}/30)
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Step-by-Step 30-Para Horizontal Index Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {ALL_30_JUZ.map((j) => {
            const isSelected = activeParaNum === j.number;
            const isSaved = savedJuzSet.has(j.number);
            return (
              <button
                key={j.number}
                type="button"
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  onSelectJuzStep(j.number);
                }}
                title={`Para ${j.number}: ${j.nameEnglish} (${j.nameArabic}) · Mushaf Pages ${j.startPage}–${j.endPage}`}
                className={`h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                    : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622]'
                }`}
              >
                <span className="font-mono tabular-nums">Para {j.number}</span>
                {isSaved && (
                  <Check
                    className={`w-3.5 h-3.5 ${
                      isSelected ? 'text-[#FBF9F5]' : 'text-[#15803D] dark:text-[#4ADE80]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Thin Hairline Step Progress Indicator (1..30) */}
        <div className="flex items-center gap-2.5 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
          <div className="flex-1 h-1 rounded-full bg-[#E5DEC9] dark:bg-[#2E2924] overflow-hidden">
            <div
              className="h-full bg-[#9A3412] transition-all duration-200"
              style={{ width: `${paraProgressPct}%` }}
            />
          </div>
          <span className="font-mono tabular-nums whitespace-nowrap">
            Para {activeParaNum}/30 · {pageGroups.length} Sheets
          </span>
        </div>
      </div>

      {/* Illuminated Printed Mushaf Book Spread */}
      <div className="space-y-6">
        {pagesToRender.map((page) => {
          const firstAyah = page.ayahs[0];
          const firstSurahMeta = ALL_114_SURAHS.find((s) => s.number === firstAyah?.surahNumber);
          const pageAnimClass =
            turnDirection === 'next'
              ? 'bb-page-turn-next'
              : turnDirection === 'prev'
              ? 'bb-page-turn-prev'
              : '';

          return (
            <div
              key={page.pageNumber}
              className={`grid gap-5 items-stretch ${
                showTranslation ? 'grid-cols-1 xl:grid-cols-12' : 'grid-cols-1 max-w-[880px] mx-auto'
              }`}
            >
              {/* RIGHT / PRIMARY BOOK LEAF: Illuminated Authentic Arabic Mushaf Sheet */}
              <div
                className={`${showTranslation ? 'xl:col-span-7 xl:order-2' : ''} ${pageAnimClass} relative rounded-xl border border-[#B45309]/45 dark:border-[#B45309]/50 bg-[#FDF9EF] dark:bg-[#1B1815] p-3 sm:p-4`}
              >
                {/* Delicate Manuscript Corner Ornaments */}
                <CornerFiligree className="absolute top-2.5 left-2.5" />
                <CornerFiligree className="absolute top-2.5 right-2.5 scale-x-[-1]" />
                <CornerFiligree className="absolute bottom-2.5 left-2.5 scale-y-[-1]" />
                <CornerFiligree className="absolute bottom-2.5 right-2.5 scale-[-1]" />

                <div className="h-full rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] px-5 py-5 sm:px-8 sm:py-7 flex flex-col justify-between space-y-5">
                  {/* Authentic Top Book Running Header */}
                  <div className="flex items-center justify-between text-xs pb-3 border-b border-[#E5DEC9] dark:border-[#2E2924] text-[#57534E] dark:text-[#B8B0A4]">
                    <span className="font-mono tabular-nums">
                      Page {page.pageNumber} / {TOTAL_MUSHAF_PAGES}
                    </span>
                    <span className={`${MUSHAF_ARABIC_FONT} font-semibold text-sm text-[#9A3412] dark:text-[#FDBA74]`}>
                      الجزء {toArabicIndicDigits(page.juzNumber)} · Para {page.juzNumber}
                    </span>
                    <span className={`${MUSHAF_ARABIC_FONT} font-semibold text-sm text-[#1C1917] dark:text-[#F5F2EB]`}>
                      {firstSurahMeta?.name || firstAyah?.surahName}
                    </span>
                  </div>

                  {/* Flowing Book Text with Calligraphic Surah Headings & Bismillah */}
                  <div className="space-y-6 flex-1">
                    {(() => {
                      const surahSegments: Array<{
                        surahNumber: number;
                        items: QuranAyahRecord[];
                      }> = [];
                      for (const item of page.ayahs) {
                        const last = surahSegments[surahSegments.length - 1];
                        if (!last || last.surahNumber !== item.surahNumber) {
                          surahSegments.push({ surahNumber: item.surahNumber, items: [item] });
                        } else {
                          last.items.push(item);
                        }
                      }

                      return surahSegments.map((seg) => {
                        const sMeta = ALL_114_SURAHS.find((s) => s.number === seg.surahNumber);
                        const startsWithFirstAyah = seg.items[0]?.numberInSurah === 1;
                        return (
                          <div key={`${page.pageNumber}-s-${seg.surahNumber}`} className="space-y-4">
                            {startsWithFirstAyah && sMeta && (
                              <div className="space-y-3 pt-1">
                                <div className="relative rounded-lg border border-[#B45309]/45 bg-[#F3EFE6]/90 dark:bg-[#24201C] px-5 py-3 text-center">
                                  <p
                                    className={`${MUSHAF_ARABIC_FONT} text-xl sm:text-2xl font-bold text-[#1C1917] dark:text-[#F5F2EB]`}
                                  >
                                    {sMeta.name}
                                  </p>
                                  <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
                                    Surah {sMeta.number} · {sMeta.englishName} ({sMeta.englishNameTranslation}) ·{' '}
                                    {sMeta.numberOfAyahs} Ayahs · {sMeta.revelationType}
                                  </p>
                                </div>
                                {seg.surahNumber !== 1 && seg.surahNumber !== 9 && (
                                  <p
                                    dir="rtl"
                                    className={`${MUSHAF_ARABIC_FONT} text-xl sm:text-2xl text-center text-[#9A3412] dark:text-[#FDBA74] py-1`}
                                  >
                                    بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
                                  </p>
                                )}
                              </div>
                            )}

                            <div
                              dir="rtl"
                              style={{
                                fontSize: `${arabicFontSize}px`,
                                lineHeight: Math.max(2.05, lineSpacing),
                              }}
                              onMouseUp={(e) => {
                                const sel = window.getSelection()?.toString().trim() || '';
                                if (sel.length >= 2 && sel.length <= 60 && activeAyah) {
                                  onWordLookup(sel, activeAyah.arabic, e.clientX, e.clientY, 'ar');
                                }
                              }}
                              className={`${MUSHAF_ARABIC_FONT} text-[#1C1917] dark:text-[#F5F2EB] text-justify [text-align-last:center] select-text tracking-normal`}
                            >
                              {seg.items.map((ayah) => {
                                const key = `${ayah.surahNumber}:${ayah.numberInSurah}`;
                                const idx = ayahIndexMap.get(key) ?? 0;
                                const isSelected = idx === activeAyahIndex;
                                const hl = highlights[key]?.color;
                                const { bodyText } = stripLeadingBismillahForMushaf(
                                  ayah.arabic,
                                  ayah.surahNumber,
                                  ayah.numberInSurah
                                );

                                return (
                                  <span
                                    key={key}
                                    id={`quran-ayah-${ayah.surahNumber}-${ayah.numberInSurah}`}
                                    onClick={() => onSelectAyah(idx)}
                                    title={`Click to select Ayah ${key} for Audio or Tafsir`}
                                    className={`cursor-pointer transition-colors duration-150 ${
                                      hl
                                        ? INLINE_HIGHLIGHT_CLASSES[hl]
                                        : isSelected
                                        ? 'bg-[#9A3412]/12 dark:bg-[#9A3412]/28 rounded px-1'
                                        : 'hover:bg-[#EBE6DF]/60 dark:hover:bg-[#2A2622]/70 rounded'
                                    }`}
                                  >
                                    {bodyText}{' '}
                                    <span className="inline-block text-[0.76em] text-[#9A3412] dark:text-[#FDBA74] mx-1 select-none font-semibold">
                                      ﴿{toArabicIndicDigits(ayah.numberInSurah)}﴾
                                    </span>{' '}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>

                  {/* Authentic Bottom Mushaf Page Folio Footer */}
                  <div className="pt-3 border-t border-[#E5DEC9] dark:border-[#2E2924] flex items-center justify-between text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    <span>
                      Ruku {page.ayahs[0]?.ruku}
                      {page.ayahs[page.ayahs.length - 1]?.ruku !== page.ayahs[0]?.ruku
                        ? `–${page.ayahs[page.ayahs.length - 1]?.ruku}`
                        : ''}
                    </span>
                    <span className={`${MUSHAF_ARABIC_FONT} font-semibold text-[#1C1917] dark:text-[#F5F2EB] text-sm`}>
                      ﴿ {toArabicIndicDigits(page.pageNumber)} ﴾
                    </span>
                    <span>Manzil {page.ayahs[0]?.manzil}</span>
                  </div>
                </div>
              </div>

              {/* LEFT / FACING TRANSLATION BOOK LEAF (Whitespace & Hairline Rhythm — No Box Clutter) */}
              {showTranslation && (
                <div className="xl:col-span-5 xl:order-1 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-5 sm:p-6 flex flex-col">
                  <div className="flex items-center justify-between pb-3 border-b border-[#E5DEC9] dark:border-[#2E2924] text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                      {effectiveLangShortLabel} Translation · Page {page.pageNumber}
                    </span>
                    {translating && (
                      <span className="inline-flex items-center gap-1.5 text-[#9A3412] dark:text-[#FDBA74]">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Translating...
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-[#EBE6DF] dark:divide-[#2E2924] max-h-[680px] overflow-y-auto bb-main-scroll pr-1.5 mt-1">
                    {page.ayahs.map((ayah) => {
                      const key = `${ayah.surahNumber}:${ayah.numberInSurah}`;
                      const idx = ayahIndexMap.get(key) ?? 0;
                      const isSelected = idx === activeAyahIndex;
                      const hasNote = notes[key];
                      const transText =
                        effectiveLangCode === 'hi' && ayah.hindi
                          ? ayah.hindi
                          : effectiveLangCode === 'ur' && ayah.urdu
                          ? ayah.urdu
                          : effectiveLangCode === 'en' && ayah.english
                          ? ayah.english
                          : translatedAyahs[idx] || ayah.english;

                      return (
                        <div
                          key={`tr-${key}`}
                          onClick={() => onSelectAyah(idx)}
                          className={`py-3 px-2.5 -mx-1 rounded-lg cursor-pointer transition-colors space-y-1.5 ${
                            isSelected
                              ? 'bg-[#F3EFE6] dark:bg-[#26211D]'
                              : 'hover:bg-[#F3EFE6]/55 dark:hover:bg-[#26211D]/55'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9A3412] dark:text-[#FDBA74]">
                            <span>
                              {ayah.surahEnglishName ? `${ayah.surahEnglishName} ` : ''}
                              {key}
                            </span>
                            {hasNote && (
                              <span className="text-[#57534E] dark:text-[#B8B0A4]">Note saved</span>
                            )}
                          </div>
                          {showTransliteration && ayah.transliteration && (
                            <p className="text-[11px] italic text-[#57534E] dark:text-[#B8B0A4]">
                              {ayah.transliteration}
                            </p>
                          )}
                          <p
                            dir={isRtlTranslation ? 'rtl' : 'ltr'}
                            className="font-serif text-[15px] leading-relaxed text-[#1C1917] dark:text-[#F5F2EB]"
                          >
                            {transText || '—'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Contextual Active Ayah Study Dock (Cleanly placed below Book Spread so reading opens immediately) */}
      {activeAyah && (
        <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <span className="font-mono font-semibold tabular-nums text-[#9A3412] dark:text-[#FDBA74]">
              Selected Ayah {activeAyah.surahEnglishName || `Surah ${activeAyah.surahNumber}`} {activeVerseKey}
            </span>
            <span className="text-[#57534E] dark:text-[#B8B0A4] ml-2">
              · Para {activeAyah.juz} · Page {activeAyah.page} · Ruku {activeAyah.ruku}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPlayQariAyah(activeAyahIndex)}
              className="h-[34px] px-3 rounded-lg border border-[#9A3412]/40 bg-[#9A3412]/10 hover:bg-[#9A3412]/18 text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              Recite Qari
            </button>
            <button
              type="button"
              onClick={() => onPlayReaderVoiceAyah(activeAyahIndex)}
              className="h-[34px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" />
              Reader Voice
            </button>
            {showTranslation && activeAyahTrans && (
              <button
                type="button"
                onClick={() => {
                  unlockAudioPlayback();
                  void speakPhraseOnce(activeAyahTrans, effectiveLangCode);
                }}
                className="h-[34px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                {effectiveLangShortLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => onInspectTafsir(activeAyah)}
              className="h-[34px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ScrollText className="w-3.5 h-3.5" />
              Tafsir & Words
            </button>
            <button
              type="button"
              onClick={() => onCycleHighlight(activeAyah.surahNumber, activeAyah.numberInSurah)}
              aria-label="Highlight Selected Ayah"
              className="h-[34px] w-[34px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#161412] inline-flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
            >
              <Highlighter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onOpenNote(activeAyah)}
              aria-label="Note for Selected Ayah"
              className="h-[34px] w-[34px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#161412] inline-flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
            >
              <StickyNote className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onToggleBookmark(activeAyah, activeAyahTrans)}
              aria-label="Bookmark Selected Ayah"
              className={`h-[34px] w-[34px] rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                bookmarkedIds.has(`ayah:${activeVerseKey}`)
                  ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#161412] text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Step-by-Step Book Page & Para / Surah Controls */}
      <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/85 dark:bg-[#201D1A] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        {!continuousScrollPages && pageGroups.length > 1 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePageCursor <= 0}
              onClick={() => turnToPage(safePageCursor - 1, 'prev')}
              className="h-[40px] px-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              Prev Page
            </button>
            <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4] px-1.5">
              Sheet {safePageCursor + 1} / {pageGroups.length} · p. {pageGroups[safePageCursor]?.pageNumber}
            </span>
            <button
              type="button"
              disabled={safePageCursor >= pageGroups.length - 1}
              onClick={() => turnToPage(safePageCursor + 1, 'next')}
              className="h-[40px] px-3.5 rounded-lg bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              Next Page
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            {browseBy === 'juz'
              ? `Reading Para ${selectedJuz} of 30 step-by-step`
              : `Reading Surah ${selectedSurah} of 114`}
          </span>
        )}

        <div className="flex items-center gap-2">
          {browseBy === 'juz' ? (
            <>
              <button
                type="button"
                disabled={selectedJuz <= 1}
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  onSelectJuzStep(Math.max(1, selectedJuz - 1));
                }}
                className="h-[40px] px-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Para
              </button>
              <button
                type="button"
                disabled={selectedJuz >= 30}
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  onSelectJuzStep(Math.min(30, selectedJuz + 1));
                }}
                className="h-[40px] px-4 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                Next Para ({Math.min(30, selectedJuz + 1)}/30)
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={selectedSurah <= 1}
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  onSelectSurahStep(Math.max(1, selectedSurah - 1));
                }}
                className="h-[40px] px-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Surah
              </button>
              <button
                type="button"
                disabled={selectedSurah >= 114}
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  onSelectSurahStep(Math.min(114, selectedSurah + 1));
                }}
                className="h-[40px] px-4 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                Next Surah
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
