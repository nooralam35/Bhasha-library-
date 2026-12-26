import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALL_114_SURAHS,
  ALL_30_JUZ,
  ALL_7_MANZILS,
  computeGlobalAyahNumber,
  HADITH_COLLECTIONS,
  OFFLINE_STARTER_HADITHS,
  OFFLINE_STARTER_SURAHS,
  QARI_RECITERS,
  stripLeadingBismillahForMushaf,
  toArabicIndicDigits,
  TOTAL_MUSHAF_PAGES,
  TOTAL_QURAN_AYAHS,
} from '../src/data/quranMetadata';
import {
  deleteOfflineJuzBundle,
  deleteOfflineSurahBundle,
  getDefaultQuranStudentState,
  getOfflineJuzBundle,
  getOfflineStorageSummary,
  getOfflineSurahBundle,
  recordAyahReadProgress,
  saveOfflineJuzBundle,
  saveOfflineSurahBundle,
} from '../src/services/quranOfflineStore';
import {
  buildQariAyahAudioUrl,
  buildQariSurahAudioUrl,
  fetchJuzVerses,
  getEffectiveQariBitrate,
  groupAyahsByMushafPage,
  normalizeArabicText,
  parseQuranSearchQuery,
  searchQuranOnline,
} from '../src/services/quranPlatform';
import { updateOptimizerMetricsForTest } from '../src/services/resourceOptimizer';

test('Quran metadata covers all 114 Surahs (6236 Ayahs), 30 Paras, 7 Manzils, 6 Qaris, and 6 Hadith collections', () => {
  assert.equal(ALL_114_SURAHS.length, 114);
  assert.equal(ALL_114_SURAHS[0].number, 1);
  assert.equal(ALL_114_SURAHS[113].number, 114);
  assert.equal(TOTAL_QURAN_AYAHS, 6236);
  assert.equal(TOTAL_MUSHAF_PAGES, 604);

  assert.equal(ALL_30_JUZ.length, 30);
  assert.equal(ALL_30_JUZ[0].startSurah, 1);
  assert.equal(ALL_30_JUZ[0].startPage, 1);
  assert.equal(ALL_30_JUZ[29].endSurah, 114);
  assert.equal(ALL_30_JUZ[29].endAyah, 6);
  assert.equal(ALL_30_JUZ[29].endPage, 604);

  // Verify continuous Mushaf page coverage across all 30 Paras with zero gaps
  for (let i = 0; i < ALL_30_JUZ.length; i++) {
    const juz = ALL_30_JUZ[i];
    assert.ok(juz.startPage >= 1 && juz.endPage <= 604 && juz.startPage <= juz.endPage);
    if (i > 0) {
      assert.equal(juz.startPage, ALL_30_JUZ[i - 1].endPage + 1);
    }
  }

  assert.equal(ALL_7_MANZILS.length, 7);
  assert.equal(ALL_7_MANZILS[0].startSurah, 1);
  assert.equal(ALL_7_MANZILS[6].endSurah, 114);

  assert.equal(QARI_RECITERS.length, 6);
  assert.equal(HADITH_COLLECTIONS.length, 6);
  const hadithIds = new Set(HADITH_COLLECTIONS.map((c) => c.id));
  assert.deepEqual(
    ['bukhari', 'muslim', 'abudawud', 'tirmidhi', 'nasai', 'ibnmajah'].every((id) =>
      hadithIds.has(id as (typeof HADITH_COLLECTIONS)[number]['id'])
    ),
    true
  );

  assert.equal(computeGlobalAyahNumber(1, 1), 1);
  assert.equal(computeGlobalAyahNumber(2, 255), 262);
  assert.equal(computeGlobalAyahNumber(114, 6), 6236);
  assert.ok(OFFLINE_STARTER_SURAHS[1]?.length === 7);
  assert.ok(OFFLINE_STARTER_SURAHS[112]?.length === 4);
  assert.ok(OFFLINE_STARTER_HADITHS.bukhari.length >= 2);
});

