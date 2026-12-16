import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Headphones, Loader2, RefreshCw, Volume2 } from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { speakPhraseOnce, unlockAudioPlayback } from '../services/audiobookEngine';
import { loadSessionPrefs, saveSessionPrefs } from '../services/sessionStateStore';
import { translateParagraphsAligned } from '../services/translator';
import { useAsyncActionLock } from '../utils/actionLock';
import type { TranslationMode } from '../types';

interface SurahMeta {
  number: number;
  name: string;
  englishName: string;
  englishNameTranslation: string;
  numberOfAyahs: number;
  revelationType: string;
}

interface AyahItem {
  numberInSurah: number;
  arabic: string;
  english: string;
}

const OFFLINE_SURAHS: SurahMeta[] = [
  { number: 1, name: 'سُورَةُ ٱلْفَاتِحَةِ', englishName: 'Al-Faatiha', englishNameTranslation: 'The Opening', numberOfAyahs: 7, revelationType: 'Meccan' },
  { number: 112, name: 'سُورَةُ ٱلْإِخْلَاصِ', englishName: 'Al-Ikhlaas', englishNameTranslation: 'Sincerity', numberOfAyahs: 4, revelationType: 'Meccan' },
  { number: 113, name: 'سُورَةُ ٱلْفَلَقِ', englishName: 'Al-Falaq', englishNameTranslation: 'The Dawn', numberOfAyahs: 5, revelationType: 'Meccan' },
  { number: 114, name: 'سُورَةُ ٱلنَّاسِ', englishName: 'An-Naas', englishNameTranslation: 'Mankind', numberOfAyahs: 6, revelationType: 'Meccan' },
];

