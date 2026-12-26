import {
  ALL_114_SURAHS,
  ALL_30_JUZ,
  ALL_7_MANZILS,
  clampMushafPage,
  computeGlobalAyahNumber,
  getJuzForMushafPage,
  HADITH_COLLECTIONS,
  OFFLINE_STARTER_HADITHS,
  OFFLINE_STARTER_SURAHS,
  QARI_RECITERS,
  type HadithCollectionMeta,
  type HadithRecord,
  type MushafLineWordSpan,
  type MushafPageLine,
  type QuranAyahRecord,
  type QuranWordGloss,
} from '../data/quranMetadata';
import {
  getOfflineAudioBlob,
  getOfflineHadithSection,
  getOfflineJuzBundle,
  getOfflineMushafPageBundle,
  getOfflineSurahBundle,
  saveOfflineAudioBlob,
  saveOfflineHadithSection,
  saveOfflineJuzBundle,
  saveOfflineMushafPageBundle,
  saveOfflineSurahBundle,
} from './quranOfflineStore';
import { getOptimizationPolicy } from './resourceOptimizer';

export interface QuranSearchHit {
  surahNumber: number;
  ayahNumber: number;
  globalNumber: number;
  surahEnglishName: string;
  surahArabicName: string;
  arabicText: string;
  matchedText: string;
  sourceLabel: string;
}

export interface QuranVerseTafsirData {
  reference: string;
  transliteration: string;
  wordByWord: QuranWordGloss[];
  tafsirEnglishSource: string;
  tafsirEnglishHtmlOrText: string;
  tafsirArabicMuyassar: string;
  tafsirArabicJalalayn?: string;
}

export interface HadithSectionMeta {
  sectionNumber: number;
  title: string;
  hadithStart?: number;
  hadithEnd?: number;
}

export type ArabicBookCategory =
  | 'all'
  | 'tafsir'
  | 'hadith'
  | 'seerah'
  | 'fiqh'
  | 'arabic_literature';

export interface ArabicIslamicBookItem {
  id: string;
  title: string;
  author: string;
  category: ArabicBookCategory;
  language: string;
  year?: string;
  publisher?: string;
  volume?: string;
  part?: string;
  pageCount?: number;
  coverUrl?: string;
  description: string;
  sourceName: 'Internet Archive' | 'Open Library' | 'Wikisource';
  readUrl: string;
  downloadPdfUrl?: string;
  formats: string[];
  accessLabel: string;
}

// Memory caches for low-data reuse
const memSurahCache = new Map<number, QuranAyahRecord[]>();
const memJuzCache = new Map<number, QuranAyahRecord[]>();
const memPageCache = new Map<number, QuranAyahRecord[]>();
const memPageBundleCache = new Map<number, MushafPageBundleResult>();
const inflightPageRequests = new Map<number, Promise<MushafPageBundleResult>>();
const memSunniEditionCache = new Map<string, Record<string, string>>();
const memTafsirCache = new Map<string, QuranVerseTafsirData>();
const memHadithSectionsMetaCache = new Map<string, HadithSectionMeta[]>();
const memHadithSectionCache = new Map<string, HadithRecord[]>();
const memArabicBooksCache = new Map<string, ArabicIslamicBookItem[]>();

export function normalizeArabicText(input: string): string {
  return (input || '')
    // Remove Quranic annotation signs & harakat (U+0610..U+061A, U+064B..U+065F, U+0670, U+06D6..U+06ED)
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/ٱ|أ|إ|آ/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ـ/g, '')
    .trim();
}

export function getEffectiveQariBitrate(reciterId?: string): 64 | 128 {
  const policy = getOptimizationPolicy();
  if (policy.isSlowNetwork || policy.isVeryLowBandwidth || policy.powerSaverActive) {
    return 64;
  }
  const found = QARI_RECITERS.find((q) => q.id === reciterId);
  return found?.defaultBitrate || 128;
}

export function buildQariAyahAudioUrl(
  reciterId: string,
  globalAyahNumber: number,
  bitrateOverride?: 64 | 128
): string {
  const safeGlobal = Math.max(1, Math.min(6236, Math.round(globalAyahNumber)));
  const bitrate = bitrateOverride || getEffectiveQariBitrate(reciterId);
  return `https://cdn.islamic.network/quran/audio/${bitrate}/${reciterId}/${safeGlobal}.mp3`;
}

export function buildQariSurahAudioUrl(
  reciterId: string,
  surahNumber: number,
  bitrateOverride?: 64 | 128
): string {
  const safeSurah = Math.max(1, Math.min(114, Math.round(surahNumber)));
  const bitrate = bitrateOverride || getEffectiveQariBitrate(reciterId);
  return `https://cdn.islamic.network/quran/audio-surah/${bitrate}/${reciterId}/${safeSurah}.mp3`;
}

const FAMOUS_VERSE_LANDMARKS: Array<{ pattern: RegExp; surah: number; ayah: number; label: string }> = [
  { pattern: /\b(ayatul\s*kursi|ayat\s*al\s*kursi|kursi|throne)\b/i, surah: 2, ayah: 255, label: 'Ayatul Kursi (Al-Baqara 2:255)' },
  { pattern: /\b(amanar\s*rasul|last\s*two.*baqarah|2:285)\b/i, surah: 2, ayah: 285, label: 'Al-Baqara 2:285' },
  { pattern: /\b(light\s*verse|ayat\s*an\s*nur|noor)\b/i, surah: 24, ayah: 35, label: 'An-Noor 24:35' },
  { pattern: /\b(yaseen|yasin)\b/i, surah: 36, ayah: 1, label: 'Surah Yaseen (36:1)' },
  { pattern: /\b(mulk|tabarak)\b/i, surah: 67, ayah: 1, label: 'Surah Al-Mulk (67:1)' },
  { pattern: /\b(kahf|cave)\b/i, surah: 18, ayah: 1, label: 'Surah Al-Kahf (18:1)' },
  { pattern: /\b(rahman|ar-rahman)\b/i, surah: 55, ayah: 1, label: 'Surah Ar-Rahmaan (55:1)' },
  { pattern: /\b(ikhlas|ikhlaas|qul\s*huwallah)\b/i, surah: 112, ayah: 1, label: 'Surah Al-Ikhlaas (112:1)' },
  { pattern: /\b(fatiha|faatiha|fathiha|opening)\b/i, surah: 1, ayah: 1, label: 'Surah Al-Faatiha (1:1)' },
];

