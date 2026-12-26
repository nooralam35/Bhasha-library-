import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALL_30_JUZ,
  clampMushafPage,
  getJuzForMushafPage,
  getMushafScanImageCandidates,
  getOpenBookPagePair,
  TOTAL_MUSHAF_PAGES,
} from '../src/data/quranMetadata';
import {
  getDefaultQuranStudentState,
  getOfflineMushafPageBundle,
  saveOfflineMushafPageBundle,
} from '../src/services/quranOfflineStore';
import { fetchMushafPage, fetchMushafPageBundle } from '../src/services/quranPlatform';
import { updateOptimizerMetricsForTest } from '../src/services/resourceOptimizer';
import { sanitizeSessionPreferences } from '../src/services/sessionStateStore';

test('clampMushafPage & getJuzForMushafPage map all 1..604 pages seamlessly to Paras 1..30', () => {
  assert.equal(TOTAL_MUSHAF_PAGES, 604);
  assert.equal(clampMushafPage(-10), 1);
  assert.equal(clampMushafPage(0), 1);
  assert.equal(clampMushafPage(999), 604);
  assert.equal(clampMushafPage(255.4), 255);

  assert.equal(getJuzForMushafPage(1).number, 1);
  assert.equal(getJuzForMushafPage(21).number, 1);
  assert.equal(getJuzForMushafPage(22).number, 2);
  assert.equal(getJuzForMushafPage(582).number, 30);
  assert.equal(getJuzForMushafPage(604).number, 30);

  for (let p = 1; p <= TOTAL_MUSHAF_PAGES; p++) {
    const j = getJuzForMushafPage(p);
    assert.ok(j.number >= 1 && j.number <= 30);
    assert.ok(p >= j.startPage && p <= j.endPage);
  }
  assert.equal(ALL_30_JUZ[0].startPage, 1);
  assert.equal(ALL_30_JUZ[29].endPage, 604);

  // Verify RTL Open 2-Page Quran Book spread pairings
  assert.deepEqual(getOpenBookPagePair(1), { rightPage: 1, leftPage: 2 });
  assert.deepEqual(getOpenBookPagePair(2), { rightPage: 1, leftPage: 2 });
  assert.deepEqual(getOpenBookPagePair(255), { rightPage: 255, leftPage: 256 });
  assert.deepEqual(getOpenBookPagePair(604), { rightPage: 603, leftPage: 604 });
});

test('Sunni Quran defaults enable Original Scan full book, 15-line Indo-Pak fallback script, full-width below layout, Kanzul Iman edition, and quranSelectedPage session persistence', () => {
  const def = getDefaultQuranStudentState();
  assert.equal(def.prefs.bookViewMode, 'mushaf');
  assert.equal(def.prefs.mushafVisualStyle, 'scan_color');
  assert.equal(def.prefs.arabicScript, 'indopak');
  assert.equal(def.prefs.translationLayout, 'below');
  assert.equal(def.prefs.translationEdition, 'ur_kanzuliman');
  assert.equal(def.prefs.bookSpreadMode, 'single');

  const colorCands1 = getMushafScanImageCandidates(1, 'scan_color');
  assert.equal(colorCands1.length, 3);
  assert.match(colorCands1[0], /001\.png$/);
  assert.match(colorCands1[1], /page001\.png$/);

  const inkCands604 = getMushafScanImageCandidates(604, 'scan_ink');
  assert.equal(inkCands604.length, 2);
  assert.match(inkCands604[0], /width_1280\/page604\.png$/);

  assert.equal(sanitizeSessionPreferences({ quranSelectedPage: 0 }).quranSelectedPage, 1);
  assert.equal(sanitizeSessionPreferences({ quranSelectedPage: 312 }).quranSelectedPage, 312);
  assert.equal(sanitizeSessionPreferences({ quranSelectedPage: 999 }).quranSelectedPage, 604);
});

test('Offline Mushaf page bundle storage & offline Page 1 / 604 starter fallback work smoothly', async () => {
  await saveOfflineMushafPageBundle(
    2,
    1,
    [
      {
        number: 8,
        surahNumber: 2,
        surahName: 'سُورَةُ البَقَرَةِ',
        surahEnglishName: 'Al-Baqara',
        numberInSurah: 1,
        juz: 1,
        manzil: 1,
        page: 2,
        ruku: 2,
        hizbQuarter: 1,
        arabic: 'الٓمٓ',
        arabicIndoPak: 'الٓمّٓۚ',
        english: 'Alif-Laam-Meem.',
        urduKanzulIman: 'الم',
      },
    ],
    [
      {
        lineNumber: 3,
        spans: [
          { verseKey: '2:1', surahNumber: 2, numberInSurah: 1, text: 'الٓمّٓۚ', isEndMark: false },
          { verseKey: '2:1', surahNumber: 2, numberInSurah: 1, text: '١', isEndMark: true },
        ],
      },
    ]
  );

  const savedP2 = await getOfflineMushafPageBundle(2);
  assert.ok(savedP2);
  assert.equal(savedP2.pageNumber, 2);
  assert.equal(savedP2.lines15.length, 1);
  assert.equal(savedP2.ayahs[0]?.urduKanzulIman, 'الم');

  updateOptimizerMetricsForTest({ isOnline: false, saveData: false, effectiveType: 'unknown' });
  const offlineP1 = await fetchMushafPageBundle(1);
  assert.equal(offlineP1.pageNumber, 1);
  assert.equal(offlineP1.ayahs.length, 7);

  const offlineP604 = await fetchMushafPage(604);
  assert.ok(offlineP604.some((a) => a.surahNumber === 112));
  assert.ok(offlineP604.some((a) => a.surahNumber === 114));
  updateOptimizerMetricsForTest({ isOnline: true, saveData: false, effectiveType: '4g' });
});

test('Quran UI wires Page 1–604 full-page Sunni Mushaf, 15-line renderer, and Kanzul Iman options', () => {
  const quranViewSrc = readFileSync(join(process.cwd(), 'src/components/QuranView.tsx'), 'utf8');
  const mushafViewSrc = readFileSync(join(process.cwd(), 'src/components/quran/QuranMushafBookView.tsx'), 'utf8');

  assert.match(quranViewSrc, /Page 1–604 \(Sunni Full\)/);
  assert.match(quranViewSrc, /ur\.kanzuliman|ur_kanzuliman/);
  assert.match(quranViewSrc, /en\.ahmedraza|en_ahmedraza/);
  assert.match(quranViewSrc, /Kanzul Iman \(Ahmad Raza Khan/);
  assert.match(quranViewSrc, /Tafsir al-Jalalayn/);

  assert.match(mushafViewSrc, /Original Scan/);
  assert.match(mushafViewSrc, /Ink Scan/);
  assert.match(mushafViewSrc, /#133829/);
  assert.match(mushafViewSrc, /Indo-Pak \(15-Line Sunni\)/);
  assert.match(mushafViewSrc, /Full Page/);
  assert.match(mushafViewSrc, /Full Page \+ Below/);
  assert.match(mushafViewSrc, /Facing Book/);
  assert.match(mushafViewSrc, /2-Page Book/);
  assert.match(mushafViewSrc, /use15LineRenderer/);
  assert.match(mushafViewSrc, /Slide through all 604 Quran pages/);
});
