import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getRecentWeeklySeries,
  getWeekStartIso,
  getWeeklyStatsSummary,
  loadReadingStats,
  recordReadingActivity,
  recordTranslatedPage,
  resetReadingStats,
  shiftWeekIso,
  type StorageLike,
} from '../src/services/readingStats';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('getWeekStartIso resolves local Monday across mid-week, Sunday, and year boundaries', () => {
  // Wednesday Dec 17, 2025 -> Monday Dec 15, 2025
  assert.equal(getWeekStartIso(new Date(2025, 11, 17, 15, 30)), '2025-12-15');
  // Sunday Dec 21, 2025 -> still Monday Dec 15, 2025
  assert.equal(getWeekStartIso(new Date(2025, 11, 21, 23, 59)), '2025-12-15');
  // Monday Dec 22, 2025 -> Monday Dec 22, 2025
  assert.equal(getWeekStartIso(new Date(2025, 11, 22, 0, 5)), '2025-12-22');
  // Shift across year boundary
  assert.equal(shiftWeekIso('2025-12-29', 1), '2026-01-05');
  assert.equal(shiftWeekIso('2026-01-05', -1), '2025-12-29');
});

test('recordReadingActivity tracks total hours read and time-weighted average listening speed', () => {
  const storage = createMemoryStorage();
  const refDate = new Date(2026, 11, 16, 10, 0); // Wed Dec 16, 2026 -> week 2026-12-14

  // 180 seconds silent reading (0.05 hrs), should NOT dilute listening speed
  recordReadingActivity(180, { isListening: false, playbackRate: 1.0 }, refDate, storage);
  // 120 seconds listening at 1.0x
  recordReadingActivity(120, { isListening: true, playbackRate: 1.0 }, refDate, storage);
  // 120 seconds listening at 1.5x -> weighted average = (120*1.0 + 120*1.5) / 240 = 1.25x
  recordReadingActivity(120, { isListening: true, playbackRate: 1.5 }, refDate, storage);

  const summary = getWeeklyStatsSummary('2026-12-14', refDate, storage);
  assert.equal(summary.readingSeconds, 420);
  assert.ok(Math.abs(summary.hoursRead - 420 / 3600) < 1e-6);
  assert.equal(summary.listeningSeconds, 240);
  assert.equal(summary.averageListeningSpeed, 1.25);
  assert.equal(summary.hasWeekData, true);
  assert.equal(summary.hasAnyData, true);
});

test('recordTranslatedPage deduplicates repeated translations of the same page/chapter unit', () => {
  const storage = createMemoryStorage();
  const refDate = new Date(2026, 11, 16, 10, 0);

  const first = recordTranslatedPage('book-1::page-1::hi', 1, refDate, storage);
  assert.equal(first.recorded, true);

  // Re-visiting cached translation for the same page must not double count
  const duplicate = recordTranslatedPage('book-1::page-1::hi', 1, refDate, storage);
  assert.equal(duplicate.recorded, false);

  const secondPage = recordTranslatedPage('book-1::page-2::hi', 1, refDate, storage);
  assert.equal(secondPage.recorded, true);

  const multiPageChapter = recordTranslatedPage('book-2::ch-0::ur', 4, refDate, storage);
  assert.equal(multiPageChapter.recorded, true);

  const summary = getWeeklyStatsSummary('2026-12-14', refDate, storage);
  assert.equal(summary.pagesTranslated, 6);
});

test('getWeeklyStatsSummary computes week-over-week deltas and getRecentWeeklySeries orders chronologically', () => {
  const storage = createMemoryStorage();
  const prevWeekDate = new Date(2026, 11, 9, 12, 0); // Week 2026-12-07
  const curWeekDate = new Date(2026, 11, 16, 12, 0); // Week 2026-12-14

  // Prior week: 300s @ 1.0x, 5 pages
  recordReadingActivity(300, { isListening: true, playbackRate: 1.0 }, prevWeekDate, storage);
  recordTranslatedPage('b1::ch-0::hi', 5, prevWeekDate, storage);

  // Current week: 300s @ 1.4x + 300s @ 1.4x = 600s, 9 pages
  recordReadingActivity(300, { isListening: true, playbackRate: 1.4 }, curWeekDate, storage);
  recordReadingActivity(300, { isListening: true, playbackRate: 1.4 }, curWeekDate, storage);
  recordTranslatedPage('b1::ch-1::hi', 9, curWeekDate, storage);

  const summary = getWeeklyStatsSummary('2026-12-14', curWeekDate, storage);
  assert.equal(summary.deltas.pagesDelta, 4);
  assert.equal(summary.deltas.speedDelta, 0.4);
  assert.ok(summary.deltas.hoursDelta !== null && Math.abs(summary.deltas.hoursDelta - 300 / 3600) < 1e-6);
  assert.equal(summary.totalWeeksRecorded, 2);

  const series = getRecentWeeklySeries(4, '2026-12-14', curWeekDate, storage);
  assert.equal(series.length, 4);
  assert.deepEqual(
    series.map((s) => s.weekStart),
    ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']
  );
  assert.equal(series[2].pagesTranslated, 5);
  assert.equal(series[3].pagesTranslated, 9);
  assert.equal(series[3].averageListeningSpeed, 1.4);
  assert.equal(series[3].isCurrentWeek, true);
});

test('resetReadingStats clears stored buckets cleanly', () => {
  const storage = createMemoryStorage();
  const refDate = new Date(2026, 11, 16, 12, 0);

  recordReadingActivity(120, { isListening: true, playbackRate: 1.2 }, refDate, storage);
  recordTranslatedPage('b1::page-1::hi', 1, refDate, storage);
  assert.equal(loadReadingStats(storage).weeks['2026-12-14']?.pagesTranslated, 1);

  resetReadingStats(storage);
  const afterReset = getWeeklyStatsSummary('2026-12-14', refDate, storage);
  assert.equal(afterReset.hasAnyData, false);
  assert.equal(afterReset.hoursRead, 0);
  assert.equal(afterReset.pagesTranslated, 0);
  assert.equal(afterReset.averageListeningSpeed, null);
});
