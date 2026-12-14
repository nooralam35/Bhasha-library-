import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLanguageSearchTerms,
  matchesBookFilterQuery,
} from '../src/services/searchRelevance';

const SAMPLE_BOOKS = [
  {
    title: 'Godaan (गोदान)',
    author: 'Munshi Premchand',
    language: 'hi',
    category: 'Indian Literature',
    subjects: ['Hindi Fiction', 'Social Realism'],
  },
  {
    title: 'Diwan-e-Ghalib',
    author: 'Mirza Asadullah Khan Ghalib',
    language: 'ur',
    category: 'Poetry',
    subjects: ['Ghazals', 'Urdu Literature'],
  },
  {
    title: 'Twenty Thousand Leagues Under the Seas',
    author: 'Jules Verne',
    language: 'fr',
    category: 'Adventure & Thrillers',
    subjects: ['Science Fiction', 'Ocean'],
  },
  {
    title: 'Les Misérables',
    author: 'Victor Hugo',
    language: 'en',
    category: 'Classic Fiction',
    subjects: ['France', 'Novel'],
  },
];

test('buildLanguageSearchTerms expands codes to English and native script language names', () => {
  const hindiTerms = buildLanguageSearchTerms('hi');
  assert.ok(hindiTerms.includes('Hindi'));
  assert.ok(hindiTerms.includes('हिन्दी'));

  const urduTerms = buildLanguageSearchTerms('urd');
  assert.ok(urduTerms.includes('Urdu'));
  assert.ok(urduTerms.includes('اردو'));

  const frenchTerms = buildLanguageSearchTerms('fre');
  assert.ok(frenchTerms.includes('French'));
  assert.ok(frenchTerms.includes('Français'));
});

test('matchesBookFilterQuery filters in real time across title, author, and language in all scope', () => {
  // Match by title
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[0], 'godaan', 'all'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[3], 'miserables', 'all'), true); // accent-insensitive

  // Match by author
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[0], 'premchand', 'all'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[1], 'ghalib', 'all'), true);

  // Match by language (English name, native script, or ISO code)
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[0], 'hindi', 'all'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[0], 'हिन्दी', 'all'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[1], 'اردو', 'all'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[2], 'french', 'all'), true);

  // Multi-token cross-field query (author + language)
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[0], 'premchand hindi', 'all'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[0], 'premchand french', 'all'), false);
});

test('matchesBookFilterQuery respects scoped title, author, and language filters', () => {
  // Title scope ignores author-only match
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[2], 'leagues', 'title'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[2], 'verne', 'title'), false);

  // Author scope ignores title-only match
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[2], 'jules verne', 'author'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[2], 'leagues', 'author'), false);

  // Language scope filters strictly by resolved language metadata
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[1], 'urdu', 'language'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[1], 'ur', 'language'), true);
  assert.equal(matchesBookFilterQuery(SAMPLE_BOOKS[1], 'diwan', 'language'), false);
});
