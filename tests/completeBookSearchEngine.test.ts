import test from 'node:test';
import assert from 'node:assert/strict';
import { internetArchiveAdapter } from '../src/services/libraryAdapters/internetArchiveAdapter';
import { openLibraryAdapter, expandOpenLibraryDocVolumes } from '../src/services/libraryAdapters/openLibraryAdapter';
import { rankSuggestionCandidates } from '../src/services/libraryAdapters/aggregator';
import {
  classifyTitleMatch,
  extractEditionLabel,
  extractNormalizedEditionKey,
  matchesBookFilterQuery,
  normalizeAuthorNameForMatch,
} from '../src/services/searchRelevance';
import { aggregateBooksByParentTitle, deduplicateAndRank } from '../src/services/worldBooks';
import type { WorldBookResult } from '../src/types';

function makeBook(overrides: Partial<WorldBookResult> & { id: string; title: string }): WorldBookResult {
  const iaId = overrides.iaIdentifier || overrides.id;
  return {
    author: 'Test Author',
    subjects: ['Literature'],
    sources: ['Internet Archive'],
    formats: {
      pdf: `https://archive.org/download/${iaId}/${iaId}.pdf`,
    },
    iaIdentifier: iaId,
    language: 'en',
    downloadCount: 500,
    ...overrides,
  };
}

test('normalizeAuthorNameForMatch unifies Last, First and drops single middle initials while separating distinct authors with the same surname', () => {
  const austenForward = normalizeAuthorNameForMatch('Jane Austen');
  const austenReversed = normalizeAuthorNameForMatch('Austen, Jane (1775-1817)');
  assert.equal(austenForward.dedupKey, 'jane austen');
  assert.equal(austenReversed.dedupKey, 'jane austen');

  const lingFull = normalizeAuthorNameForMatch('Samuel J. Ling');
  const lingSimple = normalizeAuthorNameForMatch('Samuel Ling');
  assert.equal(lingFull.dedupKey, lingSimple.dedupKey);

  const rkSharma = normalizeAuthorNameForMatch('R. K. Sharma');
  const bsSharma = normalizeAuthorNameForMatch('B. S. Sharma');
  assert.notEqual(rkSharma.dedupKey, bsSharma.dedupKey);
});

test('author searches rank primary books written by the author above third-party biographies and keep reversed names visible', () => {
  const novelByPremchand = makeBook({
    id: 'premchand-godaan',
    title: 'Godaan',
    author: 'Premchand, Munshi',
    language: 'hi',
    downloadCount: 1200,
  });
  const secondNovel = makeBook({
    id: 'premchand-nirmala',
    title: 'Nirmala',
    author: 'Munshi Premchand',
    language: 'hi',
    downloadCount: 800,
  });
  const bioAboutPremchand = makeBook({
    id: 'bio-premchand',
    title: 'Munshi Premchand Biography & Literary Analysis Study Guide',
    author: 'R. K. Verma',
    language: 'en',
    downloadCount: 15000,
  });

  const ranked = deduplicateAndRank(
    [bioAboutPremchand, secondNovel, novelByPremchand],
    'Munshi Premchand',
    'All Books'
  );

  assert.equal(ranked.length, 3);
  assert.notEqual(ranked[2].id, 'premchand-godaan');
  assert.equal(ranked[2].id, 'bio-premchand');

  const novelMatch = classifyTitleMatch('Godaan', 'Premchand, Munshi', 'Munshi Premchand');
  const bioMatch = classifyTitleMatch(
    'Munshi Premchand Biography & Literary Analysis Study Guide',
    'R. K. Verma',
    'Munshi Premchand'
  );
  assert.ok(novelMatch.score > bioMatch.score);
  assert.ok(
    matchesBookFilterQuery({ title: 'Godaan', author: 'Premchand, Munshi' }, 'Munshi Premchand', 'author')
  );
});

