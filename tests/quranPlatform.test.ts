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
  TOTAL_QURAN_AYAHS,
} from '../src/data/quranMetadata';
import {
  deleteOfflineSurahBundle,
  getDefaultQuranStudentState,
  getOfflineStorageSummary,
  getOfflineSurahBundle,
  recordAyahReadProgress,
  saveOfflineSurahBundle,
} from '../src/services/quranOfflineStore';
import {
  buildQariAyahAudioUrl,
  buildQariSurahAudioUrl,
  getEffectiveQariBitrate,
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

  assert.equal(ALL_30_JUZ.length, 30);
  assert.equal(ALL_30_JUZ[0].startSurah, 1);
  assert.equal(ALL_30_JUZ[29].endSurah, 114);
  assert.equal(ALL_30_JUZ[29].endAyah, 6);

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

test('Student progress goal tracking and offline Surah storage lifecycle work cleanly', async () => {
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

  const summary = await getOfflineStorageSummary();
  assert.ok(summary.surahs.some((s) => s.surahNumber === 1));
  assert.ok(summary.totalBytes > 0);

  await deleteOfflineSurahBundle(1);
  const afterDelete = await getOfflineSurahBundle(1);
  assert.equal(afterDelete, null);
});

test('Quran components enforce separated Qari Tilawat vs Reader Voice, instant Translation toggle, and strict module boundaries', () => {
  const quranViewSrc = readFileSync(join(process.cwd(), 'src/components/QuranView.tsx'), 'utf8');
  const audioBarSrc = readFileSync(join(process.cwd(), 'src/components/quran/QuranAudioBar.tsx'), 'utf8');
  const hadithViewSrc = readFileSync(join(process.cwd(), 'src/components/quran/HadithLibraryView.tsx'), 'utf8');
  const booksViewSrc = readFileSync(join(process.cwd(), 'src/components/quran/ArabicBooksView.tsx'), 'utf8');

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
