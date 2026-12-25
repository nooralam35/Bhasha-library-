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
import {
  groupAyahsByMushafPage,
} from '../../services/quranPlatform';
import type {
  HighlightColor,
  QuranNoteRecord,
} from '../../services/quranOfflineStore';
import { unlockAudioPlayback } from '../../services/audiobookEngine';
import { speakPhraseOnce } from '../../services/audiobookEngine';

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
  amber: 'bg-[#FEF3C7] dark:bg-[#78350F]/60 rounded px-1',
  emerald: 'bg-[#DCFCE7] dark:bg-[#14532D]/60 rounded px-1',
  sky: 'bg-[#E0F2FE] dark:bg-[#0C4A6E]/60 rounded px-1',
};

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
  const [continuousScrollPages, setContinuousScrollPages] = useState(false);

  const pageGroups = useMemo(() => groupAyahsByMushafPage(ayahs), [ayahs]);

  // Keep pageCursor valid when changing Surah / Para
  const safePageCursor = Math.min(pageCursor, Math.max(0, pageGroups.length - 1));
  const pagesToRender = continuousScrollPages
    ? pageGroups
    : pageGroups.length > 0
    ? [pageGroups[safePageCursor]]
    : [];

  // Map every ayah key -> its index in the parent `ayahs` array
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

  const currentJuzMeta = ALL_30_JUZ[Math.max(0, Math.min(29, (browseBy === 'juz' ? selectedJuz : activeAyah?.juz || 1) - 1))];

  return (
    <div className="space-y-4">
      {/* Step-by-Step 30 Para (Juz) Complete Book Index Strip */}
      <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#9A3412] dark:text-[#FDBA74]" />
            <span className="font-serif text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Complete 30-Para Quran Book (Mushaf) · Step-by-Step
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setContinuousScrollPages((v) => !v)}
              className={`h-[30px] px-2.5 rounded border text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                continuousScrollPages
                  ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]'
              }`}
            >
              {continuousScrollPages ? 'Showing All Pages' : 'Page-by-Page Book'}
            </button>

            {onDownloadAll30Paras && (
              <button
                type="button"
                disabled={downloadingAllParas}
                onClick={onDownloadAll30Paras}
                className="h-[30px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-60 text-[#FBF9F5] text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {downloadingAllParas ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Saving Para {downloadAllProgress?.currentJuz || 1}/30
                  </>
                ) : savedJuzSet.size >= 30 ? (
                  <>
                    <Check className="w-3 h-3" />
                    All 30 Paras Offline
                  </>
                ) : (
                  <>
                    <Download className="w-3 h-3" />
                    Save All 30 Paras Offline ({savedJuzSet.size}/30)
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* 30 Clickable Numbered Para Chapters (1..30) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {ALL_30_JUZ.map((j) => {
            const isSelected =
              browseBy === 'juz'
                ? selectedJuz === j.number
                : (activeAyah?.juz || 1) === j.number;
            const isSaved = savedJuzSet.has(j.number);
            return (
              <button
                key={j.number}
                type="button"
                onClick={() => {
                  setPageCursor(0);
                  onSelectJuzStep(j.number);
                }}
                title={`Para ${j.number}: ${j.nameEnglish} (${j.nameArabic}) · Mushaf Pages ${j.startPage}–${j.endPage}`}
                className={`h-[34px] px-2.5 rounded border text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                    : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622]'
                }`}
              >
                <span className="font-mono tabular-nums">Para {j.number}</span>
                {isSaved && (
                  <Check
                    className={`w-3 h-3 ${
                      isSelected ? 'text-[#FBF9F5]' : 'text-[#15803D] dark:text-[#4ADE80]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Current Para Summary */}
        {currentJuzMeta && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
            <span>
              Para {currentJuzMeta.number} ·{' '}
              <strong className="text-[#1C1917] dark:text-[#F5F2EB]">{currentJuzMeta.nameArabic}</strong>{' '}
              ({currentJuzMeta.nameEnglish}) · Surahs {currentJuzMeta.startSurah}:{currentJuzMeta.startAyah} –{' '}
              {currentJuzMeta.endSurah}:{currentJuzMeta.endAyah} · Mushaf Pages {currentJuzMeta.startPage}–
              {currentJuzMeta.endPage}
            </span>
            <span className="font-mono tabular-nums">
              {pageGroups.length} Mushaf Pages in View
            </span>
          </div>
        )}
      </div>

      {/* Selected Ayah Interactive Study Strip (always one tap away in Book View) */}
      {activeAyah && (
        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs">
            <span className="font-mono font-semibold text-[#9A3412] dark:text-[#FDBA74]">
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
              className="h-[30px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] inline-flex items-center gap-1 cursor-pointer"
            >
              <Headphones className="w-3 h-3" />
              Recite Qari
            </button>
            <button
              type="button"
              onClick={() => onPlayReaderVoiceAyah(activeAyahIndex)}
              className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
            >
              <Mic className="w-3 h-3" />
              Reader Voice
            </button>
            {showTranslation && activeAyahTrans && (
              <button
                type="button"
                onClick={() => {
                  unlockAudioPlayback();
                  void speakPhraseOnce(activeAyahTrans, effectiveLangCode);
                }}
                className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
              >
                <Volume2 className="w-3 h-3" />
                {effectiveLangShortLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => onInspectTafsir(activeAyah)}
              className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
            >
              <ScrollText className="w-3 h-3" />
              Tafsir & Words
            </button>
            <button
              type="button"
              onClick={() => onCycleHighlight(activeAyah.surahNumber, activeAyah.numberInSurah)}
              aria-label="Highlight Selected Ayah"
              className="h-[30px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
            >
              <Highlighter className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onOpenNote(activeAyah)}
              aria-label="Note for Selected Ayah"
              className="h-[30px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
            >
              <StickyNote className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onToggleBookmark(activeAyah, activeAyahTrans)}
              aria-label="Bookmark Selected Ayah"
              className={`h-[30px] px-2 rounded border text-[11px] cursor-pointer ${
                bookmarkedIds.has(`ayah:${activeVerseKey}`)
                  ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              <Bookmark className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Mushaf Book Pages */}
      <div className="space-y-6">
        {pagesToRender.map((page) => {
          const firstAyah = page.ayahs[0];
          const firstSurahMeta = ALL_114_SURAHS.find((s) => s.number === firstAyah?.surahNumber);

          return (
            <div
              key={page.pageNumber}
              className={`grid gap-4 ${
                showTranslation ? 'grid-cols-1 xl:grid-cols-12' : 'grid-cols-1'
              }`}
            >
              {/* RIGHT / PRIMARY BOOK LEAF: Genuine Framed Uthmani Arabic Mushaf Page */}
              <div
                className={`${
                  showTranslation ? 'xl:col-span-7 xl:order-2' : ''
                } rounded-xl border-2 border-[#B45309]/45 dark:border-[#B45309]/50 bg-[#FDF9F0] dark:bg-[#1A1714] p-2 sm:p-3 shadow-sm`}
              >
                <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] p-4 sm:p-6 space-y-4">
                  {/* Authentic Top Book Running Header */}
                  <div className="flex items-center justify-between text-xs pb-2.5 border-b border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]">
                    <span className="font-mono tabular-nums">
                      Page {page.pageNumber} / {TOTAL_MUSHAF_PAGES}
                    </span>
                    <span className="font-serif font-medium text-[#9A3412] dark:text-[#FDBA74]">
                      الجزء {toArabicIndicDigits(page.juzNumber)} · Para {page.juzNumber}
                    </span>
                    <span className="font-serif font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                      {firstSurahMeta?.name || firstAyah?.surahName}
                    </span>
                  </div>

                  {/* Flowing Book Text with Inline Ornamental Surah Headers & Bismillah */}
                  <div className="space-y-4">
                    {(() => {
                      // Group consecutive Ayahs inside this Mushaf page by Surah so every Surah start gets its banner cleanly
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
                          <div key={`${page.pageNumber}-s-${seg.surahNumber}`} className="space-y-3">
                            {startsWithFirstAyah && sMeta && (
                              <div className="space-y-2.5 py-2">
                                <div className="rounded-md border border-[#B45309]/45 bg-[#F3EFE6] dark:bg-[#24201C] px-4 py-2 text-center">
                                  <p className="font-serif text-lg sm:text-xl font-bold text-[#1C1917] dark:text-[#F5F2EB]">
                                    {sMeta.name}
                                  </p>
                                  <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                                    Surah {sMeta.number} · {sMeta.englishName} ({sMeta.englishNameTranslation}) ·{' '}
                                    {sMeta.numberOfAyahs} Ayahs · {sMeta.revelationType}
                                  </p>
                                </div>
                                {seg.surahNumber !== 1 && seg.surahNumber !== 9 && (
                                  <p
                                    dir="rtl"
                                    className="font-serif text-xl sm:text-2xl text-center text-[#9A3412] dark:text-[#FDBA74] py-1"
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
                                lineHeight: Math.max(2.0, lineSpacing),
                              }}
                              onMouseUp={(e) => {
                                const sel = window.getSelection()?.toString().trim() || '';
                                if (sel.length >= 2 && sel.length <= 60 && activeAyah) {
                                  onWordLookup(sel, activeAyah.arabic, e.clientX, e.clientY, 'ar');
                                }
                              }}
                              className="font-serif text-[#1C1917] dark:text-[#F5F2EB] text-justify [text-align-last:center] select-text"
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
                                    className={`cursor-pointer transition-colors ${
                                      hl
                                        ? INLINE_HIGHLIGHT_CLASSES[hl]
                                        : isSelected
                                        ? 'bg-[#9A3412]/12 dark:bg-[#9A3412]/30 rounded px-1'
                                        : 'hover:bg-[#EBE6DF]/60 dark:hover:bg-[#2A2622]/70 rounded'
                                    }`}
                                  >
                                    {bodyText}{' '}
                                    <span className="inline-block font-serif text-[0.78em] text-[#9A3412] dark:text-[#FDBA74] mx-1 select-none">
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

                  {/* Authentic Bottom Mushaf Page Footer */}
                  <div className="pt-3 border-t border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-between text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    <span>
                      Ruku {page.ayahs[0]?.ruku}
                      {page.ayahs[page.ayahs.length - 1]?.ruku !== page.ayahs[0]?.ruku
                        ? `–${page.ayahs[page.ayahs.length - 1]?.ruku}`
                        : ''}
                    </span>
                    <span className="font-serif font-semibold text-[#1C1917] dark:text-[#F5F2EB] text-sm">
                      ﴿ {toArabicIndicDigits(page.pageNumber)} ﴾
                    </span>
                    <span>Manzil {page.ayahs[0]?.manzil}</span>
                  </div>
                </div>
              </div>

              {/* LEFT / FACING TRANSLATION BOOK PAGE (Shown when Translation ON) */}
              {showTranslation && (
                <div className="xl:col-span-5 xl:order-1 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 sm:p-5 flex flex-col justify-between space-y-3">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between pb-2.5 border-b border-[#EBE6DF] dark:border-[#2E2924] text-xs text-[#57534E] dark:text-[#B8B0A4]">
                      <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                        {effectiveLangShortLabel} Translation · Page {page.pageNumber}
                      </span>
                      {translating && (
                        <span className="inline-flex items-center gap-1 text-[#9A3412]">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Translating...
                        </span>
                      )}
                    </div>

                    <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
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
                            className={`p-2.5 rounded-md border cursor-pointer transition-colors space-y-1 ${
                              isSelected
                                ? 'border-[#9A3412]/70 bg-[#F3EFE6] dark:bg-[#26211D]'
                                : 'border-transparent hover:border-[#EBE6DF] dark:hover:border-[#2E2924]'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] font-mono text-[#9A3412] dark:text-[#FDBA74]">
                              <span>
                                {ayah.surahEnglishName ? `${ayah.surahEnglishName} ` : ''}
                                {key}
                              </span>
                              {hasNote && <span className="text-[#57534E] dark:text-[#B8B0A4]">Has Note</span>}
                            </div>
                            {showTransliteration && ayah.transliteration && (
                              <p className="text-[11px] italic text-[#57534E] dark:text-[#B8B0A4]">
                                {ayah.transliteration}
                              </p>
                            )}
                            <p
                              dir={isRtlTranslation ? 'rtl' : 'ltr'}
                              className="font-serif text-[14px] leading-relaxed text-[#1C1917] dark:text-[#F5F2EB]"
                            >
                              {transText || '—'}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Step-by-Step Book Page & Para / Surah Bottom Controls */}
      <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-3 flex flex-wrap items-center justify-between gap-2">
        {!continuousScrollPages && pageGroups.length > 1 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePageCursor <= 0}
              onClick={() => setPageCursor((p) => Math.max(0, p - 1))}
              className="h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              Prev Page
            </button>
            <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4] px-1">
              Sheet {safePageCursor + 1} / {pageGroups.length} (Mushaf p. {pageGroups[safePageCursor]?.pageNumber})
            </span>
            <button
              type="button"
              disabled={safePageCursor >= pageGroups.length - 1}
              onClick={() => setPageCursor((p) => Math.min(pageGroups.length - 1, p + 1))}
              className="h-[36px] px-3 rounded bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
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
                  setPageCursor(0);
                  onSelectJuzStep(Math.max(1, selectedJuz - 1));
                }}
                className="h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Para
              </button>
              <button
                type="button"
                disabled={selectedJuz >= 30}
                onClick={() => {
                  setPageCursor(0);
                  onSelectJuzStep(Math.min(30, selectedJuz + 1));
                }}
                className="h-[36px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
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
                  setPageCursor(0);
                  onSelectSurahStep(Math.max(1, selectedSurah - 1));
                }}
                className="h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Surah
              </button>
              <button
                type="button"
                disabled={selectedSurah >= 114}
                onClick={() => {
                  setPageCursor(0);
                  onSelectSurahStep(Math.min(114, selectedSurah + 1));
                }}
                className="h-[36px] px-3 rounded bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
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