test('book name search preserves all volumes, parts, distinct editions, languages, and different authors sharing the same title', () => {
  assert.equal(extractEditionLabel('Organic Chemistry - 2nd Edition'), '2nd Edition');
  assert.equal(extractEditionLabel('Physics for Scientists (Revised Edition)'), 'Revised Edition');
  assert.equal(extractNormalizedEditionKey('Organic Chemistry - 2nd Edition'), 'ed-2');
  assert.equal(extractNormalizedEditionKey('Organic Chemistry (3rd Ed.)'), 'ed-3');
  assert.equal(extractNormalizedEditionKey('Calculus (34 Editions)', '34 Editions'), '');

  const catalog: WorldBookResult[] = [
    makeBook({
      id: 'calc-stewart-ed2',
      title: 'Calculus - 2nd Edition',
      author: 'James Stewart',
      edition: '2nd Edition',
      language: 'en',
      downloadCount: 2400,
    }),
    makeBook({
      id: 'calc-stewart-ed3',
      title: 'Calculus (3rd Edition)',
      author: 'James Stewart',
      edition: '3rd Edition',
      language: 'en',
      downloadCount: 3100,
    }),
    makeBook({
      id: 'calc-stewart-hi',
      title: 'Calculus - Revised Edition',
      author: 'James Stewart',
      edition: 'Revised Edition',
      language: 'hi',
      downloadCount: 900,
    }),
    makeBook({
      id: 'calc-strang-v1',
      title: 'Calculus (Vol. 1)',
      author: 'Gilbert Strang',
      volumeInfo: 'Vol. 1',
      isPartialVolume: true,
      language: 'en',
      downloadCount: 5200,
    }),
    makeBook({
      id: 'calc-strang-v2',
      title: 'Calculus (Vol. 2)',
      author: 'Gilbert Strang',
      volumeInfo: 'Vol. 2',
      isPartialVolume: true,
      language: 'en',
      downloadCount: 4100,
    }),
    makeBook({
      id: 'calc-strang-v3',
      title: 'Calculus Part 3',
      author: 'Gilbert Strang',
      volumeInfo: 'Part 3',
      isPartialVolume: true,
      language: 'en',
      downloadCount: 3800,
    }),
  ];

  const ranked = deduplicateAndRank(catalog, 'Calculus', 'All Books');
  assert.equal(ranked.length, 6);

  const groups = aggregateBooksByParentTitle(ranked);
  assert.equal(groups.length, 2);

  const strangGroup = groups.find((g) => g.author.includes('Gilbert Strang'));
  const stewartGroup = groups.find((g) => g.author.includes('James Stewart'));
  assert.ok(strangGroup);
  assert.ok(stewartGroup);
  assert.equal(strangGroup.installments.length, 3);
  assert.equal(stewartGroup.installments.length, 3);
  assert.equal(strangGroup.installments[0].volumeInfo, 'Vol. 1');
  assert.equal(strangGroup.installments[1].volumeInfo, 'Vol. 2');
  assert.equal(strangGroup.installments[2].volumeInfo, 'Part 3');
});

test('rankSuggestionCandidates retains distinct authors and numbered volumes for the same book title', () => {
  const ranked = rankSuggestionCandidates(
    [
      {
        id: 'calc-strang-1',
        title: 'Calculus (Vol. 1)',
        author: 'Gilbert Strang',
        subjects: ['Mathematics'],
        source: 'OpenStax',
        formats: { pdf: 'https://assets.openstax.org/calculus-v1.pdf' },
        popularity: 4000,
      },
      {
        id: 'calc-strang-2',
        title: 'Calculus (Vol. 2)',
        author: 'Gilbert Strang',
        subjects: ['Mathematics'],
        source: 'OpenStax',
        formats: { pdf: 'https://assets.openstax.org/calculus-v2.pdf' },
        popularity: 3800,
      },
      {
        id: 'calc-spivak',
        title: 'Calculus',
        author: 'Michael Spivak',
        subjects: ['Mathematics'],
        source: 'Internet Archive',
        formats: { pdf: 'https://archive.org/download/calc_spivak/calc_spivak.pdf' },
        popularity: 3200,
      },
    ],
    'Calculus',
    'All Books'
  );

  assert.equal(ranked.length, 3);
});

test('openLibraryAdapter issues dedicated author batch and expands up to 24 scanned volumes', async () => {
  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  const iaVolumes = Array.from({ length: 12 }, (_, idx) => `epic_series_vol${idx + 1}`);
  const expanded = expandOpenLibraryDocVolumes({
    key: '/works/OL12345W',
    title: 'History of India',
    author_name: ['R. C. Dutt'],
    ebook_access: 'public',
    has_fulltext: true,
    ia: iaVolumes,
  });
  assert.equal(expanded.length, 12);

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(JSON.stringify({ docs: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await openLibraryAdapter.search({
      query: 'Jane Austen',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
      lang: 'all',
    });

    assert.ok(
      capturedUrls.some((u) => u.includes('author=Jane+Austen') || u.includes('author=Jane%20Austen')),
      `Expected Open Library dedicated author query, got: ${capturedUrls.join(', ')}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('internetArchiveAdapter queries tokenized creator clauses so reversed author metadata still matches', async () => {
  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(JSON.stringify({ response: { docs: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await internetArchiveAdapter.search({
      query: 'Munshi Premchand',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
      lang: 'all',
    });

    const primaryUrl = decodeURIComponent(capturedUrls[0] || '');
    assert.ok(
      primaryUrl.includes('creator:(Munshi) AND creator:(Premchand)'),
      `Expected tokenized creator Lucene clause, got: ${primaryUrl}`
    );
    assert.ok(
      primaryUrl.includes('rows=64'),
      `Expected expanded rows=64 recall, got: ${primaryUrl}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