test('Mushaf helpers format Arabic-Indic numerals, strip Bismillah cleanly, and group verses by Mushaf page', () => {
  assert.equal(toArabicIndicDigits(1), '١');
  assert.equal(toArabicIndicDigits(255), '٢٥٥');
  assert.equal(toArabicIndicDigits(604), '٦٠٤');

  // Surah 1 preserves Ayah 1 Bismillah
  const surah1Ayah1 = OFFLINE_STARTER_SURAHS[1][0].arabic;
  const res1 = stripLeadingBismillahForMushaf(surah1Ayah1, 1, 1);
  assert.equal(res1.showSeparateBismillah, false);
  assert.equal(res1.bodyText, surah1Ayah1);

  // Surah 2+ strips leading Bismillah on Ayah 1 without corrupting Surah 9 or subsequent Ayahs
  const sampleSurah2 = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ الٓمٓ';
  const res2 = stripLeadingBismillahForMushaf(sampleSurah2, 2, 1);
  assert.equal(res2.showSeparateBismillah, true);
  assert.equal(res2.bodyText, 'الٓمٓ');

  const res9 = stripLeadingBismillahForMushaf(sampleSurah2, 9, 1);
  assert.equal(res9.showSeparateBismillah, false);
  assert.equal(res9.bodyText, sampleSurah2);

  // Grouping ayahs across Mushaf pages
  const combined = [...OFFLINE_STARTER_SURAHS[1], ...OFFLINE_STARTER_SURAHS[112]];
  const pages = groupAyahsByMushafPage(combined);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].pageNumber, 1);
  assert.equal(pages[1].pageNumber, 604);
  assert.equal(pages[0].ayahs.length, 7);
  assert.equal(pages[1].ayahs.length, 4);
});

test('normalizeArabicText & parseQuranSearchQuery handle Ayat references, Juz queries, landmarks, and Arabic diacritics', () => {
  assert.equal(normalizeArabicText('بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ'), 'بسم الله الرحمن');

  const refHit = parseQuranSearchQuery('2:255');
  assert.equal(refHit.directRef?.surah, 2);
  assert.equal(refHit.directRef?.ayah, 255);

  const kursHit = parseQuranSearchQuery('Ayatul Kursi');
  assert.equal(kursHit.directRef?.surah, 2);
  assert.equal(kursHit.directRef?.ayah, 255);

  const juzHit = parseQuranSearchQuery('Para 30');
  assert.equal(juzHit.juzMatch, 30);
  assert.equal(juzHit.directRef?.surah, 78);

  const surahNameHit = parseQuranSearchQuery('Yaseen');
  assert.equal(surahNameHit.matchingSurahs[0]?.number, 36);
});

test('Qari Recitation audio URLs adapt bitrate cleanly for low-bandwidth / power-saver mode', () => {
  updateOptimizerMetricsForTest({ isOnline: true, saveData: false, effectiveType: '4g' });
  assert.equal(getEffectiveQariBitrate('ar.alafasy'), 128);
  assert.equal(
    buildQariAyahAudioUrl('ar.alafasy', 262),
    'https://cdn.islamic.network/quran/audio/128/ar.alafasy/262.mp3'
  );
  assert.equal(
    buildQariSurahAudioUrl('ar.husary', 36),
    'https://cdn.islamic.network/quran/audio-surah/128/ar.husary/36.mp3'
  );

  updateOptimizerMetricsForTest({ isOnline: true, saveData: true, effectiveType: '2g' });
  assert.equal(getEffectiveQariBitrate('ar.alafasy'), 64);
  assert.equal(
    buildQariAyahAudioUrl('ar.alafasy', 1),
    'https://cdn.islamic.network/quran/audio/64/ar.alafasy/1.mp3'
  );

  // Reset optimizer test override back to healthy online 4G
  updateOptimizerMetricsForTest({ isOnline: true, saveData: false, effectiveType: '4g' });
});

test('searchQuranOnline finds offline/cached Arabic and English verses even while offline', async () => {
  updateOptimizerMetricsForTest({ isOnline: false, saveData: false, effectiveType: 'unknown' });
  const hits = await searchQuranOnline('رَبِّ ٱلْعَٰلَمِينَ');
  assert.ok(hits.some((h) => h.surahNumber === 1 && h.ayahNumber === 2));

  const enHits = await searchQuranOnline('Eternal Refuge');
  assert.ok(enHits.some((h) => h.surahNumber === 112 && h.ayahNumber === 2));
  updateOptimizerMetricsForTest({ isOnline: true, saveData: false, effectiveType: '4g' });
});

