import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Download,
  Loader2,
  Search,
  Volume2,
} from 'lucide-react';
import {
  HADITH_COLLECTIONS,
  type HadithCollectionMeta,
  type HadithRecord,
} from '../../data/quranMetadata';
import { findWorldLanguage } from '../../data/languages';
import { speakPhraseOnce, unlockAudioPlayback } from '../../services/audiobookEngine';
import {
  fetchHadithSection,
  fetchHadithSectionsMeta,
  type HadithSectionMeta,
} from '../../services/quranPlatform';
import type { QuranBookmarkItem } from '../../services/quranOfflineStore';
import { translateParagraphsAligned } from '../../services/translator';
import type { TranslationMode } from '../../types';

interface HadithLibraryViewProps {
  targetLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  showTranslation: boolean;
  onToggleTranslation: () => void;
  bookmarks: QuranBookmarkItem[];
  onToggleBookmark: (item: QuranBookmarkItem) => void;
  onListenTranslated: (sentences: string[], langCode: string, title: string) => void;
  onOfflineChanged?: () => void;
}

export const HadithLibraryView: React.FC<HadithLibraryViewProps> = ({
  targetLang,
  translationMode,
  keepTechTerms,
  showTranslation,
  onToggleTranslation,
  bookmarks,
  onToggleBookmark,
  onListenTranslated,
  onOfflineChanged,
}) => {
  const [collectionId, setCollectionId] = useState<HadithCollectionMeta['id']>('bukhari');
  const [sections, setSections] = useState<HadithSectionMeta[]>([
    { sectionNumber: 1, title: 'Book 1 (Revelation / Faith)' },
  ]);
  const [selectedSection, setSelectedSection] = useState<number>(1);
  const [hadiths, setHadiths] = useState<HadithRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [fromOffline, setFromOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [editionLang, setEditionLang] = useState<'eng' | 'urd'>(
    targetLang === 'ur' ? 'urd' : 'eng'
  );
  const [savingOffline, setSavingOffline] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [targetTranslations, setTargetTranslations] = useState<Record<string, string>>({});
  const [translatingKey, setTranslatingKey] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);
  const currentCollection = useMemo(
    () => HADITH_COLLECTIONS.find((c) => c.id === collectionId) || HADITH_COLLECTIONS[0],
    [collectionId]
  );

  // Load Book/Sections list when collection changes
  useEffect(() => {
    const ctrl = new AbortController();
    fetchHadithSectionsMeta(collectionId, ctrl.signal)
      .then((list) => {
        if (ctrl.signal.aborted) return;
        setSections(list);
        if (list.length > 0 && !list.some((s) => s.sectionNumber === selectedSection)) {
          setSelectedSection(list[0].sectionNumber);
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId]);

  // Load Hadiths for active section
  useEffect(() => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    setSavedNotice(null);

    const activeMeta = sections.find((s) => s.sectionNumber === selectedSection);
    fetchHadithSection(collectionId, selectedSection, {
      signal: ctrl.signal,
      lang: editionLang,
      sectionTitle: activeMeta?.title,
    })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setHadiths(res.hadiths);
        setFromOffline(res.fromOffline);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Could not load this Hadith chapter right now. Check connection or try another collection.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [collectionId, selectedSection, editionLang, sections]);

  const filteredHadiths = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return hadiths;
    return hadiths.filter(
      (h) =>
        String(h.hadithNumber).toLowerCase().includes(q) ||
        h.arabicText.includes(searchQuery.trim()) ||
        h.englishText.toLowerCase().includes(q) ||
        (h.urduText || '').toLowerCase().includes(q) ||
        h.reference.toLowerCase().includes(q)
    );
  }, [hadiths, searchQuery]);

  const handleSaveSectionOffline = async () => {
    setSavingOffline(true);
    setSavedNotice(null);
    try {
      const activeMeta = sections.find((s) => s.sectionNumber === selectedSection);
      await fetchHadithSection(collectionId, selectedSection, {
        lang: editionLang,
        saveOffline: true,
        sectionTitle: activeMeta?.title,
      });
      setSavedNotice('Book saved offline');
      onOfflineChanged?.();
    } catch {
      setSavedNotice('Save failed');
    } finally {
      setSavingOffline(false);
    }
  };

  const handleTranslateSingleHadith = async (h: HadithRecord) => {
    const key = `${collectionId}:${h.hadithNumber}`;
    if (translatingKey === key) return;
    const sourceText = h.arabicText || h.englishText;
    const sourceLang = h.arabicText ? 'ar' : 'en';
    if (!sourceText) return;
    setTranslatingKey(key);
    try {
      const out = await translateParagraphsAligned(
        [sourceText],
        sourceLang,
        targetLang,
        () => {},
        undefined,
        { mode: translationMode, keepTechTerms }
      );
      if (out[0]) {
        setTargetTranslations((prev) => ({ ...prev, [key]: out[0] }));
      }
    } catch {
      // ignore cleanly
    } finally {
      setTranslatingKey(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Collection Switcher + Chapter / Search Toolbar */}
      <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/80 dark:bg-[#201D1A] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-lg font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              {currentCollection.title} · {currentCollection.arabicTitle}
            </h2>
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              {currentCollection.compiler} · {currentCollection.description}
              {fromOffline ? ' · Offline Cache' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleTranslation}
              className={`h-[34px] px-3 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                showTranslation
                  ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              Translation: {showTranslation ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              disabled={savingOffline || hadiths.length === 0}
              onClick={() => void handleSaveSectionOffline()}
              className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {savingOffline ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : savedNotice ? (
                <Check className="w-3.5 h-3.5 text-[#15803D]" />
              ) : (
                <Download className="w-3.5 h-3.5 text-[#9A3412]" />
              )}
              {savedNotice || 'Save Book Offline'}
            </button>
          </div>
        </div>

        {/* Six Canonical Collections Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {HADITH_COLLECTIONS.map((col) => {
            const active = col.id === collectionId;
            return (
              <button
                key={col.id}
                type="button"
                onClick={() => {
                  setCollectionId(col.id);
                  setSelectedSection(1);
                }}
                className={`h-[34px] px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622]'
                }`}
              >
                {col.title}
              </button>
            );
          })}
        </div>

        {/* Chapter Dropdown + Translation Edition + Search */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <select
            aria-label="Select Hadith Book Chapter"
            value={selectedSection}
            onChange={(e) => setSelectedSection(Number(e.target.value))}
            className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
          >
            {sections.map((s) => (
              <option key={s.sectionNumber} value={s.sectionNumber}>
                Book {s.sectionNumber}: {s.title}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <select
              aria-label="Hadith Translation Language"
              value={editionLang}
              onChange={(e) => setEditionLang(e.target.value as 'eng' | 'urd')}
              className="h-[38px] flex-1 px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
            >
              <option value="eng">English Verified Edition</option>
              <option value="urd">Urdu Verified Edition</option>
            </select>

            <button
              type="button"
              disabled={filteredHadiths.length === 0}
              onClick={() => {
                unlockAudioPlayback();
                const sents = filteredHadiths
                  .slice(0, 20)
                  .map((h) => h.arabicText || h.englishText || h.urduText || '')
                  .filter(Boolean);
                onListenTranslated(sents, 'ar', `${currentCollection.title} · Book ${selectedSection}`);
              }}
              className="h-[38px] px-3 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Listen Book
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Hadith text, Arabic, or number..."
              aria-label="Search Hadiths"
              className="w-full h-[38px] pl-8 pr-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C]"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <Loader2 className="w-4 h-4 animate-spin text-[#9A3412]" />
          Loading authentic Hadith narrations...
        </div>
      ) : error ? (
        <div className="p-4 rounded-lg border border-[#9A3412]/40 bg-[#F3EFE6] dark:bg-[#2D1816] text-xs text-[#9A3412] dark:text-[#FCA5A5]">
          {error}
        </div>
      ) : filteredHadiths.length === 0 ? (
        <div className="p-6 text-center rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#57534E] dark:text-[#B8B0A4]">
          No Hadiths matched your filter in this chapter.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredHadiths.slice(0, 60).map((h) => {
            const bmId = `hadith:${collectionId}:${h.hadithNumber}`;
            const isBookmarked = bookmarks.some((b) => b.id === bmId);
            const customTargetKey = `${collectionId}:${h.hadithNumber}`;
            const targetTrans = targetTranslations[customTargetKey];
            const baseTrans = editionLang === 'urd' ? h.urduText : h.englishText;

            return (
              <article
                key={`${h.hadithNumber}-${h.reference}`}
                className="p-4 sm:p-5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono tabular-nums font-medium text-[#9A3412] dark:text-[#FDBA74]">
                    {h.reference}
                    {h.grade ? ` · ${h.grade}` : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {h.arabicText && (
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudioPlayback();
                          void speakPhraseOnce(h.arabicText, 'ar');
                        }}
                        className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3" />
                        Listen Arabic
                      </button>
                    )}
                    {showTranslation && baseTrans && (
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudioPlayback();
                          void speakPhraseOnce(baseTrans, editionLang === 'urd' ? 'ur' : 'en');
                        }}
                        className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3" />
                        {editionLang === 'urd' ? 'Urdu' : 'English'}
                      </button>
                    )}
                    {showTranslation && targetLang !== 'en' && targetLang !== 'ar' && targetLang !== 'ur' && !targetTrans && (
                      <button
                        type="button"
                        disabled={translatingKey === customTargetKey}
                        onClick={() => void handleTranslateSingleHadith(h)}
                        className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer disabled:opacity-50"
                      >
                        {translatingKey === customTargetKey ? 'Translating...' : `Translate → ${targetMeta.shortLabel}`}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={isBookmarked ? 'Remove Hadith Bookmark' : 'Bookmark Hadith'}
                      onClick={() =>
                        onToggleBookmark({
                          id: bmId,
                          kind: 'hadith',
                          title: h.reference,
                          subtitle: (baseTrans || h.arabicText).slice(0, 120),
                          collectionId,
                          reference: h.reference,
                          createdAt: Date.now(),
                        })
                      }
                      className={`h-[30px] px-2 rounded border flex items-center gap-1 text-[11px] cursor-pointer ${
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

                {h.arabicText && (
                  <p
                    dir="rtl"
                    className="font-['Noto_Naskh_Arabic','Source_Serif_4',Georgia,serif] text-xl sm:text-2xl leading-[2.1] text-[#1C1917] dark:text-[#F5F2EB] text-right"
                  >
                    {h.arabicText}
                  </p>
                )}

                {showTranslation && (
                  <div className="pt-2.5 border-t border-[#EBE6DF] dark:border-[#2E2924] space-y-2">
                    {baseTrans && (
                      <p
                        dir={editionLang === 'urd' ? 'rtl' : 'ltr'}
                        className="font-serif text-[15px] leading-relaxed text-[#44403C] dark:text-[#D6CEBE]"
                      >
                        {baseTrans}
                      </p>
                    )}
                    {targetTrans && (
                      <p
                        dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                        className="font-serif text-[14px] leading-relaxed text-[#1C1917] dark:text-[#F5F2EB] bg-[#F3EFE6]/70 dark:bg-[#161412] p-2.5 rounded"
                      >
                        {targetTrans}
                      </p>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
