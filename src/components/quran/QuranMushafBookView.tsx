import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  FileText,
  Headphones,
  Highlighter,
  Loader2,
  Maximize2,
  Minimize2,
  Mic,
  ScrollText,
  StickyNote,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ALL_114_SURAHS,
  ALL_30_JUZ,
  clampMushafPage,
  getJuzForMushafPage,
  getMushafScanImageCandidates,
  getOpenBookPagePair,
  stripLeadingBismillahForMushaf,
  toArabicIndicDigits,
  TOTAL_MUSHAF_PAGES,
  type MushafPageLine,
  type QuranAyahRecord,
  type QuranMushafVisualStyle,
} from '../../data/quranMetadata';
import { groupAyahsByMushafPage, type MushafPageGroup } from '../../services/quranPlatform';
import type {
  HighlightColor,
  QuranArabicScriptChoice,
  QuranBookSpreadChoice,
  QuranNoteRecord,
  QuranTranslationEditionChoice,
  QuranTranslationLayoutChoice,
} from '../../services/quranOfflineStore';
import { speakPhraseOnce, unlockAudioPlayback } from '../../services/audiobookEngine';

interface QuranMushafBookViewProps {
  browseBy: 'surah' | 'juz' | 'manzil' | 'ruku' | 'page';
  selectedSurah: number;
  selectedJuz: number;
  selectedPage: number;
  ayahs: QuranAyahRecord[];
  companionPageAyahs?: QuranAyahRecord[];
  lines15ByPage: Record<number, MushafPageLine[]>;
  translatedAyahs: string[];
  showTranslation: boolean;
  translating: boolean;
  translationEdition: QuranTranslationEditionChoice;
  mushafVisualStyle: QuranMushafVisualStyle;
  arabicScript: QuranArabicScriptChoice;
  bookSpreadMode: QuranBookSpreadChoice;
  translationLayout: QuranTranslationLayoutChoice;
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
  pendingSheetEdge?: 'first' | 'last' | null;
  onConsumePendingSheetEdge?: () => void;
  onChangeMushafVisualStyle: (style: QuranMushafVisualStyle) => void;
  onChangeArabicScript: (script: QuranArabicScriptChoice) => void;
  onChangeBookSpreadMode: (spread: QuranBookSpreadChoice) => void;
  onChangeTranslationLayout: (layout: QuranTranslationLayoutChoice) => void;
  onActiveMushafPageChange?: (pageNumber: number) => void;
  onSelectAyah: (globalIndexInView: number) => void;
  onPlayQariAyah: (globalIndexInView: number) => void;
  onPlayReaderVoiceAyah: (globalIndexInView: number) => void;
  onInspectTafsir: (ayah: QuranAyahRecord) => void;
  onToggleBookmark: (ayah: QuranAyahRecord, resolvedTrans: string) => void;
  onCycleHighlight: (surah: number, ayah: number) => void;
  onOpenNote: (ayah: QuranAyahRecord) => void;
  onSelectJuzStep: (juzNumber: number, edge?: 'first' | 'last') => void;
  onSelectSurahStep: (surahNumber: number) => void;
  onSelectPageStep: (pageNumber: number) => void;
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
  "font-['Noto_Naskh_Arabic','Amiri','Source_Serif_4',Georgia,serif]";

const CornerFiligree: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 48 48"
    fill="none"
    className={`w-7 h-7 sm:w-8 sm:h-8 text-[#B45309]/55 dark:text-[#D97706]/45 pointer-events-none select-none ${className}`}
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

const EDITION_LABEL: Record<QuranTranslationEditionChoice, string> = {
  ur_kanzuliman: 'Kanzul Iman (Imam Ahmad Raza Khan · Urdu)',
  en_ahmedraza: 'Kanzul Iman (Imam Ahmad Raza Khan · English)',
  ur_qadri: 'Irfan-ul-Quran (Tahir-ul-Qadri · Urdu)',
  hi: 'Hindi (Verified Translation)',
  en: 'English (Sahih Intl.)',
  ur: 'Urdu (Jalandhry)',
  app: 'App Translation',
};

interface MushafSingleLeafProps {
  page: MushafPageGroup;
  lines15: MushafPageLine[];
  mushafVisualStyle: QuranMushafVisualStyle;
  arabicScript: QuranArabicScriptChoice;
  arabicFontSize: number;
  lineSpacing: number;
  scanZoomPct: number;
  pageAnimClass: string;
  bookPosition?: 'single' | 'right-leaf' | 'left-leaf';
  ayahIndexMap: Map<string, number>;
  activeAyahIndex: number;
  activeAyah?: QuranAyahRecord;
  highlights: Record<string, { color: HighlightColor }>;
  isReadOnlyCompanion?: boolean;
  onTurnPrevPage?: () => void;
  onTurnNextPage?: () => void;
  onSelectAyah: (idx: number) => void;
  onWordLookup: (word: string, contextSentence: string, x: number, y: number, srcLang: string) => void;
}

const MushafSingleLeaf: React.FC<MushafSingleLeafProps> = ({
  page,
  lines15,
  mushafVisualStyle,
  arabicScript,
  arabicFontSize,
  lineSpacing,
  scanZoomPct,
  pageAnimClass,
  bookPosition = 'single',
  ayahIndexMap,
  activeAyahIndex,
  activeAyah,
  highlights,
  isReadOnlyCompanion = false,
  onTurnPrevPage,
  onTurnNextPage,
  onSelectAyah,
  onWordLookup,
}) => {
  const firstAyah = page.ayahs[0];
  const firstSurahMeta = ALL_114_SURAHS.find((s) => s.number === firstAyah?.surahNumber);
  const juzForPage = getJuzForMushafPage(page.pageNumber);
  const isOpeningFrontispiece = page.pageNumber === 1 || page.pageNumber === 2;
  const use15LineRenderer = arabicScript === 'indopak' && lines15.length > 0;

  const isScanStyle = mushafVisualStyle !== 'script';
  const scanCandidates = useMemo(
    () =>
      isScanStyle
        ? getMushafScanImageCandidates(page.pageNumber, mushafVisualStyle)
        : [],
    [isScanStyle, page.pageNumber, mushafVisualStyle]
  );
  const [scanCandidateIdx, setScanCandidateIdx] = useState(0);
  const [scanImgLoaded, setScanImgLoaded] = useState(false);

  useEffect(() => {
    setScanCandidateIdx(0);
    setScanImgLoaded(false);
  }, [page.pageNumber, mushafVisualStyle]);

  const activeScanUrl =
    isScanStyle && scanCandidateIdx < scanCandidates.length
      ? scanCandidates[scanCandidateIdx]
      : null;

  const surahStartLineMap = new Map<number, number[]>();
  if ((!activeScanUrl || !isScanStyle) && use15LineRenderer) {
    const seenFirstSurah = new Set<number>();
    for (const line of lines15) {
      for (const sp of line.spans) {
        if (sp.numberInSurah === 1 && !seenFirstSurah.has(sp.surahNumber)) {
          const ayahExistsOnPage = page.ayahs.some(
            (a) => a.surahNumber === sp.surahNumber && a.numberInSurah === 1
          );
          if (ayahExistsOnPage) {
            seenFirstSurah.add(sp.surahNumber);
            surahStartLineMap.set(line.lineNumber, [
              ...(surahStartLineMap.get(line.lineNumber) || []),
              sp.surahNumber,
            ]);
          }
        }
      }
    }
  }

  const spineGradientClass =
    bookPosition === 'right-leaf'
      ? 'lg:shadow-[inset_18px_0_24px_-18px_rgba(28,25,23,0.38)]'
      : bookPosition === 'left-leaf'
      ? 'lg:shadow-[inset_-18px_0_24px_-18px_rgba(28,25,23,0.38)]'
      : '';

  const leafBgClass =
    activeScanUrl && mushafVisualStyle === 'scan_color'
      ? 'bg-[#FDF8EB] text-[#1C1917]'
      : activeScanUrl && mushafVisualStyle === 'scan_ink'
      ? 'bg-[#FDFBF5] dark:bg-[#151311] text-[#1C1917] dark:text-[#F5F2EB]'
      : 'bg-[#FDF9EF] dark:bg-[#191613] text-[#1C1917] dark:text-[#F5F2EB]';

  const mutedTextClass =
    activeScanUrl && mushafVisualStyle === 'scan_color'
      ? 'text-[#57534E]'
      : 'text-[#57534E] dark:text-[#B8B0A4]';

  const hairlineBorderClass =
    activeScanUrl && mushafVisualStyle === 'scan_color'
      ? 'border-[#D6CEBE]'
      : 'border-[#D6CEBE] dark:border-[#3A342E]';

  return (
    <div
      className={`${pageAnimClass} ${leafBgClass} ${spineGradientClass} relative p-2.5 sm:p-4 min-h-[520px] sm:min-h-[640px] flex flex-col ${
        bookPosition === 'single' ? 'rounded-xl border border-[#B45309]/55' : ''
      }`}
    >
      {!activeScanUrl && (
        <>
          <CornerFiligree className="absolute top-2.5 left-2.5" />
          <CornerFiligree className="absolute top-2.5 right-2.5 scale-x-[-1]" />
          <CornerFiligree className="absolute bottom-2.5 left-2.5 scale-y-[-1]" />
          <CornerFiligree className="absolute bottom-2.5 right-2.5 scale-[-1]" />
        </>
      )}

      <div
        className={`flex-1 rounded-lg border ${hairlineBorderClass} px-2.5 py-2.5 sm:px-5 sm:py-4 flex flex-col justify-between space-y-2.5`}
      >
        {/* Authentic Running Book Header */}
        <div
          className={`flex items-center justify-between gap-2 text-xs pb-2 border-b ${hairlineBorderClass} ${mutedTextClass}`}
        >
          <span className="font-mono tabular-nums font-semibold">
            p. {page.pageNumber}/{TOTAL_MUSHAF_PAGES}
          </span>
          <span
            className={`${MUSHAF_ARABIC_FONT} font-semibold text-sm ${
              activeScanUrl && mushafVisualStyle === 'scan_color'
                ? 'text-[#9A3412]'
                : 'text-[#9A3412] dark:text-[#FDBA74]'
            } text-center`}
          >
            الجزء {toArabicIndicDigits(page.juzNumber)} · Para {page.juzNumber} ({juzForPage.nameEnglish})
          </span>
          <span
            className={`${MUSHAF_ARABIC_FONT} font-semibold text-sm ${
              activeScanUrl && mushafVisualStyle === 'scan_color'
                ? 'text-[#1C1917]'
                : 'text-[#1C1917] dark:text-[#F5F2EB]'
            }`}
          >
            {firstSurahMeta?.name || firstAyah?.surahName}
          </span>
        </div>

        {/* Original Printed Scan Leaf OR Authentic 15-Line Sunni Indo-Pak Calligraphy */}
        <div
          className={`flex-1 flex flex-col ${
            activeScanUrl
              ? 'justify-center'
              : isOpeningFrontispiece
              ? 'justify-center py-4'
              : 'justify-between'
          }`}
        >
          {activeScanUrl ? (
            <div className="relative group flex flex-col items-center justify-center flex-1">
              {onTurnPrevPage && (
                <button
                  type="button"
                  aria-label="Turn to Previous Quran Page"
                  onClick={onTurnPrevPage}
                  className="hidden sm:flex absolute left-0 inset-y-4 w-11 z-10 items-center justify-start pl-1 text-[#57534E]/0 group-hover:text-[#9A3412] transition-colors cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-full bg-[#FDF8EB]/90 border border-[#D6CEBE] shadow-sm flex items-center justify-center">
                    <ChevronLeft className="w-4 h-4" />
                  </span>
                </button>
              )}

              {onTurnNextPage && (
                <button
                  type="button"
                  aria-label="Turn to Next Quran Page"
                  onClick={onTurnNextPage}
                  className="hidden sm:flex absolute right-0 inset-y-4 w-11 z-10 items-center justify-end pr-1 text-[#57534E]/0 group-hover:text-[#9A3412] transition-colors cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-full bg-[#FDF8EB]/90 border border-[#D6CEBE] shadow-sm flex items-center justify-center">
                    <ChevronRight className="w-4 h-4" />
                  </span>
                </button>
              )}

              <div className="w-full overflow-x-auto flex justify-center">
                <div
                  className="relative mx-auto transition-[width] duration-200"
                  style={{
                    width: scanZoomPct !== 100 ? `${scanZoomPct}%` : '100%',
                    maxWidth: scanZoomPct === 100 ? '640px' : 'none',
                  }}
                >
                  {!scanImgLoaded && (
                    <div
                      aria-label={`Loading Quran Page ${page.pageNumber} scan`}
                      className="w-full aspect-[3/4.35] rounded-md bb-skeleton"
                    />
                  )}
                  <img
                    src={activeScanUrl}
                    alt={`Original Quran Mushaf Page ${page.pageNumber} — Para ${page.juzNumber}`}
                    referrerPolicy="no-referrer"
                    decoding="async"
                    draggable={false}
                    onLoad={() => setScanImgLoaded(true)}
                    onError={() => {
                      setScanImgLoaded(false);
                      setScanCandidateIdx((idx) => idx + 1);
                    }}
                    className={`w-full h-auto mx-auto object-contain select-none rounded-sm ${
                      scanImgLoaded ? 'opacity-100' : 'opacity-0 absolute inset-0'
                    } ${
                      mushafVisualStyle === 'scan_ink'
                        ? 'dark:invert dark:brightness-95'
                        : ''
                    }`}
                  />
                </div>
              </div>
            </div>
          ) : use15LineRenderer ? (
            <div
              dir="rtl"
              style={{
                fontSize: `${isOpeningFrontispiece ? Math.max(arabicFontSize, 28) : arabicFontSize}px`,
                lineHeight: Math.max(2.0, lineSpacing),
              }}
              onMouseUp={(e) => {
                const sel = window.getSelection()?.toString().trim() || '';
                if (sel.length >= 2 && sel.length <= 60 && activeAyah) {
                  onWordLookup(sel, activeAyah.arabic, e.clientX, e.clientY, 'ar');
                }
              }}
              className={`${MUSHAF_ARABIC_FONT} text-[#1C1917] dark:text-[#F5F2EB] select-text ${
                isOpeningFrontispiece
                  ? 'rounded-xl border border-[#B45309]/40 bg-[#FBF6E8]/75 dark:bg-[#211D18]/75 px-4 py-5 space-y-2'
                  : 'space-y-1'
              }`}
            >
              {lines15.map((line) => {
                const startingSurahs = surahStartLineMap.get(line.lineNumber) || [];
                return (
                  <React.Fragment key={`p${page.pageNumber}-L${line.lineNumber}`}>
                    {startingSurahs.map((sNum) => {
                      const sMeta = ALL_114_SURAHS.find((s) => s.number === sNum);
                      if (!sMeta) return null;
                      return (
                        <div key={`banner-${page.pageNumber}-${sNum}`} className="py-1.5 space-y-1.5">
                          <div className="rounded-lg border border-[#B45309]/55 bg-[#F3EFE6]/95 dark:bg-[#24201C] px-4 py-2 text-center">
                            <p className={`${MUSHAF_ARABIC_FONT} text-xl sm:text-2xl font-bold text-[#1C1917] dark:text-[#F5F2EB]`}>
                              {sMeta.name}
                            </p>
                            <p className="font-sans text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5" dir="ltr">
                              Surah {sMeta.number} · {sMeta.englishName} ({sMeta.englishNameTranslation}) · {sMeta.numberOfAyahs} Ayahs · {sMeta.revelationType}
                            </p>
                          </div>
                          {sNum !== 1 && sNum !== 9 && (
                            <p className={`${MUSHAF_ARABIC_FONT} text-xl sm:text-2xl text-center text-[#9A3412] dark:text-[#FDBA74] py-0.5`}>
                              بِسۡمِ اللهِ الرَّحۡمٰنِ الرَّحِيۡمِ
                            </p>
                          )}
                        </div>
                      );
                    })}

                    <div
                      className={`w-full py-1 px-1.5 border-b border-[#E5DEC9]/65 dark:border-[#2E2924]/70 leading-[inherit] ${
                        isOpeningFrontispiece
                          ? 'text-center'
                          : 'text-center sm:text-justify [text-align-last:center]'
                      }`}
                    >
                      {line.spans.map((sp, spIdx) => {
                        const idx = !isReadOnlyCompanion ? ayahIndexMap.get(sp.verseKey) ?? -1 : -1;
                        const isSelected = idx >= 0 && idx === activeAyahIndex;
                        const hl = highlights[sp.verseKey]?.color;

                        if (sp.isEndMark) {
                          return (
                            <span
                              key={`${sp.verseKey}-end-${spIdx}`}
                              onClick={() => idx >= 0 && onSelectAyah(idx)}
                              title={`Ayah ${sp.verseKey}`}
                              className="inline-block text-[0.76em] text-[#9A3412] dark:text-[#FDBA74] mx-1.5 font-semibold select-none cursor-pointer"
                            >
                              ﴿{sp.text}﴾
                            </span>
                          );
                        }

                        return (
                          <span
                            key={`${sp.verseKey}-w-${spIdx}`}
                            id={
                              !isReadOnlyCompanion && (spIdx === 0 || line.spans[spIdx - 1]?.verseKey !== sp.verseKey)
                                ? `quran-ayah-${sp.surahNumber}-${sp.numberInSurah}`
                                : undefined
                            }
                            onClick={() => idx >= 0 && onSelectAyah(idx)}
                            className={`cursor-pointer transition-colors duration-150 ${
                              hl
                                ? INLINE_HIGHLIGHT_CLASSES[hl]
                                : isSelected
                                ? 'bg-[#9A3412]/14 dark:bg-[#9A3412]/30 rounded px-0.5'
                                : 'hover:bg-[#EBE6DF]/60 dark:hover:bg-[#2A2622]/70 rounded'
                            }`}
                          >
                            {sp.text}{' '}
                          </span>
                        );
                      })}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          ) : (
            <div className="space-y-5">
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
                    <div key={`${page.pageNumber}-s-${seg.surahNumber}`} className="space-y-3">
                      {startsWithFirstAyah && sMeta && (
                        <div className="space-y-2.5 pt-1">
                          <div className="relative rounded-lg border border-[#B45309]/50 bg-[#F3EFE6]/90 dark:bg-[#24201C] px-4 py-2.5 text-center">
                            <p className={`${MUSHAF_ARABIC_FONT} text-xl sm:text-2xl font-bold text-[#1C1917] dark:text-[#F5F2EB]`}>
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
                              className={`${MUSHAF_ARABIC_FONT} text-xl sm:text-2xl text-center text-[#9A3412] dark:text-[#FDBA74] py-0.5`}
                            >
                              {arabicScript === 'indopak'
                                ? 'بِسۡمِ اللهِ الرَّحۡمٰنِ الرَّحِيۡمِ'
                                : 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ'}
                            </p>
                          )}
                        </div>
                      )}

                      <div
                        dir="rtl"
                        style={{
                          fontSize: `${isOpeningFrontispiece ? Math.max(arabicFontSize, 28) : arabicFontSize}px`,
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
                          const idx = !isReadOnlyCompanion ? ayahIndexMap.get(key) ?? -1 : -1;
                          const isSelected = idx >= 0 && idx === activeAyahIndex;
                          const hl = highlights[key]?.color;
                          const rawScriptText =
                            arabicScript === 'indopak' && ayah.arabicIndoPak
                              ? ayah.arabicIndoPak
                              : ayah.arabic;
                          const { bodyText } = stripLeadingBismillahForMushaf(
                            rawScriptText,
                            ayah.surahNumber,
                            ayah.numberInSurah
                          );

                          return (
                            <span
                              key={key}
                              id={!isReadOnlyCompanion ? `quran-ayah-${ayah.surahNumber}-${ayah.numberInSurah}` : undefined}
                              onClick={() => idx >= 0 && onSelectAyah(idx)}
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
          )}
        </div>

        {/* Quick Ayah Selector Strip inside Scan Mode + Authentic Folio Footer */}
        {activeScanUrl && !isReadOnlyCompanion && page.ayahs.length > 0 && (
          <div className="pt-2 border-t border-[#D6CEBE]/75 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[10px] uppercase tracking-wider text-[#57534E] whitespace-nowrap shrink-0 mr-0.5">
              Ayat:
            </span>
            {page.ayahs.map((a) => {
              const key = `${a.surahNumber}:${a.numberInSurah}`;
              const idx = ayahIndexMap.get(key) ?? -1;
              const isSelected = idx >= 0 && idx === activeAyahIndex;
              return (
                <button
                  key={`chip-${key}`}
                  type="button"
                  onClick={() => idx >= 0 && onSelectAyah(idx)}
                  className={`h-[24px] px-2 rounded text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#9A3412] text-[#FBF9F5] font-semibold'
                      : 'bg-[#F3EFE6] text-[#1C1917] hover:bg-[#E5DEC9]'
                  }`}
                >
                  {key}
                </button>
              );
            })}
          </div>
        )}

        {/* Authentic Bottom Mushaf Page Folio Footer */}
        <div
          className={`pt-2 border-t ${hairlineBorderClass} flex items-center justify-between text-xs ${mutedTextClass}`}
        >
          <span>
            Ruku {page.ayahs[0]?.ruku}
            {page.ayahs[page.ayahs.length - 1]?.ruku !== page.ayahs[0]?.ruku
              ? `–${page.ayahs[page.ayahs.length - 1]?.ruku}`
              : ''}
          </span>
          <span
            className={`${MUSHAF_ARABIC_FONT} font-semibold ${
              activeScanUrl && mushafVisualStyle === 'scan_color'
                ? 'text-[#1C1917]'
                : 'text-[#1C1917] dark:text-[#F5F2EB]'
            } text-sm`}
          >
            ﴿ {toArabicIndicDigits(page.pageNumber)} ﴾
            {isScanStyle && !activeScanUrl && (
              <span className="font-sans text-[10px] font-normal ml-1.5 opacity-75">
                (Offline Script)
              </span>
            )}
          </span>
          <span>Manzil {page.ayahs[0]?.manzil}</span>
        </div>
      </div>
    </div>
  );
};

export const QuranMushafBookView: React.FC<QuranMushafBookViewProps> = ({
  browseBy,
  selectedSurah,
  selectedJuz,
  selectedPage,
  ayahs,
  companionPageAyahs = [],
  lines15ByPage,
  translatedAyahs,
  showTranslation,
  translating,
  translationEdition,
  mushafVisualStyle,
  arabicScript,
  bookSpreadMode,
  translationLayout,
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
  pendingSheetEdge = null,
  onConsumePendingSheetEdge,
  onChangeMushafVisualStyle,
  onChangeArabicScript,
  onChangeBookSpreadMode,
  onChangeTranslationLayout,
  onActiveMushafPageChange,
  onSelectAyah,
  onPlayQariAyah,
  onPlayReaderVoiceAyah,
  onInspectTafsir,
  onToggleBookmark,
  onCycleHighlight,
  onOpenNote,
  onSelectJuzStep,
  onSelectSurahStep,
  onSelectPageStep,
  onWordLookup,
  onDownloadAll30Paras,
  downloadingAllParas = false,
  downloadAllProgress = null,
}) => {
  const [pageCursor, setPageCursor] = useState(0);
  const [turnDirection, setTurnDirection] = useState<'next' | 'prev' | null>(null);
  const [continuousScrollPages, setContinuousScrollPages] = useState(false);
  const [fullPageFocus, setFullPageFocus] = useState(false);
  const [pageJumpDraft, setPageJumpDraft] = useState('');
  const [scanZoomPct, setScanZoomPct] = useState(100);
  const touchStartXRef = useRef<number | null>(null);

  const pageGroups = useMemo(() => groupAyahsByMushafPage(ayahs), [ayahs]);
  const safePageCursor = Math.min(pageCursor, Math.max(0, pageGroups.length - 1));

  useEffect(() => {
    if (!pendingSheetEdge || pageGroups.length === 0) return;
    if (pendingSheetEdge === 'last') {
      setPageCursor(pageGroups.length - 1);
    } else {
      setPageCursor(0);
    }
    onConsumePendingSheetEdge?.();
  }, [pendingSheetEdge, pageGroups.length, onConsumePendingSheetEdge]);

  useEffect(() => {
    if (browseBy === 'page') {
      setPageCursor(0);
    }
  }, [browseBy, selectedPage]);

  const pagesToRender =
    continuousScrollPages && browseBy !== 'page'
      ? pageGroups
      : pageGroups.length > 0
      ? [pageGroups[safePageCursor]]
      : [];

  const activeRenderedPageNumber =
    browseBy === 'page'
      ? clampMushafPage(selectedPage)
      : pagesToRender[0]?.pageNumber || ayahs[0]?.page || 1;

  useEffect(() => {
    if (activeRenderedPageNumber) {
      onActiveMushafPageChange?.(activeRenderedPageNumber);
    }
  }, [activeRenderedPageNumber, onActiveMushafPageChange]);

  // Background prefetch neighboring scanned pages for crisp instant page turning
  useEffect(() => {
    if (mushafVisualStyle === 'script' || typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const neighbors = [
      activeRenderedPageNumber - 1,
      activeRenderedPageNumber + 1,
      activeRenderedPageNumber + 2,
    ].filter((p) => p >= 1 && p <= TOTAL_MUSHAF_PAGES);
    neighbors.forEach((p) => {
      const [primaryUrl] = getMushafScanImageCandidates(p, mushafVisualStyle);
      if (!primaryUrl) return;
      const img = new window.Image();
      img.referrerPolicy = 'no-referrer';
      img.src = primaryUrl;
    });
  }, [activeRenderedPageNumber, mushafVisualStyle]);

  const ayahIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    ayahs.forEach((a, idx) => {
      m.set(`${a.surahNumber}:${a.numberInSurah}`, idx);
    });
    return m;
  }, [ayahs]);

  const activeAyah = ayahs[activeAyahIndex];
  const activeVerseKey = activeAyah ? `${activeAyah.surahNumber}:${activeAyah.numberInSurah}` : '';

  const resolveVerseTranslation = (ayah: QuranAyahRecord, idx: number): string => {
    if (translationEdition === 'ur_kanzuliman' && ayah.urduKanzulIman) return ayah.urduKanzulIman;
    if (translationEdition === 'en_ahmedraza' && ayah.englishAhmedRaza) return ayah.englishAhmedRaza;
    if (translationEdition === 'ur_qadri' && ayah.urduQadri) return ayah.urduQadri;
    if (effectiveLangCode === 'hi' && ayah.hindi) return ayah.hindi;
    if (effectiveLangCode === 'ur' && ayah.urdu) return ayah.urdu;
    if (effectiveLangCode === 'en' && ayah.english) return ayah.english;
    return translatedAyahs[idx] || ayah.english || '';
  };

  const activeAyahTrans =
    activeAyah && activeAyahIndex >= 0 ? resolveVerseTranslation(activeAyah, activeAyahIndex) : '';

  const activeParaNum =
    browseBy === 'juz'
      ? selectedJuz
      : browseBy === 'page'
      ? getJuzForMushafPage(selectedPage).number
      : activeAyah?.juz || 1;
  const currentJuzMeta = ALL_30_JUZ[Math.max(0, Math.min(29, activeParaNum - 1))];

  const openBookPair = useMemo(() => getOpenBookPagePair(selectedPage), [selectedPage]);
  const isDoubleBookSpread =
    browseBy === 'page' && bookSpreadMode === 'double' && companionPageAyahs.length > 0;
  const companionGroup: MushafPageGroup | null = useMemo(() => {
    if (!isDoubleBookSpread) return null;
    const companionNum = companionPageAyahs[0]?.page;
    if (!companionNum) return null;
    return {
      pageNumber: companionNum,
      juzNumber: companionPageAyahs[0]?.juz || getJuzForMushafPage(companionNum).number,
      ayahs: companionPageAyahs,
    };
  }, [isDoubleBookSpread, companionPageAyahs]);

  const canGoPrevPage =
    browseBy === 'page'
      ? selectedPage > 1
      : safePageCursor > 0 || (browseBy === 'juz' && selectedJuz > 1);

  const canGoNextPage =
    browseBy === 'page'
      ? (isDoubleBookSpread ? openBookPair.rightPage + 2 <= TOTAL_MUSHAF_PAGES : selectedPage < TOTAL_MUSHAF_PAGES)
      : safePageCursor < pageGroups.length - 1 || (browseBy === 'juz' && selectedJuz < 30);

  const handlePrevPageClick = () => {
    setTurnDirection('prev');
    if (browseBy === 'page') {
      const step = isDoubleBookSpread ? Math.max(1, openBookPair.rightPage - 2) : selectedPage - 1;
      if (selectedPage > 1) onSelectPageStep(step);
      return;
    }
    if (safePageCursor > 0) {
      setPageCursor(safePageCursor - 1);
      return;
    }
    if (browseBy === 'juz' && selectedJuz > 1) {
      onSelectJuzStep(selectedJuz - 1, 'last');
    }
  };

  const handleNextPageClick = () => {
    setTurnDirection('next');
    if (browseBy === 'page') {
      const step = isDoubleBookSpread
        ? clampMushafPage(openBookPair.rightPage + 2)
        : clampMushafPage(selectedPage + 1);
      if (selectedPage < TOTAL_MUSHAF_PAGES) onSelectPageStep(step);
      return;
    }
    if (safePageCursor < pageGroups.length - 1) {
      setPageCursor(safePageCursor + 1);
      return;
    }
    if (browseBy === 'juz' && selectedJuz < 30) {
      onSelectJuzStep(selectedJuz + 1, 'first');
    }
  };

  const handleJumpPageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(pageJumpDraft.trim());
    if (!Number.isFinite(num) || num < 1) return;
    setTurnDirection(null);
    onSelectPageStep(clampMushafPage(num));
    setPageJumpDraft('');
  };

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.key === 'ArrowRight') {
        handleNextPageClick();
      } else if (ev.key === 'ArrowLeft') {
        handlePrevPageClick();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const isFacingSpread = showTranslation && translationLayout === 'facing' && !fullPageFocus && !isDoubleBookSpread;

  return (
    <div className="space-y-3.5">
      {/* Compact Complete Book Header: Script, 1-Page/2-Page Spread, Page Slider (1-604) & Offline Backup */}
      {!fullPageFocus && (
        <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/75 dark:bg-[#201D1A] px-3.5 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#9A3412] dark:text-[#FDBA74]" />
                <span className="font-serif text-sm sm:text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                  Complete 30-Para Quran Book · Page {activeRenderedPageNumber} of {TOTAL_MUSHAF_PAGES}
                </span>
              </div>
              {currentJuzMeta && (
                <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  Para {currentJuzMeta.number} ({currentJuzMeta.nameEnglish}) ·{' '}
                  <span className={`${MUSHAF_ARABIC_FONT} font-semibold text-[#1C1917] dark:text-[#F5F2EB]`}>
                    {currentJuzMeta.nameArabic}
                  </span>{' '}
                  · Pages {currentJuzMeta.startPage}–{currentJuzMeta.endPage}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Visual Style Switcher: Original Scan (Color / Night Ink) vs Interactive 15-Line / Uthmani */}
              <div className="inline-flex flex-wrap rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5">
                <button
                  type="button"
                  onClick={() => onChangeMushafVisualStyle('scan_color')}
                  className={`h-[30px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    mushafVisualStyle === 'scan_color'
                      ? 'bg-[#133829] text-[#FDF8EB]'
                      : 'text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Original Scan
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMushafVisualStyle('scan_ink')}
                  className={`h-[30px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    mushafVisualStyle === 'scan_ink'
                      ? 'bg-[#133829] text-[#FDF8EB]'
                      : 'text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Ink Scan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMushafVisualStyle('script');
                    onChangeArabicScript('indopak');
                  }}
                  className={`h-[30px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    mushafVisualStyle === 'script' && arabicScript === 'indopak'
                      ? 'bg-[#9A3412] text-[#FBF9F5]'
                      : 'text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Indo-Pak (15-Line Sunni)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMushafVisualStyle('script');
                    onChangeArabicScript('uthmani');
                  }}
                  className={`h-[30px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    mushafVisualStyle === 'script' && arabicScript === 'uthmani'
                      ? 'bg-[#9A3412] text-[#FBF9F5]'
                      : 'text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Uthmani
                </button>
              </div>

              {/* 1 Page vs Open 2-Page Book Toggle */}
              {browseBy === 'page' && (
                <div className="hidden lg:inline-flex rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeBookSpreadMode('single')}
                    className={`h-[30px] px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                      bookSpreadMode !== 'double'
                        ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    <FileText className="w-3 h-3" />
                    1 Page
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeBookSpreadMode('double')}
                    className={`h-[30px] px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                      bookSpreadMode === 'double'
                        ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    <Columns2 className="w-3 h-3" />
                    2-Page Book
                  </button>
                </div>
              )}

              {browseBy !== 'page' && (
                <button
                  type="button"
                  onClick={() => setContinuousScrollPages((v) => !v)}
                  className={`h-[32px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    continuousScrollPages
                      ? 'border-[#1C1917] bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]'
                  }`}
                >
                  {continuousScrollPages ? 'Showing All Pages' : 'Page-by-Page Book'}
                </button>
              )}

              {onDownloadAll30Paras && (
                <button
                  type="button"
                  disabled={downloadingAllParas}
                  onClick={onDownloadAll30Paras}
                  className="h-[32px] px-3 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-60 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {downloadingAllParas ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Saving Para {downloadAllProgress?.currentJuz || 1}/30
                    </>
                  ) : savedJuzSet.size >= 30 ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Full Book Offline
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

          {/* 30-Para Horizontal Index */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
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
                    if (browseBy === 'page') {
                      onSelectPageStep(j.startPage);
                    } else {
                      onSelectJuzStep(j.number, 'first');
                    }
                  }}
                  title={`Para ${j.number}: ${j.nameEnglish} (${j.nameArabic}) · Mushaf Pages ${j.startPage}–${j.endPage}`}
                  className={`h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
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

          {/* Live 1..604 Page Scrubber Slider + Go Page + Layout Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
            <div className="flex items-center gap-2.5 flex-1 min-w-[210px]">
              <span className="font-mono tabular-nums whitespace-nowrap">p. 1</span>
              <input
                type="range"
                aria-label="Slide through all 604 Quran pages"
                min={1}
                max={TOTAL_MUSHAF_PAGES}
                value={activeRenderedPageNumber}
                onChange={(e) => {
                  setTurnDirection(null);
                  onSelectPageStep(clampMushafPage(Number(e.target.value)));
                }}
                className="flex-1 accent-[#9A3412] cursor-pointer"
              />
              <span className="font-mono tabular-nums whitespace-nowrap">
                {activeRenderedPageNumber}/{TOTAL_MUSHAF_PAGES}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <form onSubmit={handleJumpPageSubmit} className="flex items-center gap-1">
                <label htmlFor="mushaf-page-jump" className="text-[11px] whitespace-nowrap">
                  Go Page:
                </label>
                <input
                  id="mushaf-page-jump"
                  type="number"
                  min={1}
                  max={TOTAL_MUSHAF_PAGES}
                  value={pageJumpDraft}
                  onChange={(e) => setPageJumpDraft(e.target.value)}
                  placeholder={`${activeRenderedPageNumber}`}
                  className="w-16 h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB]"
                />
                <button
                  type="submit"
                  className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
                >
                  Open
                </button>
              </form>

              {showTranslation && !isDoubleBookSpread && (
                <div className="inline-flex rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeTranslationLayout('below')}
                    className={`h-[26px] px-2 rounded text-[11px] font-medium cursor-pointer ${
                      translationLayout === 'below'
                        ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Full Page + Below
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTranslationLayout('facing')}
                    className={`h-[26px] px-2 rounded text-[11px] font-medium cursor-pointer ${
                      translationLayout === 'facing'
                        ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Facing Book
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setFullPageFocus(true)}
                className="h-[28px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
                Full Page
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Page Turn Bar right above the Quran Book Page */}
      <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!canGoPrevPage}
            onClick={handlePrevPageClick}
            className="h-[36px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            Prev Page
          </button>
          <span className="text-xs font-mono tabular-nums font-medium text-[#1C1917] dark:text-[#F5F2EB] px-1">
            {isDoubleBookSpread && openBookPair.leftPage
              ? `Pages ${openBookPair.rightPage}–${openBookPair.leftPage} / ${TOTAL_MUSHAF_PAGES}`
              : `Page ${activeRenderedPageNumber} / ${TOTAL_MUSHAF_PAGES}`}
          </span>
          <button
            type="button"
            disabled={!canGoNextPage}
            onClick={handleNextPageClick}
            className="h-[36px] px-3 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            Next Page
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {mushafVisualStyle !== 'script' && (
            <div className="inline-flex items-center rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5">
              <button
                type="button"
                aria-label="Zoom out Quran page scan"
                disabled={scanZoomPct <= 85}
                onClick={() => setScanZoomPct((z) => Math.max(85, z - 15))}
                className="h-[26px] w-[26px] rounded flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setScanZoomPct(100)}
                className="px-1.5 text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
                title="Reset scan zoom"
              >
                {scanZoomPct}%
              </button>
              <button
                type="button"
                aria-label="Zoom in Quran page scan"
                disabled={scanZoomPct >= 145}
                onClick={() => setScanZoomPct((z) => Math.min(145, z + 15))}
                className="h-[26px] w-[26px] rounded flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <span className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] hidden sm:inline">
            {mushafVisualStyle === 'scan_color'
              ? 'Original Illuminated Printed Scan'
              : mushafVisualStyle === 'scan_ink'
              ? 'High-Contrast Printed Ink Scan'
              : arabicScript === 'indopak'
              ? '15-Line Sunni Indo-Pak Mushaf'
              : 'Madani Uthmani Mushaf'}
            {showTranslation ? ` · ${EDITION_LABEL[translationEdition] || effectiveLangShortLabel}` : ''}
          </span>
          {fullPageFocus && (
            <button
              type="button"
              onClick={() => setFullPageFocus(false)}
              className="h-[32px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              Exit Full Page
            </button>
          )}
        </div>
      </div>

      {/* Open Physical Hardcover Quran Book Shell with Mobile Swipe Support */}
      <div
        className="space-y-6"
        onTouchStart={(e) => {
          touchStartXRef.current = e.changedTouches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          const endX = e.changedTouches[0]?.clientX ?? null;
          touchStartXRef.current = null;
          if (startX === null || endX === null) return;
          const dx = endX - startX;
          if (Math.abs(dx) > 65) {
            if (dx > 0 && canGoNextPage) handleNextPageClick();
            else if (dx < 0 && canGoPrevPage) handlePrevPageClick();
          }
        }}
      >
        {pagesToRender.map((page) => {
          const pageAnimClass =
            turnDirection === 'next'
              ? 'bb-page-turn-next'
              : turnDirection === 'prev'
              ? 'bb-page-turn-prev'
              : '';

          // Two-Page Open Quran Book Spread inside Unified Emerald & Gold Hardcover Binding
          if (isDoubleBookSpread && companionGroup) {
            const primaryIsRight = page.pageNumber === openBookPair.rightPage;
            const rightGroup = primaryIsRight ? page : companionGroup;
            const leftGroup = primaryIsRight ? companionGroup : page;
            return (
              <div key={`spread-${rightGroup.pageNumber}`} className="space-y-5">
                <div className="rounded-2xl bg-[#133829] dark:bg-[#0B2319] p-2 sm:p-3.5 border border-[#B45309]/80 ring-1 ring-inset ring-[#D97706]/40 shadow-[0_22px_50px_-14px_rgba(18,14,9,0.45)]">
                  <div className="relative rounded-xl overflow-hidden border-x-[3px] border-b-[4px] border-[#DFD3BA] dark:border-[#2C251D] grid grid-cols-1 lg:grid-cols-2 gap-0 items-stretch">
                    {/* Authentic Center Book Spine Shadow */}
                    <div
                      aria-hidden="true"
                      className="hidden lg:block pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-8 z-20 bg-gradient-to-r from-transparent via-[#1C1917]/25 to-transparent dark:via-black/60"
                    />
                    <div className="lg:order-2">
                      <MushafSingleLeaf
                        page={rightGroup}
                        lines15={lines15ByPage[rightGroup.pageNumber] || []}
                        mushafVisualStyle={mushafVisualStyle}
                        arabicScript={arabicScript}
                        arabicFontSize={arabicFontSize}
                        lineSpacing={lineSpacing}
                        scanZoomPct={scanZoomPct}
                        pageAnimClass={pageAnimClass}
                        bookPosition="right-leaf"
                        ayahIndexMap={ayahIndexMap}
                        activeAyahIndex={activeAyahIndex}
                        activeAyah={activeAyah}
                        highlights={highlights}
                        isReadOnlyCompanion={!primaryIsRight}
                        onTurnNextPage={canGoNextPage ? handleNextPageClick : undefined}
                        onSelectAyah={onSelectAyah}
                        onWordLookup={onWordLookup}
                      />
                    </div>
                    <div className="lg:order-1 lg:border-r lg:border-[#D6CEBE] dark:lg:border-[#3A342E]">
                      <MushafSingleLeaf
                        page={leftGroup}
                        lines15={lines15ByPage[leftGroup.pageNumber] || []}
                        mushafVisualStyle={mushafVisualStyle}
                        arabicScript={arabicScript}
                        arabicFontSize={arabicFontSize}
                        lineSpacing={lineSpacing}
                        scanZoomPct={scanZoomPct}
                        pageAnimClass={pageAnimClass}
                        bookPosition="left-leaf"
                        ayahIndexMap={ayahIndexMap}
                        activeAyahIndex={activeAyahIndex}
                        activeAyah={activeAyah}
                        highlights={highlights}
                        isReadOnlyCompanion={primaryIsRight}
                        onTurnPrevPage={canGoPrevPage ? handlePrevPageClick : undefined}
                        onSelectAyah={onSelectAyah}
                        onWordLookup={onWordLookup}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div
              key={page.pageNumber}
              className={`grid gap-5 items-stretch ${
                isFacingSpread
                  ? 'grid-cols-1 xl:grid-cols-12'
                  : 'grid-cols-1 max-w-[820px] mx-auto w-full'
              }`}
            >
              <div className={isFacingSpread ? 'xl:col-span-7 xl:order-2' : ''}>
                {/* Physical Hardcover Emerald & Gold Book Casing */}
                <div className="rounded-2xl bg-[#133829] dark:bg-[#0B2319] p-2 sm:p-3.5 border border-[#B45309]/80 ring-1 ring-inset ring-[#D97706]/40 shadow-[0_22px_50px_-14px_rgba(18,14,9,0.45)]">
                  <div className="rounded-xl overflow-hidden border-r-[3px] border-b-[4px] border-[#DFD3BA] dark:border-[#2C251D]">
                    <MushafSingleLeaf
                      page={page}
                      lines15={lines15ByPage[page.pageNumber] || []}
                      mushafVisualStyle={mushafVisualStyle}
                      arabicScript={arabicScript}
                      arabicFontSize={arabicFontSize}
                      lineSpacing={lineSpacing}
                      scanZoomPct={scanZoomPct}
                      pageAnimClass={pageAnimClass}
                      bookPosition="single"
                      ayahIndexMap={ayahIndexMap}
                      activeAyahIndex={activeAyahIndex}
                      activeAyah={activeAyah}
                      highlights={highlights}
                      onTurnPrevPage={canGoPrevPage ? handlePrevPageClick : undefined}
                      onTurnNextPage={canGoNextPage ? handleNextPageClick : undefined}
                      onSelectAyah={onSelectAyah}
                      onWordLookup={onWordLookup}
                    />
                  </div>
                </div>
              </div>

              {showTranslation && (
                <div
                  className={`${
                    isFacingSpread ? 'xl:col-span-5 xl:order-1' : ''
                  } rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-5 sm:p-6 flex flex-col`}
                >
                  <div className="flex items-center justify-between pb-3 border-b border-[#E5DEC9] dark:border-[#2E2924] text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                      {EDITION_LABEL[translationEdition] || `${effectiveLangShortLabel} Translation`} · Page {page.pageNumber}
                    </span>
                    {translating && (
                      <span className="inline-flex items-center gap-1.5 text-[#9A3412] dark:text-[#FDBA74]">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Loading Translation...
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-[#EBE6DF] dark:divide-[#2E2924] mt-1">
                    {page.ayahs.map((ayah) => {
                      const key = `${ayah.surahNumber}:${ayah.numberInSurah}`;
                      const idx = ayahIndexMap.get(key) ?? 0;
                      const isSelected = idx === activeAyahIndex;
                      const hasNote = notes[key];
                      const transText = resolveVerseTranslation(ayah, idx);
                      const effectiveIsRtl =
                        isRtlTranslation ||
                        translationEdition === 'ur_kanzuliman' ||
                        translationEdition === 'ur_qadri' ||
                        translationEdition === 'ur';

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
                            dir={effectiveIsRtl ? 'rtl' : 'ltr'}
                            className={`font-serif text-[15px] leading-relaxed text-[#1C1917] dark:text-[#F5F2EB] ${
                              effectiveIsRtl ? MUSHAF_ARABIC_FONT : ''
                            }`}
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

      {/* Contextual Active Ayah Study Dock */}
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
        {!continuousScrollPages || browseBy === 'page' ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canGoPrevPage}
              onClick={handlePrevPageClick}
              className="h-[40px] px-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              Prev Page
            </button>
            <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4] px-1.5">
              Page {activeRenderedPageNumber} / {TOTAL_MUSHAF_PAGES}
            </span>
            <button
              type="button"
              disabled={!canGoNextPage}
              onClick={handleNextPageClick}
              className="h-[40px] px-3.5 rounded-lg bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              Next Page
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            Reading Para {selectedJuz} of 30 step-by-step
          </span>
        )}

        <div className="flex items-center gap-2">
          {browseBy === 'juz' || browseBy === 'page' ? (
            <>
              <button
                type="button"
                disabled={activeParaNum <= 1}
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  if (browseBy === 'page') {
                    onSelectPageStep(ALL_30_JUZ[Math.max(0, activeParaNum - 2)].startPage);
                  } else {
                    onSelectJuzStep(Math.max(1, activeParaNum - 1), 'first');
                  }
                }}
                className="h-[40px] px-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Para
              </button>
              <button
                type="button"
                disabled={activeParaNum >= 30}
                onClick={() => {
                  setTurnDirection(null);
                  setPageCursor(0);
                  if (browseBy === 'page') {
                    onSelectPageStep(ALL_30_JUZ[Math.min(29, activeParaNum)].startPage);
                  } else {
                    onSelectJuzStep(Math.min(30, activeParaNum + 1), 'first');
                  }
                }}
                className="h-[40px] px-4 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-40 text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                Next Para ({Math.min(30, activeParaNum + 1)}/30)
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