export interface ParsedQuranQuery {
  directRef?: { surah: number; ayah: number; label: string };
  matchingSurahs: Array<{ number: number; englishName: string; name: string; englishNameTranslation: string }>;
  juzMatch?: number;
}

export function parseQuranSearchQuery(rawQuery: string): ParsedQuranQuery {
  const q = rawQuery.trim();
  if (!q) return { matchingSurahs: [] };

  // 1. Direct "surah:ayah" like "2:255" or "18 10"
  const refMatch = q.match(/^(\d{1,3})\s*[:\-/\s]\s*(\d{1,3})$/);
  if (refMatch) {
    const surah = Number(refMatch[1]);
    const ayah = Number(refMatch[2]);
    const meta = ALL_114_SURAHS.find((s) => s.number === surah);
    if (meta && ayah >= 1 && ayah <= meta.numberOfAyahs) {
      return {
        directRef: { surah, ayah, label: `${meta.englishName} (${surah}:${ayah})` },
        matchingSurahs: [meta],
      };
    }
  }

  // 2. Single Surah number or Para/Juz query
  const juzMatch = q.match(/^(?:juz|para|جزء|पारा)\s*(\d{1,2})$/i);
  if (juzMatch) {
    const jNum = Number(juzMatch[1]);
    if (jNum >= 1 && jNum <= 30) {
      const j = ALL_30_JUZ[jNum - 1];
      return {
        directRef: { surah: j.startSurah, ayah: j.startAyah, label: `Para / Juz ${j.number} (${j.nameEnglish})` },
        matchingSurahs: ALL_114_SURAHS.filter((s) => s.number === j.startSurah),
        juzMatch: jNum,
      };
    }
  }

  if (/^\d{1,3}$/.test(q)) {
    const sNum = Number(q);
    const meta = ALL_114_SURAHS.find((s) => s.number === sNum);
    if (meta) {
      return {
        directRef: { surah: meta.number, ayah: 1, label: `Surah ${meta.number}. ${meta.englishName}` },
        matchingSurahs: [meta],
      };
    }
  }

  // 3. Landmark verses (Ayatul Kursi, etc.)
  let directRef: ParsedQuranQuery['directRef'];
  for (const lm of FAMOUS_VERSE_LANDMARKS) {
    if (lm.pattern.test(q)) {
      directRef = { surah: lm.surah, ayah: lm.ayah, label: lm.label };
      break;
    }
  }

  // 4. Surah name fuzzy match (English, Arabic normalized, Translation)
  const normQ = normalizeArabicText(q).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF\s]/g, '');
  const matchingSurahs = ALL_114_SURAHS.filter((s) => {
    const eng = s.englishName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const tr = s.englishNameTranslation.toLowerCase();
    const ar = normalizeArabicText(s.name);
    const plainQ = normQ.replace(/\s+/g, '');
    return (
      eng.includes(plainQ) ||
      tr.includes(normQ) ||
      (ar && ar.includes(normalizeArabicText(q)))
    );
  }).slice(0, 8);

  if (!directRef && matchingSurahs.length === 1) {
    const m = matchingSurahs[0];
    directRef = { surah: m.number, ayah: 1, label: `${m.englishName} (${m.englishNameTranslation})` };
  }

  return { directRef, matchingSurahs };
}

interface AlQuranApiEditionResponse {
  data?: Array<{
    number?: number;
    name?: string;
    englishName?: string;
    ayahs?: Array<{
      number: number;
      numberInSurah: number;
      text: string;
      juz?: number;
      manzil?: number;
      page?: number;
      ruku?: number;
      hizbQuarter?: number;
    }>;
  }>;
}