const OFFLINE_AYAH_CACHE: Record<number, AyahItem[]> = {
  1: [
    { numberInSurah: 1, arabic: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ', english: 'In the name of Allah, the Entirely Merciful, the Especially Merciful.' },
    { numberInSurah: 2, arabic: 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ', english: 'All praise is due to Allah, Lord of the worlds.' },
    { numberInSurah: 3, arabic: 'ٱلرَّحْمَٰنِ ٱلرَّحِيمِ', english: 'The Entirely Merciful, the Especially Merciful,' },
    { numberInSurah: 4, arabic: 'مَٰلِكِ يَوْمِ ٱلدِّينِ', english: 'Sovereign of the Day of Recompense.' },
    { numberInSurah: 5, arabic: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ', english: 'It is You we worship and You we ask for help.' },
    { numberInSurah: 6, arabic: 'ٱهْدِنَا ٱلصِّرَٰطَ ٱلْمُسْتَقِيمَ', english: 'Guide us to the straight path,' },
    { numberInSurah: 7, arabic: 'صِرَٰطَ ٱلَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ ٱلْمَغْضُوبِ عَلَيْهِمْ وَلَا ٱلضَّآلِّينَ', english: 'The path of those upon whom You have bestowed favor, not of those who have evoked anger or of those who are astray.' },
  ],
  112: [
    { numberInSurah: 1, arabic: 'قُلْ هُوَ ٱللَّهُ أَحَدٌ', english: 'Say, He is Allah, who is One.' },
    { numberInSurah: 2, arabic: 'ٱللَّهُ ٱلصَّمَدُ', english: 'Allah, the Eternal Refuge.' },
    { numberInSurah: 3, arabic: 'لَمْ يَلِدْ وَلَمْ يُولَدْ', english: 'He neither begets nor is born,' },
    { numberInSurah: 4, arabic: 'وَلَمْ يَكُن لَّهُۥ كُفُوًا أَحَدٌۢ', english: 'Nor is there to Him any equivalent.' },
  ],
};

interface QuranViewProps {
  targetLang: string;
  translationMode: TranslationMode;
  onChangeMode?: (mode: TranslationMode) => void;
  keepTechTerms: boolean;
  onListenTranslated: (sentences: string[], langCode: string, title: string) => void;
  onWordLookup: (word: string, contextSentence: string, x: number, y: number, srcLang: string) => void;
  isActive?: boolean;
}

export const QuranView: React.FC<QuranViewProps> = ({
  targetLang,
  translationMode,
  onChangeMode,
  keepTechTerms,
  onListenTranslated,
  onWordLookup,
  isActive = true,
}) => {
  const [surahs, setSurahs] = useState<SurahMeta[]>(OFFLINE_SURAHS);
  const [selectedSurah, setSelectedSurah] = useState<number>(() => loadSessionPrefs().quranSelectedSurah);
  const [ayahs, setAyahs] = useState<AyahItem[]>(
    () => OFFLINE_AYAH_CACHE[loadSessionPrefs().quranSelectedSurah] || OFFLINE_AYAH_CACHE[1]
  );

  useEffect(() => {
    saveSessionPrefs({ quranSelectedSurah: selectedSurah });
  }, [selectedSurah]);
  const [translatedAyahs, setTranslatedAyahs] = useState<string[]>([]);
  const [loadingSurah, setLoadingSurah] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [transProgress, setTransProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const surahListAbortRef = useRef<AbortController | null>(null);
  const surahDetailAbortRef = useRef<AbortController | null>(null);
  const { runLocked, isPending } = useAsyncActionLock();

  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);

  useEffect(() => {
    if (isActive) return;
    surahListAbortRef.current?.abort();
    surahDetailAbortRef.current?.abort();
    abortRef.current?.abort();
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    surahListAbortRef.current?.abort();
    const controller = new AbortController();
    surahListAbortRef.current = controller;

    fetch('https://api.alquran.cloud/v1/surah', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP error'))))
      .then((json: { data?: SurahMeta[] }) => {
        if (!controller.signal.aborted && Array.isArray(json.data) && json.data.length > 0) {
          setSurahs(json.data);
        }
      })
      .catch(() => {
        // Keep built-in offline Surahs (also ignore AbortError)
      });
    return () => {
      controller.abort();
    };
  }, [retryNonce, isActive]);

  useEffect(() => {
    if (!isActive) return;
    surahDetailAbortRef.current?.abort();
    const controller = new AbortController();
    surahDetailAbortRef.current = controller;

    setLoadingSurah(true);
    setError(null);

    fetch(`https://api.alquran.cloud/v1/surah/${selectedSurah}/editions/quran-uthmani,en.sahih`, {
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json: { data?: Array<{ ayahs?: Array<{ numberInSurah: number; text: string }> }> }) => {
        if (controller.signal.aborted) return;
        const arList = json.data?.[0]?.ayahs || [];
        const enList = json.data?.[1]?.ayahs || [];
        if (arList.length > 0) {
          const merged = arList.map((a, idx) => ({
            numberInSurah: a.numberInSurah,
            arabic: a.text,
            english: enList[idx]?.text || '',
          }));
          setAyahs(merged);
        } else if (OFFLINE_AYAH_CACHE[selectedSurah]) {
          setAyahs(OFFLINE_AYAH_CACHE[selectedSurah]);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (OFFLINE_AYAH_CACHE[selectedSurah]) {
          setAyahs(OFFLINE_AYAH_CACHE[selectedSurah]);
        } else {
          setError('Unable to reach Quran archive for this Surah. Check internet connection.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSurah(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedSurah, retryNonce, isActive]);

  useEffect(() => {
    abortRef.current?.abort();
    if (!isActive) return;
    if (ayahs.length === 0) return;

    if (targetLang === 'ar') {
      setTranslatedAyahs(ayahs.map((a) => a.arabic));
      setTranslating(false);
      setTransProgress(100);
      return;
    }

    if (targetLang === 'en' && translationMode === 'free' && ayahs.every((a) => Boolean(a.english))) {
      setTranslatedAyahs(ayahs.map((a) => a.english));
      setTranslating(false);
      setTransProgress(100);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setTranslating(true);
    setTransProgress(0);
    setTranslatedAyahs([]);

    // Always translate directly from the original Arabic text (ar -> targetLang) without English pivoting
    const sourceList = ayahs.map((a) => a.arabic);
    translateParagraphsAligned(
      sourceList,
      'ar',
      targetLang,
      (partial, pct) => {
        if (controller.signal.aborted) return;
        setTranslatedAyahs(partial);
        setTransProgress(pct);
      },
      controller.signal,
      { mode: translationMode, keepTechTerms }
    )
      .then((final) => {
        if (controller.signal.aborted) return;
        setTranslatedAyahs(final);
        setTranslating(false);
        setTransProgress(100);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setTranslating(false);
      });

    return () => controller.abort();
  }, [ayahs, targetLang, translationMode, keepTechTerms, isActive]);

  const currentSurahMeta = surahs.find((s) => s.number === selectedSurah) || surahs[0];

  return (
    <section className="px-4 sm:px-6 py-6 space-y-5">
      <div className="pb-4 border-b border-[#D6CEBE] dark:border-[#3A342E] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#57534E] dark:text-[#B8B0A4]">
            Al-Quran Multi-Language Study
          </p>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] mt-1">
            {currentSurahMeta?.englishName} · {currentSurahMeta?.name}
          </h1>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1">
            {currentSurahMeta?.englishNameTranslation} · {currentSurahMeta?.numberOfAyahs} Ayahs · {currentSurahMeta?.revelationType} · Direct Arabic → {targetMeta.label}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onChangeMode && (
            <div className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeMode('free')}
                title="Respectful standard translation using appropriate Islamic terminology"
                className={`h-[30px] px-2.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  translationMode !== 'literal'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Standard Respectful
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('literal')}
                title="Strict word-for-word literal translation in Devanagari without interpretation"
                className={`h-[30px] px-2.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  translationMode === 'literal'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Word-for-Word
              </button>
            </div>
          )}

          <select
            aria-label="Select Surah"
            value={selectedSurah}
            onChange={(e) => setSelectedSurah(Number(e.target.value))}
            className="h-[38px] max-w-[220px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
          >
            {surahs.map((s) => (
              <option key={s.number} value={s.number}>
                {s.number}. {s.englishName} ({s.englishNameTranslation})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={ayahs.length === 0 || isPending('listen-arabic')}
            aria-busy={isPending('listen-arabic')}
            onClick={() =>
              void runLocked(
                'listen-arabic',
                () => {
                  unlockAudioPlayback();
                  onListenTranslated(
                    ayahs.map((a) => a.arabic),
                    'ar',
                    `${currentSurahMeta?.englishName} (Arabic)`
                  );
                },
                { cooldownMs: 450 }
              )
            }
            className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-50 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Headphones className="w-3.5 h-3.5" />
            Listen Arabic
          </button>

          <button
            type="button"
            disabled={translatedAyahs.length === 0 || isPending('listen-target')}
            aria-busy={isPending('listen-target')}
            onClick={() =>
              void runLocked(
                'listen-target',
                () => {
                  unlockAudioPlayback();
                  onListenTranslated(
                    translatedAyahs.filter(Boolean),
                    targetLang,
                    `${currentSurahMeta?.englishName} (${targetMeta.shortLabel})`
                  );
                },
                { cooldownMs: 450 }
              )
            }
            className="h-[38px] px-3 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Volume2 className="w-3.5 h-3.5" />
            Listen {targetMeta.shortLabel}
          </button>
        </div>
      </div>

      {translating && (
        <div className="flex items-center gap-3 text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412] dark:text-[#EA580C]" />
          <div className="flex-1 h-1.5 bg-[#EBE6DF] dark:bg-[#2E2924] rounded-full overflow-hidden">
            <div className="h-full bg-[#9A3412]" style={{ width: `${transProgress}%` }} />
          </div>
          <span className="font-mono tabular-nums">{transProgress}%</span>
        </div>
      )}

      {loadingSurah ? (
        <div aria-label={`Loading Surah ${selectedSurah}`} className="space-y-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="p-4 sm:p-5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="h-4 w-12 rounded bb-skeleton" />
                <div className="flex items-center gap-1.5">
                  <div className="h-6 w-12 rounded bb-skeleton" />
                  <div className="h-6 w-12 rounded bb-skeleton" />
                </div>
              </div>
              <div className="h-7 w-4/5 ml-auto rounded bb-skeleton" />
              <div className="pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924] space-y-2">
                <div className="h-4 w-full rounded bb-skeleton" />
                <div className="h-4 w-2/3 rounded bb-skeleton" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-4 rounded-lg border border-[#9A3412]/40 bg-[#F3EFE6] dark:bg-[#2D1816] flex items-center justify-between gap-3">
          <span className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{error}</span>
          <button
            type="button"
            disabled={isPending('retry-surah')}
            onClick={() =>
              void runLocked(
                'retry-surah',
                () => {
                  setRetryNonce((n) => n + 1);
                },
                { cooldownMs: 400 }
              )
            }
            className="h-[34px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {ayahs.map((ayah, idx) => {
            const trans = translatedAyahs[idx] || '';
            const arSpeakKey = `ayah-ar-${ayah.numberInSurah}`;
            const trSpeakKey = `ayah-tr-${ayah.numberInSurah}`;
            return (
              <article
                key={ayah.numberInSurah}
                className="p-4 sm:p-5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] space-y-3"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  <span className="font-mono tabular-nums font-medium text-[#9A3412] dark:text-[#FDBA74]">
                    {selectedSurah}:{ayah.numberInSurah}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isPending(arSpeakKey)}
                      onClick={() =>
                        void runLocked(
                          arSpeakKey,
                          () => {
                            unlockAudioPlayback();
                            return speakPhraseOnce(ayah.arabic, 'ar');
                          },
                          { cooldownMs: 300 }
                        )
                      }
                      className="px-2 py-1 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <Volume2 className="w-3 h-3" />
                      AR
                    </button>
                    {trans && (
                      <button
                        type="button"
                        disabled={isPending(trSpeakKey)}
                        onClick={() =>
                          void runLocked(
                            trSpeakKey,
                            () => {
                              unlockAudioPlayback();
                              return speakPhraseOnce(trans, targetLang);
                            },
                            { cooldownMs: 300 }
                          )
                        }
                        className="px-2 py-1 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-60"
                      >
                        <Volume2 className="w-3 h-3" />
                        {targetMeta.shortLabel}
                      </button>
                    )}
                  </div>
                </div>

                <p
                  dir="rtl"
                  onMouseUp={(e) => {
                    const sel = window.getSelection()?.toString().trim() || '';
                    if (sel.length >= 2 && sel.length <= 60) {
                      onWordLookup(sel, ayah.arabic, e.clientX, e.clientY, 'ar');
                    }
                  }}
                  className="font-serif text-xl sm:text-2xl leading-[2.1] text-[#1C1917] dark:text-[#F5F2EB] text-right"
                >
                  {ayah.arabic}
                </p>

                <p
                  dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                  onMouseUp={(e) => {
                    const sel = window.getSelection()?.toString().trim() || '';
                    if (sel.length >= 2 && sel.length <= 60) {
                      onWordLookup(
                        sel,
                        trans || (targetLang === 'en' ? ayah.english : ayah.arabic),
                        e.clientX,
                        e.clientY,
                        trans ? targetLang : targetLang === 'en' ? 'en' : 'ar'
                      );
                    }
                  }}
                  className="font-serif text-[15px] leading-relaxed text-[#44403C] dark:text-[#D6CEBE] pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924]"
                >
                  {trans ||
                    (targetLang === 'en'
                      ? ayah.english
                      : translating
                      ? 'Translating directly from Arabic…'
                      : '—')}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
