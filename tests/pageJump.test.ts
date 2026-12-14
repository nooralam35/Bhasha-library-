import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLocalizedDigits,
  resolvePageJumpTarget,
} from '../src/services/documentMetadata';

test('normalizeLocalizedDigits converts Devanagari, Urdu, Arabic-Indic, and fullwidth numerals', () => {
  assert.equal(normalizeLocalizedDigits('१२५'), '125');
  assert.equal(normalizeLocalizedDigits('۱۸۴'), '184');
  assert.equal(normalizeLocalizedDigits('٤٥'), '45');
  assert.equal(normalizeLocalizedDigits('０９'), '09');
  assert.equal(normalizeLocalizedDigits(' 42 '), ' 42 ');
});

test('resolvePageJumpTarget parses valid ASCII and localized page numbers with clamping', () => {
  assert.deepEqual(resolvePageJumpTarget('12', 184), { targetPage: 12, chapterIndex: 11 });
  assert.deepEqual(resolvePageJumpTarget(' 184 ', 184), { targetPage: 184, chapterIndex: 183 });
  assert.deepEqual(resolvePageJumpTarget('999', 184), { targetPage: 184, chapterIndex: 183 });
  assert.deepEqual(resolvePageJumpTarget('0', 184), { targetPage: 1, chapterIndex: 0 });
  assert.deepEqual(resolvePageJumpTarget('१२५', 184), { targetPage: 125, chapterIndex: 124 });
  assert.deepEqual(resolvePageJumpTarget('۱۸۴', 184), { targetPage: 184, chapterIndex: 183 });
  assert.deepEqual(resolvePageJumpTarget('٤٥', 184), { targetPage: 45, chapterIndex: 44 });
});

test('resolvePageJumpTarget respects allowZeroClamp: false while typing and rejects non-numeric text', () => {
  assert.equal(resolvePageJumpTarget('', 184), null);
  assert.equal(resolvePageJumpTarget('   ', 184), null);
  assert.equal(resolvePageJumpTarget('abc', 184), null);
  assert.equal(resolvePageJumpTarget('12a', 184), null);
  assert.equal(resolvePageJumpTarget('0', 184, undefined, { allowZeroClamp: false }), null);
  assert.deepEqual(resolvePageJumpTarget('05', 184, undefined, { allowZeroClamp: false }), {
    targetPage: 5,
    chapterIndex: 4,
  });
});

test('resolvePageJumpTarget resolves matching chapters via startPage/endPage ranges', () => {
  const chapters = [
    { index: 0, startPage: 1, endPage: 25 },
    { index: 1, startPage: 26, endPage: 90 },
    { index: 2, startPage: 91, endPage: 184 },
  ];

  assert.deepEqual(resolvePageJumpTarget('12', 184, chapters), {
    targetPage: 12,
    chapterIndex: 0,
  });
  assert.deepEqual(resolvePageJumpTarget('64', 184, chapters), {
    targetPage: 64,
    chapterIndex: 1,
  });
  assert.deepEqual(resolvePageJumpTarget('१५०', 184, chapters), {
    targetPage: 150,
    chapterIndex: 2,
  });
});