export async function fetchSurahFull(
  surahNumber: number,
  options?: { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<{ ayahs: QuranAyahRecord[]; fromOffline: boolean }> {
  const safeSurah = Math.max(1, Math.min(114, surahNumber));

  if (!options?.forceRefresh && memSurahCache.has(safeSurah)) {
    return { ayahs: memSurahCache.get(safeSurah)!, fromOffline: false };
  }

  const offlineSaved = await getOfflineSurahBundle(safeSurah);
  if (offlineSaved && offlineSaved.ayahs.length > 0 && (getOptimizationPolicy().isOffline || !options?.forceRefresh)) {
    memSurahCache.set(safeSurah, offlineSaved.ayahs);
    return { ayahs: offlineSaved.ayahs, fromOffline: true };
  }

  const editions = 'quran-uthmani,en.sahih,en.transliteration,ur.jalandhry,hi.hindi,ar.muyassar';
  try {
    const res = await fetch(`https://api.alquran.cloud/v1/surah/${safeSurah}/editions/${editions}`, {
      signal: options?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as AlQuranApiEditionResponse;
    const blocks = json.data || [];
    const arBlock = blocks[0];
    const enList = blocks[1]?.ayahs || [];
    const trList = blocks[2]?.ayahs || [];
    const urList = blocks[3]?.ayahs || [];
    const hiList = blocks[4]?.ayahs || [];
    const muyassarList = blocks[5]?.ayahs || [];
    const arList = arBlock?.ayahs || [];

    if (arList.length === 0) throw new Error('Empty Surah payload');

    const records: QuranAyahRecord[] = arList.map((a, idx) => ({
      number: a.number || computeGlobalAyahNumber(safeSurah, a.numberInSurah),
      surahNumber: safeSurah,
      surahName: arBlock?.name,
      surahEnglishName: arBlock?.englishName,
      numberInSurah: a.numberInSurah,
      juz: a.juz || 1,
      manzil: a.manzil || 1,
      page: a.page || 1,
      ruku: a.ruku || 1,
      hizbQuarter: a.hizbQuarter || 1,
      arabic: a.text,
      english: enList[idx]?.text || '',
      transliteration: trList[idx]?.text || '',
      urdu: urList[idx]?.text || '',
      hindi: hiList[idx]?.text || '',
      muyassarArabic: muyassarList[idx]?.text || '',
    }));

    memSurahCache.set(safeSurah, records);
    return { ayahs: records, fromOffline: false };
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    if (offlineSaved && offlineSaved.ayahs.length > 0) {
      return { ayahs: offlineSaved.ayahs, fromOffline: true };
    }
    if (OFFLINE_STARTER_SURAHS[safeSurah]) {
      return { ayahs: OFFLINE_STARTER_SURAHS[safeSurah], fromOffline: true };
    }
    throw err;
  }
}

export async function downloadSurahTextAndOptionalAudio(
  surahNumber: number,
  reciterId: string,
  includeAudio: boolean,
  onProgress?: (pct: number, statusText: string) => void
): Promise<{ ayahsSaved: number; audioSaved: boolean }> {
  onProgress?.(10, 'Fetching authentic Arabic & translations...');
  const { ayahs } = await fetchSurahFull(surahNumber, { forceRefresh: true });
  const meta = ALL_114_SURAHS.find((s) => s.number === surahNumber) || ALL_114_SURAHS[0];
  await saveOfflineSurahBundle(surahNumber, meta.englishName, meta.name, ayahs);
  onProgress?.(includeAudio ? 35 : 100, 'Surah text & translations saved offline.');

  if (!includeAudio) {
    return { ayahsSaved: ayahs.length, audioSaved: false };
  }

  const bitrate = getEffectiveQariBitrate(reciterId);
  // Try full-surah MP3 first (much faster & compact single download for offline student playback)
  try {
    onProgress?.(45, 'Downloading full-Surah Qari audio...');
    const surahUrl = buildQariSurahAudioUrl(reciterId, surahNumber, bitrate);
    const resp = await fetch(surahUrl);
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob.size > 4096) {
        await saveOfflineAudioBlob({
          key: `${reciterId}:surah:${surahNumber}`,
          reciterId,
          surahNumber,
          bitrate,
          blob,
        });
        onProgress?.(100, 'Surah text + full recitation saved offline.');
        return { ayahsSaved: ayahs.length, audioSaved: true };
      }
    }
  } catch {
    // Fallback to Ayat-by-Ayat download if full-surah stream fails (e.g. concise surahs or CDN constraint)
  }

  // Fallback: fetch individual Ayat MP3s (especially good for short Surahs or fallback)
  let savedCount = 0;
  for (let i = 0; i < ayahs.length; i++) {
    const a = ayahs[i];
    const pct = 45 + Math.round(((i + 1) / ayahs.length) * 55);
    onProgress?.(pct, `Saving Ayah ${i + 1}/${ayahs.length} audio...`);
    try {
      const url = buildQariAyahAudioUrl(reciterId, a.number, bitrate);
      const r = await fetch(url);
      if (r.ok) {
        const blob = await r.blob();
        await saveOfflineAudioBlob({
          key: `${reciterId}:ayah:${a.number}`,
          reciterId,
          surahNumber,
          ayahNumber: a.numberInSurah,
          globalAyah: a.number,
          bitrate,
          blob,
        });
        savedCount++;
      }
    } catch {
      // skip single ayah failure cleanly
    }
  }
  onProgress?.(100, savedCount > 0 ? 'Saved offline.' : 'Text saved offline; audio CDN unreachable.');
  return { ayahsSaved: ayahs.length, audioSaved: savedCount > 0 };
}

export async function resolvePlayableQariAudioUrl(
  reciterId: string,
  surahNumber: number,
  globalAyahNumber?: number
): Promise<{ url: string; isOfflineBlob: boolean }> {
  if (globalAyahNumber) {
    const ayahKey = `${reciterId}:ayah:${globalAyahNumber}`;
    const offlineAyah = await getOfflineAudioBlob(ayahKey);
    if (offlineAyah) {
      return { url: URL.createObjectURL(offlineAyah), isOfflineBlob: true };
    }
    return { url: buildQariAyahAudioUrl(reciterId, globalAyahNumber), isOfflineBlob: false };
  }
  const surahKey = `${reciterId}:surah:${surahNumber}`;
  const offlineSurah = await getOfflineAudioBlob(surahKey);
  if (offlineSurah) {
    return { url: URL.createObjectURL(offlineSurah), isOfflineBlob: true };
  }
  return { url: buildQariSurahAudioUrl(reciterId, surahNumber), isOfflineBlob: false };
}

export interface MushafPageGroup {
  pageNumber: number;
  juzNumber: number;
  ayahs: QuranAyahRecord[];
}

export function groupAyahsByMushafPage(ayahs: QuranAyahRecord[]): MushafPageGroup[] {
  const groups = new Map<number, MushafPageGroup>();
  for (const a of ayahs) {
    const pNum = a.page || 1;
    let g = groups.get(pNum);
    if (!g) {
      g = { pageNumber: pNum, juzNumber: a.juz || 1, ayahs: [] };
      groups.set(pNum, g);
    }
    g.ayahs.push(a);
  }
  return Array.from(groups.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function fetchJuzVerses(
  juzNumber: number,
  options?: AbortSignal | { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<QuranAyahRecord[]> {
  const safeJuz = Math.max(1, Math.min(30, juzNumber));
  const signal =
    options && 'aborted' in options ? (options as AbortSignal) : options?.signal;
  const forceRefresh =
    options && !('aborted' in options) ? Boolean(options.forceRefresh) : false;

  if (!forceRefresh && memJuzCache.has(safeJuz)) {
    return memJuzCache.get(safeJuz)!;
  }

  const offlineSaved = await getOfflineJuzBundle(safeJuz);
  if (offlineSaved && offlineSaved.ayahs.length > 0 && (getOptimizationPolicy().isOffline || !forceRefresh)) {
    memJuzCache.set(safeJuz, offlineSaved.ayahs);
    return offlineSaved.ayahs;
  }

  try {
    const [arRes, enRes, hiRes, urRes] = await Promise.all([
      fetch(`https://api.alquran.cloud/v1/juz/${safeJuz}/quran-uthmani`, { signal }),
      fetch(`https://api.alquran.cloud/v1/juz/${safeJuz}/en.sahih`, { signal }),
      fetch(`https://api.alquran.cloud/v1/juz/${safeJuz}/hi.hindi`, { signal }).catch(() => null),
      fetch(`https://api.alquran.cloud/v1/juz/${safeJuz}/ur.jalandhry`, { signal }).catch(() => null),
    ]);
    if (!arRes.ok) throw new Error(`HTTP ${arRes.status}`);
    const arJson = (await arRes.json()) as {
      data?: {
        ayahs?: Array<{
          number: number;
          numberInSurah: number;
          text: string;
          juz: number;
          manzil: number;
          page: number;
          ruku: number;
          hizbQuarter: number;
          surah: { number: number; name: string; englishName: string };
        }>;
      };
    };
    const enJson = enRes.ok ? ((await enRes.json()) as { data?: { ayahs?: Array<{ text: string }> } }) : null;
    const hiJson = hiRes && hiRes.ok ? ((await hiRes.json()) as { data?: { ayahs?: Array<{ text: string }> } }) : null;
    const urJson = urRes && urRes.ok ? ((await urRes.json()) as { data?: { ayahs?: Array<{ text: string }> } }) : null;

    const list = arJson.data?.ayahs || [];
    const enList = enJson?.data?.ayahs || [];
    const hiList = hiJson?.data?.ayahs || [];
    const urList = urJson?.data?.ayahs || [];

    const merged: QuranAyahRecord[] = list.map((a, idx) => ({
      number: a.number,
      surahNumber: a.surah?.number || 1,
      surahName: a.surah?.name,
      surahEnglishName: a.surah?.englishName,
      numberInSurah: a.numberInSurah,
      juz: a.juz || safeJuz,
      manzil: a.manzil || 1,
      page: a.page || 1,
      ruku: a.ruku || 1,
      hizbQuarter: a.hizbQuarter || 1,
      arabic: a.text,
      english: enList[idx]?.text || '',
      hindi: hiList[idx]?.text || '',
      urdu: urList[idx]?.text || '',
    }));

    if (merged.length > 0) {
      memJuzCache.set(safeJuz, merged);
      const jMeta = ALL_30_JUZ[safeJuz - 1];
      void saveOfflineJuzBundle(
        safeJuz,
        jMeta?.nameEnglish || `Para ${safeJuz}`,
        jMeta?.nameArabic || '',
        merged
      );
    }
    return merged;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (offlineSaved && offlineSaved.ayahs.length > 0) {
      return offlineSaved.ayahs;
    }
    if (safeJuz === 1 && OFFLINE_STARTER_SURAHS[1]) {
      return OFFLINE_STARTER_SURAHS[1];
    }
    if (safeJuz === 30) {
      const juz30Starter = [
        ...(OFFLINE_STARTER_SURAHS[112] || []),
        ...(OFFLINE_STARTER_SURAHS[113] || []),
        ...(OFFLINE_STARTER_SURAHS[114] || []),
      ];
      if (juz30Starter.length > 0) {
        return juz30Starter;
      }
    }
    throw err;
  }
}

export interface MushafPageBundleResult {
  pageNumber: number;
  juzNumber: number;
  ayahs: QuranAyahRecord[];
  lines15: MushafPageLine[];
  fromOffline: boolean;
}

interface QuranComByPageResponse {
  verses?: Array<{
    verse_key: string;
    words?: Array<{
      position: number;
      char_type_name?: string;
      text_indopak?: string;
      text?: string;
      line_number?: number;
      translation?: { text?: string };
      transliteration?: { text?: string };
    }>;
  }>;
}

function parseIndoPakPageWords(
  verses: QuranComByPageResponse['verses'] | undefined
): { lines15: MushafPageLine[]; verseTextMap: Map<string, string> } {
  const lineBuckets = new Map<number, MushafLineWordSpan[]>();
  const verseTextMap = new Map<string, string>();
  if (!Array.isArray(verses)) return { lines15: [], verseTextMap };

  for (const v of verses) {
    const [sStr, aStr] = String(v.verse_key || '').split(':');
    const surahNumber = Number(sStr) || 1;
    const numberInSurah = Number(aStr) || 1;
    const wordTexts: string[] = [];

    for (const w of v.words || []) {
      const spanText = String(w.text_indopak || w.text || '').trim();
      if (!spanText) continue;
      const isEndMark = w.char_type_name === 'end';
      if (!isEndMark) {
        wordTexts.push(spanText);
      }
      const lineNum = Math.max(1, Math.min(15, Number(w.line_number) || 1));
      const list = lineBuckets.get(lineNum) || [];
      list.push({
        verseKey: v.verse_key,
        surahNumber,
        numberInSurah,
        text: spanText,
        isEndMark,
      });
      lineBuckets.set(lineNum, list);
    }

    if (wordTexts.length > 0) {
      verseTextMap.set(v.verse_key, wordTexts.join(' '));
    }
  }

  const lines15: MushafPageLine[] = Array.from(lineBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([lineNumber, spans]) => ({ lineNumber, spans }));

  return { lines15, verseTextMap };
}

export async function fetchMushafPageBundle(
  pageNumber: number,
  options?: { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<MushafPageBundleResult> {
  const safePage = clampMushafPage(pageNumber);
  const juzMeta = getJuzForMushafPage(safePage);

  if (!options?.forceRefresh && memPageBundleCache.has(safePage)) {
    return memPageBundleCache.get(safePage)!;
  }

  const offlineSaved = await getOfflineMushafPageBundle(safePage);
  if (
    offlineSaved &&
    offlineSaved.ayahs.length > 0 &&
    (getOptimizationPolicy().isOffline || (!options?.forceRefresh && offlineSaved.lines15.length > 0))
  ) {
    const cached: MushafPageBundleResult = {
      pageNumber: safePage,
      juzNumber: offlineSaved.juzNumber || juzMeta.number,
      ayahs: offlineSaved.ayahs,
      lines15: offlineSaved.lines15,
      fromOffline: true,
    };
    memPageBundleCache.set(safePage, cached);
    memPageCache.set(safePage, cached.ayahs);
    return cached;
  }

  const signal = options?.signal;
  if (!signal && inflightPageRequests.has(safePage)) {
    return inflightPageRequests.get(safePage)!;
  }

  const runFetch = async (): Promise<MushafPageBundleResult> => {
    try {
      const [arRes, indoRes, kanzUrRes, kanzEnRes, hiRes] = await Promise.all([
        fetch(`https://api.alquran.cloud/v1/page/${safePage}/quran-uthmani`, { signal }),
        fetch(
          `https://api.quran.com/api/v4/verses/by_page/${safePage}?words=true&word_fields=text_indopak,line_number&per_page=50`,
          { signal }
        ).catch(() => null),
        fetch(`https://api.alquran.cloud/v1/page/${safePage}/ur.kanzuliman`, { signal }).catch(() => null),
        fetch(`https://api.alquran.cloud/v1/page/${safePage}/en.ahmedraza`, { signal }).catch(() => null),
        fetch(`https://api.alquran.cloud/v1/page/${safePage}/hi.hindi`, { signal }).catch(() => null),
      ]);
      if (!arRes.ok) throw new Error(`HTTP ${arRes.status}`);

      const arJson = (await arRes.json()) as {
        data?: {
          ayahs?: Array<{
            number: number;
            numberInSurah: number;
            text: string;
            juz: number;
            manzil: number;
            page: number;
            ruku: number;
            hizbQuarter: number;
            surah: { number: number; name: string; englishName: string };
          }>;
        };
      };

      const indoJson =
        indoRes && indoRes.ok ? ((await indoRes.json()) as QuranComByPageResponse) : null;
      const kanzUrJson =
        kanzUrRes && kanzUrRes.ok
          ? ((await kanzUrRes.json()) as { data?: { ayahs?: Array<{ text: string }> } })
          : null;
      const kanzEnJson =
        kanzEnRes && kanzEnRes.ok
          ? ((await kanzEnRes.json()) as { data?: { ayahs?: Array<{ text: string }> } })
          : null;
      const hiJson =
        hiRes && hiRes.ok
          ? ((await hiRes.json()) as { data?: { ayahs?: Array<{ text: string }> } })
          : null;

      const { lines15, verseTextMap } = parseIndoPakPageWords(indoJson?.verses);

      const list = arJson.data?.ayahs || [];
      const kanzUrList = kanzUrJson?.data?.ayahs || [];
      const kanzEnList = kanzEnJson?.data?.ayahs || [];
      const hiList = hiJson?.data?.ayahs || [];

      const merged: QuranAyahRecord[] = list.map((a, idx) => {
        const sNum = a.surah?.number || 1;
        const vKey = `${sNum}:${a.numberInSurah}`;
        return {
          number: a.number,
          surahNumber: sNum,
          surahName: a.surah?.name,
          surahEnglishName: a.surah?.englishName,
          numberInSurah: a.numberInSurah,
          juz: a.juz || juzMeta.number,
          manzil: a.manzil || 1,
          page: a.page || safePage,
          ruku: a.ruku || 1,
          hizbQuarter: a.hizbQuarter || 1,
          arabic: a.text,
          arabicIndoPak: verseTextMap.get(vKey) || a.text,
          english: kanzEnList[idx]?.text || '',
          englishAhmedRaza: kanzEnList[idx]?.text || '',
          hindi: hiList[idx]?.text || '',
          urdu: kanzUrList[idx]?.text || '',
          urduKanzulIman: kanzUrList[idx]?.text || '',
        };
      });

      const result: MushafPageBundleResult = {
        pageNumber: safePage,
        juzNumber: merged[0]?.juz || juzMeta.number,
        ayahs: merged,
        lines15,
        fromOffline: false,
      };

      if (merged.length > 0) {
        memPageBundleCache.set(safePage, result);
        memPageCache.set(safePage, merged);
        void saveOfflineMushafPageBundle(safePage, result.juzNumber, merged, lines15);
      }
      return result;
    } catch (err) {
      if (signal?.aborted) throw err;

      if (offlineSaved && offlineSaved.ayahs.length > 0) {
        return {
          pageNumber: safePage,
          juzNumber: offlineSaved.juzNumber || juzMeta.number,
          ayahs: offlineSaved.ayahs,
          lines15: offlineSaved.lines15,
          fromOffline: true,
        };
      }

      // Check if user saved the enclosing Juz offline
      const juzOffline = await getOfflineJuzBundle(juzMeta.number);
      if (juzOffline && juzOffline.ayahs.length > 0) {
        const pageAyahs = juzOffline.ayahs.filter((a) => a.page === safePage);
        if (pageAyahs.length > 0) {
          return {
            pageNumber: safePage,
            juzNumber: juzMeta.number,
            ayahs: pageAyahs,
            lines15: [],
            fromOffline: true,
          };
        }
      }

      // Offline starter fallback for Page 1 & Page 604
      const starterMatches = Object.values(OFFLINE_STARTER_SURAHS)
        .flat()
        .filter((a) => a.page === safePage);
      if (starterMatches.length > 0) {
        return {
          pageNumber: safePage,
          juzNumber: starterMatches[0].juz,
          ayahs: starterMatches,
          lines15: [],
          fromOffline: true,
        };
      }

      throw err;
    }
  };

  if (signal) {
    return runFetch();
  }
  const p = runFetch().finally(() => inflightPageRequests.delete(safePage));
  inflightPageRequests.set(safePage, p);
  return p;
}

export function prefetchAdjacentMushafPages(pageNumber: number): void {
  const policy = getOptimizationPolicy();
  if (policy.isOffline || policy.isSlowNetwork || policy.isVeryLowBandwidth || policy.powerSaverActive) {
    return;
  }
  const safe = clampMushafPage(pageNumber);
  if (safe < 604 && !memPageBundleCache.has(safe + 1)) {
    void fetchMushafPageBundle(safe + 1).catch(() => {});
  }
  if (safe > 1 && !memPageBundleCache.has(safe - 1)) {
    void fetchMushafPageBundle(safe - 1).catch(() => {});
  }
}

export async function fetchMushafPage(
  pageNumber: number,
  signal?: AbortSignal
): Promise<QuranAyahRecord[]> {
  const bundle = await fetchMushafPageBundle(pageNumber, { signal });
  return bundle.ayahs;
}

export async function fetchSunniEditionForScope(
  scopeType: 'page' | 'juz' | 'surah',
  scopeId: number,
  editionId: 'ur.kanzuliman' | 'en.ahmedraza' | 'ur.qadri' | 'en.sahih' | 'ur.jalandhry',
  signal?: AbortSignal
): Promise<Record<string, string>> {
  const cacheKey = `${scopeType}:${scopeId}:${editionId}`;
  if (memSunniEditionCache.has(cacheKey)) {
    return memSunniEditionCache.get(cacheKey)!;
  }
  const endpoint =
    scopeType === 'page'
      ? `https://api.alquran.cloud/v1/page/${clampMushafPage(scopeId)}/${editionId}`
      : scopeType === 'juz'
      ? `https://api.alquran.cloud/v1/juz/${Math.max(1, Math.min(30, scopeId))}/${editionId}`
      : `https://api.alquran.cloud/v1/surah/${Math.max(1, Math.min(114, scopeId))}/${editionId}`;

  const res = await fetch(endpoint, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: {
      number?: number;
      ayahs?: Array<{
        numberInSurah: number;
        text: string;
        surah?: { number: number };
      }>;
    };
  };
  const surahFallback = scopeType === 'surah' ? json.data?.number || scopeId : 1;
  const out: Record<string, string> = {};
  for (const a of json.data?.ayahs || []) {
    const sNum = a.surah?.number || surahFallback;
    out[`${sNum}:${a.numberInSurah}`] = a.text;
  }
  if (Object.keys(out).length > 0) {
    memSunniEditionCache.set(cacheKey, out);
  }
  return out;
}

export async function downloadAll30ParasSequential(options?: {
  onProgress?: (completed: number, total: number, currentJuz: number) => void;
  signal?: AbortSignal;
}): Promise<{ downloaded: number; skipped: number; failed: number }> {
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;

  for (let juz = 1; juz <= 30; juz++) {
    if (options?.signal?.aborted) break;
    options?.onProgress?.(juz - 1, 30, juz);
    const existing = await getOfflineJuzBundle(juz);
    if (existing && existing.ayahs.length > 0) {
      skipped++;
      continue;
    }
    try {
      const ayahs = await fetchJuzVerses(juz, { signal: options?.signal, forceRefresh: true });
      if (ayahs.length > 0) downloaded++;
      else failed++;
    } catch {
      if (options?.signal?.aborted) break;
      failed++;
    }
  }
  options?.onProgress?.(30, 30, 30);
  return { downloaded, skipped, failed };
}

export async function fetchManzilStartSurah(manzilNumber: number): Promise<number> {
  const m = ALL_7_MANZILS.find((item) => item.number === manzilNumber) || ALL_7_MANZILS[0];
  return m.startSurah;
}

export async function fetchVerseTafsirAndWords(
  surahNumber: number,
  ayahNumber: number,
  muyassarFallback = '',
  transliterationFallback = '',
  signal?: AbortSignal
): Promise<QuranVerseTafsirData> {
  const key = `${surahNumber}:${ayahNumber}`;
  if (memTafsirCache.has(key)) return memTafsirCache.get(key)!;

  let wordByWord: QuranWordGloss[] = [];
  let tafsirText = '';
  let tafsirSource = 'Tafsir Ibn Kathir (Abridged)';
  let muyassar = muyassarFallback;
  let transliteration = transliterationFallback;

  try {
    const [verseRes, tafsirRes] = await Promise.all([
      fetch(
        `https://api.quran.com/api/v4/verses/by_key/${key}?language=en&words=true&word_fields=text_uthmani,transliteration,translation`,
        { signal }
      ).catch(() => null),
      fetch(`https://api.quran.com/api/v4/tafsirs/169/by_ayah/${key}`, { signal }).catch(() => null),
    ]);

    if (verseRes && verseRes.ok) {
      const vj = (await verseRes.json()) as {
        verse?: {
          words?: Array<{
            position: number;
            char_type_name?: string;
            text_uthmani?: string;
            text?: string;
            transliteration?: { text?: string };
            translation?: { text?: string };
          }>;
        };
      };
      const rawWords = vj.verse?.words || [];
      wordByWord = rawWords
        .filter((w) => w.char_type_name !== 'end')
        .map((w) => ({
          position: w.position,
          arabic: w.text_uthmani || w.text || '',
          transliteration: w.transliteration?.text || '',
          translation: w.translation?.text || '',
        }));
      if (!transliteration && wordByWord.length > 0) {
        transliteration = wordByWord.map((w) => w.transliteration).filter(Boolean).join(' ');
      }
    }

    if (tafsirRes && tafsirRes.ok) {
      const tj = (await tafsirRes.json()) as {
        tafsir?: { text?: string; resource_name?: string };
      };
      if (tj.tafsir?.text) {
        // Strip safe HTML tags into clean structured paragraphs
        tafsirText = tj.tafsir.text
          .replace(/<h[1-6][^>]*>/gi, '\n')
          .replace(/<\/h[1-6]>/gi, '\n')
          .replace(/<p[^>]*>/gi, '')
          .replace(/<\/p>/gi, '\n\n')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&quot;/g, '"')
          .replace(/&apos;|&#39;/g, "'")
          .replace(/&amp;/g, '&')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        tafsirSource = tj.tafsir.resource_name || tafsirSource;
      }
    }
  } catch {
    // Graceful fallback to AlQuran Cloud Muyassar
  }

  let jalalayn = '';
  const tafsirFetches: Array<Promise<void>> = [];

  if (!muyassar) {
    tafsirFetches.push(
      fetch(`https://api.alquran.cloud/v1/ayah/${key}/ar.muyassar`, { signal })
        .then(async (arTaf) => {
          if (arTaf.ok) {
            const aj = (await arTaf.json()) as { data?: { text?: string } };
            muyassar = aj.data?.text || '';
          }
        })
        .catch(() => {})
    );
  }

  tafsirFetches.push(
    fetch(`https://api.alquran.cloud/v1/ayah/${key}/ar.jalalayn`, { signal })
      .then(async (jalRes) => {
        if (jalRes.ok) {
          const jj = (await jalRes.json()) as { data?: { text?: string } };
          jalalayn = jj.data?.text || '';
        }
      })
      .catch(() => {})
  );

  await Promise.all(tafsirFetches);

  const result: QuranVerseTafsirData = {
    reference: key,
    transliteration,
    wordByWord,
    tafsirEnglishSource: tafsirSource,
    tafsirEnglishHtmlOrText: tafsirText,
    tafsirArabicMuyassar: muyassar,
    tafsirArabicJalalayn: jalalayn,
  };
  if (tafsirText || wordByWord.length > 0 || muyassar || jalalayn) {
    memTafsirCache.set(key, result);
  }
  return result;
}

export async function searchQuranOnline(
  query: string,
  edition:
    | 'en.sahih'
    | 'hi.hindi'
    | 'ur.jalandhry'
    | 'ur.kanzuliman'
    | 'en.ahmedraza'
    | 'ur.qadri'
    | 'quran-uthmani' = 'en.sahih',
  signal?: AbortSignal
): Promise<QuranSearchHit[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  const hits: QuranSearchHit[] = [];

  // Search local cached/offline Surahs first
  const normQ = normalizeArabicText(clean).toLowerCase();
  const searchPool = new Map<number, QuranAyahRecord[]>();
  for (const [sNum, ayahs] of memSurahCache.entries()) {
    searchPool.set(sNum, ayahs);
  }
  for (const [sKey, ayahs] of Object.entries(OFFLINE_STARTER_SURAHS)) {
    const sNum = Number(sKey);
    if (!searchPool.has(sNum)) searchPool.set(sNum, ayahs);
  }

  for (const [sNum, ayahs] of searchPool.entries()) {
    const meta = ALL_114_SURAHS.find((s) => s.number === sNum);
    for (const a of ayahs) {
      const hay = `${normalizeArabicText(a.arabic)} ${a.english} ${a.englishAhmedRaza || ''} ${a.hindi || ''} ${a.urdu || ''} ${a.urduKanzulIman || ''} ${a.transliteration || ''}`.toLowerCase();
      if (hay.includes(normQ)) {
        hits.push({
          surahNumber: sNum,
          ayahNumber: a.numberInSurah,
          globalNumber: a.number,
          surahEnglishName: meta?.englishName || `Surah ${sNum}`,
          surahArabicName: meta?.name || '',
          arabicText: a.arabic,
          matchedText: a.english || a.arabic,
          sourceLabel: 'Offline / Cached',
        });
      }
      if (hits.length >= 25) break;
    }
    if (hits.length >= 25) break;
  }

  // If online, also query official AlQuran search endpoint
  if (!getOptimizationPolicy().isOffline) {
    try {
      const isArabicQuery = /[\u0600-\u06FF]/.test(clean);
      const effectiveEdition =
        isArabicQuery && !edition.startsWith('ur.') ? 'quran-clean' : edition;
      const res = await fetch(
        `https://api.alquran.cloud/v1/search/${encodeURIComponent(clean)}/all/${effectiveEdition}`,
        { signal }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            matches?: Array<{
              number: number;
              numberInSurah: number;
              text: string;
              surah?: { number: number; englishName: string; name: string };
            }>;
          };
        };
        const matches = json.data?.matches || [];
        const seen = new Set(hits.map((h) => `${h.surahNumber}:${h.ayahNumber}`));
        for (const m of matches.slice(0, 30)) {
          const sNum = m.surah?.number || 1;
          const k = `${sNum}:${m.numberInSurah}`;
          if (seen.has(k)) continue;
          seen.add(k);
          hits.push({
            surahNumber: sNum,
            ayahNumber: m.numberInSurah,
            globalNumber: m.number,
            surahEnglishName: m.surah?.englishName || `Surah ${sNum}`,
            surahArabicName: m.surah?.name || '',
            arabicText: isArabicQuery ? m.text : '',
            matchedText: m.text,
            sourceLabel: isArabicQuery ? 'Arabic Quran' : effectiveEdition,
          });
        }
      }
    } catch {
      // Keep local hits cleanly
    }
  }

  return hits;
}

// ---------------- Verified Hadith Library API (Kutub al-Sittah) ----------------

export async function fetchHadithSectionsMeta(
  collectionId: HadithCollectionMeta['id'],
  signal?: AbortSignal
): Promise<HadithSectionMeta[]> {
  if (memHadithSectionsMetaCache.has(collectionId)) {
    return memHadithSectionsMetaCache.get(collectionId)!;
  }
  try {
    const res = await fetch(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/info.json`, {
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as Record<
      string,
      {
        metadata?: {
          sections?: Record<string, string>;
          section_details?: Record<string, { hadithnumber_first?: number; hadithnumber_last?: number }>;
        };
      }
    >;
    const info = json[collectionId]?.metadata;
    const sectionsObj = info?.sections || {};
    const detailsObj = info?.section_details || {};
    const list: HadithSectionMeta[] = Object.entries(sectionsObj)
      .filter(([numStr, title]) => Number(numStr) > 0 && Boolean(title?.trim()))
      .map(([numStr, title]) => {
        const num = Number(numStr);
        const det = detailsObj[numStr];
        return {
          sectionNumber: num,
          title: title.trim(),
          hadithStart: det?.hadithnumber_first,
          hadithEnd: det?.hadithnumber_last,
        };
      })
      .sort((a, b) => a.sectionNumber - b.sectionNumber);

    if (list.length > 0) {
      memHadithSectionsMetaCache.set(collectionId, list);
      return list;
    }
  } catch {
    // fallback below
  }

  return [
    { sectionNumber: 1, title: 'Book 1 (Starter / Revelation & Faith)' },
  ];
}

export async function fetchHadithSection(
  collectionId: HadithCollectionMeta['id'],
  sectionNumber: number,
  options?: { signal?: AbortSignal; lang?: 'eng' | 'urd'; saveOffline?: boolean; sectionTitle?: string }
): Promise<{ hadiths: HadithRecord[]; fromOffline: boolean }> {
  const key = `${collectionId}:sec:${sectionNumber}:${options?.lang || 'eng'}`;
  if (!options?.saveOffline && memHadithSectionCache.has(key)) {
    return { hadiths: memHadithSectionCache.get(key)!, fromOffline: false };
  }

  const offlineBundle = await getOfflineHadithSection(collectionId, sectionNumber);
  if (offlineBundle && (getOptimizationPolicy().isOffline || !options?.saveOffline)) {
    memHadithSectionCache.set(key, offlineBundle.hadiths);
    return { hadiths: offlineBundle.hadiths, fromOffline: true };
  }

  const colMeta = HADITH_COLLECTIONS.find((c) => c.id === collectionId) || HADITH_COLLECTIONS[0];
  const trEdition = options?.lang === 'urd' ? `urd-${collectionId}` : `eng-${collectionId}`;
  const arEdition = `ara-${collectionId}`;

  try {
    const [trRes, arRes] = await Promise.all([
      fetch(
        `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/${trEdition}/sections/${sectionNumber}.json`,
        { signal: options?.signal }
      ),
      fetch(
        `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/${arEdition}/sections/${sectionNumber}.json`,
        { signal: options?.signal }
      ).catch(() => null),
    ]);

    if (!trRes.ok) throw new Error(`HTTP ${trRes.status}`);
    const trJson = (await trRes.json()) as {
      metadata?: { name?: string; section?: Record<string, string> };
      hadiths?: Array<{
        hadithnumber: number;
        arabicnumber?: number;
        text: string;
        grades?: Array<{ name?: string; grade?: string }>;
        reference?: { book?: number; hadith?: number };
      }>;
    };
    const arJson =
      arRes && arRes.ok
        ? ((await arRes.json()) as {
            hadiths?: Array<{ hadithnumber: number; text: string }>;
          })
        : null;

    const arByNum = new Map<number, string>();
    for (const ah of arJson?.hadiths || []) {
      arByNum.set(ah.hadithnumber, ah.text);
    }

    const secName =
      options?.sectionTitle ||
      trJson.metadata?.section?.[String(sectionNumber)] ||
      `Book ${sectionNumber}`;

    const merged: HadithRecord[] = (trJson.hadiths || []).map((h) => {
      const topGrade = h.grades?.[0]?.grade || (collectionId === 'bukhari' || collectionId === 'muslim' ? 'Sahih' : undefined);
      const bookRef = h.reference?.book ?? sectionNumber;
      const inBookRef = h.reference?.hadith ?? h.hadithnumber;
      return {
        collectionId,
        collectionTitle: colMeta.title,
        hadithNumber: h.hadithnumber,
        bookNumber: bookRef,
        bookTitle: secName,
        arabicText: arByNum.get(h.hadithnumber) || '',
        englishText: options?.lang === 'urd' ? '' : h.text,
        urduText: options?.lang === 'urd' ? h.text : undefined,
        grade: topGrade,
        reference: `${colMeta.title} ${h.hadithnumber} (Book ${bookRef}, Hadith ${inBookRef})`,
      };
    });

    memHadithSectionCache.set(key, merged);
    if (options?.saveOffline && merged.length > 0) {
      await saveOfflineHadithSection(collectionId, sectionNumber, secName, merged);
    }
    return { hadiths: merged, fromOffline: false };
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    if (offlineBundle) {
      return { hadiths: offlineBundle.hadiths, fromOffline: true };
    }
    const starter = OFFLINE_STARTER_HADITHS[collectionId] || [];
    if (starter.length > 0) {
      return { hadiths: starter, fromOffline: true };
    }
    throw err;
  }
}

// ---------------- Global Arabic & Islamic Books Discovery ----------------

const CATEGORY_QUERY_MAP: Record<Exclude<ArabicBookCategory, 'all'>, string> = {
  tafsir: '(tafsir OR quran commentary OR التفسير OR ابن كثير)',
  hadith: '(hadith OR sahih bukhari OR sahih muslim OR الحديث OR صحيح)',
  seerah: '(seerah OR sirah OR prophet muhammad biography OR السيرة النبوية)',
  fiqh: '(fiqh OR islamic jurisprudence OR الفقه)',
  arabic_literature: '(arabic literature OR classical arabic OR الأدب العربي OR ديوان)',
};

export async function fetchArabicIslamicBooks(options: {
  query: string;
  category: ArabicBookCategory;
  signal?: AbortSignal;
}): Promise<ArabicIslamicBookItem[]> {
  const cleanQ = options.query.trim();
  const cacheKey = `${options.category}::${cleanQ.toLowerCase()}`;
  if (memArabicBooksCache.has(cacheKey)) {
    return memArabicBooksCache.get(cacheKey)!;
  }

  const catClause =
    options.category === 'all'
      ? '(islam OR quran OR hadith OR tafsir OR arabic)'
      : CATEGORY_QUERY_MAP[options.category];
  const userClause = cleanQ ? ` AND (${cleanQ})` : '';
  const archiveQuery = `mediatype:texts AND ${catClause}${userClause}`;

  const results: ArabicIslamicBookItem[] = [];

  try {
    const url =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(archiveQuery)}` +
      `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=year&fl[]=publisher&fl[]=volume&fl[]=description&fl[]=format` +
      `&sort[]=downloads+desc&rows=24&page=1&output=json`;
    const res = await fetch(url, { signal: options.signal });
    if (res.ok) {
      const json = (await res.json()) as {
        response?: {
          docs?: Array<{
            identifier: string;
            title?: string;
            creator?: string | string[];
            subject?: string | string[];
            language?: string | string[];
            year?: string | number;
            publisher?: string | string[];
            volume?: string;
            description?: string | string[];
            format?: string[];
          }>;
        };
      };
      for (const d of json.response?.docs || []) {
        if (!d.identifier || !d.title) continue;
        const creator = Array.isArray(d.creator) ? d.creator.join(', ') : d.creator || 'Classical Author';
        const langRaw = Array.isArray(d.language) ? d.language.join(', ') : d.language || 'Arabic / Multilingual';
        const descRaw = Array.isArray(d.description) ? d.description[0] : d.description || '';
        const formats = Array.isArray(d.format) ? d.format.filter((f) => /pdf|epub|text|daisy/i.test(f)).slice(0, 4) : ['PDF', 'Online Reader'];
        const volMatch = d.title.match(/\b(?:vol\.?|volume|part|ج|مجلد)\s*(\d+)/i);
        results.push({
          id: `ia-${d.identifier}`,
          title: d.title,
          author: creator,
          category: options.category,
          language: langRaw,
          year: d.year ? String(d.year) : undefined,
          publisher: Array.isArray(d.publisher) ? d.publisher[0] : d.publisher,
          volume: d.volume || (volMatch ? `Vol. ${volMatch[1]}` : undefined),
          coverUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
          description: descRaw.replace(/<[^>]+>/g, '').slice(0, 260) || 'Archived classical Islamic & Arabic volume.',
          sourceName: 'Internet Archive',
          readUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
          downloadPdfUrl: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(d.identifier)}.pdf`,
          formats: formats.length > 0 ? formats : ['PDF', 'Online'],
          accessLabel: 'Public Archive Access',
        });
      }
    }
  } catch {
    // fallback to Open Library
  }

  // Also enrich with Open Library Arabic/Islamic texts
  try {
    const olQ = cleanQ || (options.category === 'all' ? 'quran tafsir hadith arabic' : options.category.replace('_', ' '));
    const olRes = await fetch(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(olQ)}&limit=12&fields=key,title,author_name,first_publish_year,language,cover_i,publisher,number_of_pages_median,ia`,
      { signal: options.signal }
    );
    if (olRes.ok) {
      const olJson = (await olRes.json()) as {
        docs?: Array<{
          key: string;
          title: string;
          author_name?: string[];
          first_publish_year?: number;
          language?: string[];
          cover_i?: number;
          publisher?: string[];
          number_of_pages_median?: number;
          ia?: string[];
        }>;
      };
      for (const d of olJson.docs || []) {
        const iaId = d.ia?.[0];
        if (iaId && results.some((r) => r.id === `ia-${iaId}`)) continue;
        results.push({
          id: `ol-${d.key}`,
          title: d.title,
          author: d.author_name?.join(', ') || 'Classical / Scholar Author',
          category: options.category,
          language: d.language?.slice(0, 3).join(', ') || 'Arabic / English',
          year: d.first_publish_year ? String(d.first_publish_year) : undefined,
          publisher: d.publisher?.[0],
          pageCount: d.number_of_pages_median,
          coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : undefined,
          description: iaId
            ? 'Catalogued in Open Library with open readable archive scan.'
            : 'Open Library catalog record with reference metadata.',
          sourceName: 'Open Library',
          readUrl: iaId ? `https://archive.org/details/${encodeURIComponent(iaId)}` : `https://openlibrary.org${d.key}`,
          downloadPdfUrl: iaId ? `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.pdf` : undefined,
          formats: iaId ? ['PDF', 'Online Reader'] : ['Catalog Record'],
          accessLabel: iaId ? 'Open Access Archive' : 'Reference Metadata',
        });
      }
    }
  } catch {
    // ignore Open Library errors cleanly
  }

  if (results.length > 0) {
    memArabicBooksCache.set(cacheKey, results);
  }
  return results;
}