test('Student progress goal tracking, offline Surah & 30-Para Juz storage lifecycle, and pure-offline Juz 1 fallback work cleanly', async () => {
  let st = getDefaultQuranStudentState();
  st.goal.dailyAyahTarget = 2;
  st = recordAyahReadProgress(st, 1, 1);
  assert.equal(st.goal.todayAyahsCount, 1);
  assert.equal(st.readAyahKeys.includes('1:1'), true);

  st = recordAyahReadProgress(st, 1, 2);
  assert.equal(st.goal.todayAyahsCount, 2);
  assert.equal(st.goal.streakDays, 1);

  await saveOfflineSurahBundle(1, 'Al-Faatiha', 'الفاتحة', OFFLINE_STARTER_SURAHS[1]);
  const loaded = await getOfflineSurahBundle(1);
  assert.equal(loaded?.ayahs.length, 7);

  await saveOfflineJuzBundle(30, 'Amma Yatasaaloon', 'عم يتساءلون', OFFLINE_STARTER_SURAHS[112]);
  const loadedJuz = await getOfflineJuzBundle(30);
  assert.equal(loadedJuz?.ayahs.length, 4);

  const summary = await getOfflineStorageSummary();
  assert.ok(summary.surahs.some((s) => s.surahNumber === 1));
  assert.ok(summary.juzList.some((j) => j.juzNumber === 30));
  assert.ok(summary.totalBytes > 0);

  await deleteOfflineSurahBundle(1);
  await deleteOfflineJuzBundle(30);
  assert.equal(await getOfflineSurahBundle(1), null);
  assert.equal(await getOfflineJuzBundle(30), null);

  // Verify pure-offline Para 1 & Para 30 fallback when offline without saved cache
  updateOptimizerMetricsForTest({ isOnline: false, saveData: false, effectiveType: 'unknown' });
  const offlinePara1 = await fetchJuzVerses(1);
  assert.ok(offlinePara1.length >= 7);
  const offlinePara30 = await fetchJuzVerses(30);
  assert.ok(offlinePara30.some((v) => v.surahNumber === 112));
  updateOptimizerMetricsForTest({ isOnline: true, saveData: false, effectiveType: '4g' });
});

test('Quran components enforce 30-Para Full Mushaf Book mode, separated Qari vs Reader Voice, and strict module boundaries', () => {
  const quranViewSrc = readFileSync(join(process.cwd(), 'src/components/QuranView.tsx'), 'utf8');
  const mushafViewSrc = readFileSync(join(process.cwd(), 'src/components/quran/QuranMushafBookView.tsx'), 'utf8');
  const audioBarSrc = readFileSync(join(process.cwd(), 'src/components/quran/QuranAudioBar.tsx'), 'utf8');
  const hadithViewSrc = readFileSync(join(process.cwd(), 'src/components/quran/HadithLibraryView.tsx'), 'utf8');
  const booksViewSrc = readFileSync(join(process.cwd(), 'src/components/quran/ArabicBooksView.tsx'), 'utf8');

  // Verify Complete Page-by-Page & 30-Para Mushaf Book experience
  assert.match(quranViewSrc, /useState<BrowseByMode>\('page'\)/);
  assert.match(quranViewSrc, /quranSelectedPage/);
  assert.match(quranViewSrc, /30 Paras \(Full Book\)/);
  assert.match(quranViewSrc, /Mushaf Book/);
  assert.match(mushafViewSrc, /Save All 30 Paras Offline/);
  assert.match(mushafViewSrc, /Complete 30-Para Quran Book/);
  assert.match(mushafViewSrc, /Next Para/);
  assert.match(mushafViewSrc, /Prev Page/);
  assert.match(mushafViewSrc, /Next Page/);

  // Verify separated audio systems
  assert.match(audioBarSrc, /Qari Recitation \(Tilawat\)/);
  assert.match(audioBarSrc, /Reader Voice \(Arabic TTS\)/);
  assert.match(quranViewSrc, /Recite \(Qari\)/);
  assert.match(quranViewSrc, /Voice \(AR\)/);

  // Verify Translation toggle, Voice search, Tafsir, Hadith & Arabic Books integration
  assert.match(quranViewSrc, /Translation \{prefs\.showTranslation \? 'ON' : 'OFF'\}/);
  assert.match(quranViewSrc, /SpeechRecognition/);
  assert.match(quranViewSrc, /Tafsir & Word Study/);
  assert.match(quranViewSrc, /Hadith Library/);
  assert.match(quranViewSrc, /Arabic & Islamic Books/);
  assert.match(hadithViewSrc, /HADITH_COLLECTIONS/);
  assert.match(booksViewSrc, /fetchArabicIslamicBooks/);
});
