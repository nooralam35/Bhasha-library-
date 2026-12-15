import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSearchHistory,
  getSearchHistory,
  getSearchHistorySuggestions,
  removeSearchHistoryEntry,
  saveSearchHistoryQuery,
  SEARCH_HISTORY_STORAGE_KEY,
  type StorageLike,
} from '../src/services/searchHistory';
import {
  buildUnifiedGenreOptions,
  filterBooksStrictlyByGenre,
  identifyPrimaryGenre,
} from '../src/services/searchRelevance';
import { searchWorldBooks } from '../src/services/worldBooks';
import {
  WORLD_BOOK_CATEGORIES,
  WORLD_BOOK_GENRE_GROUPS,
  type WorldBookResult,
} from '../src/types';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

test('searchHistory manager saves, retrieves for autocomplete, removes single entry, and clears via localStorage only', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(getSearchHistory(storage), []);

  // Ignore blank & direct book URLs
  saveSearchHistoryQuery('   ', storage);
  saveSearchHistoryQuery('https://example.com/manual.pdf', storage);
  assert.deepEqual(getSearchHistory(storage), []);

  // Save queries in MRU order and deduplicate case-insensitively
  saveSearchHistoryQuery('Business and Finance', storage);
  saveSearchHistoryQuery('Atomic Habits', storage);
  saveSearchHistoryQuery('  business   and   finance  ', storage);

  const saved = getSearchHistory(storage);
  assert.deepEqual(saved, ['business and finance', 'Atomic Habits']);
  assert.ok(storage.store.has(SEARCH_HISTORY_STORAGE_KEY));

  // Focus with empty query returns all history suggestions
  assert.deepEqual(getSearchHistorySuggestions('', storage), [
    'business and finance',
    'Atomic Habits',
  ]);

  // Typing prefix filters suggestions with startsWith priority
  saveSearchHistoryQuery('World Business', storage);
  assert.deepEqual(getSearchHistorySuggestions('bus', storage), [
    'business and finance',
    'World Business',
  ]);

  // Remove specific entry
  const afterRemove = removeSearchHistoryEntry('Atomic Habits', storage);
  assert.deepEqual(afterRemove, ['World Business', 'business and finance']);
  assert.deepEqual(getSearchHistory(storage), ['World Business', 'business and finance']);

  // Clear all history
  const afterClear = clearSearchHistory(storage);
  assert.deepEqual(afterClear, []);
  assert.equal(storage.store.has(SEARCH_HISTORY_STORAGE_KEY), false);
});

test('identifyPrimaryGenre and filterBooksStrictlyByGenre resolve Business and Finance and filter strictly', () => {
  assert.equal(
    identifyPrimaryGenre('Business and Finance', 'All Books', WORLD_BOOK_CATEGORIES),
    'Business & Finance'
  );
  assert.equal(
    identifyPrimaryGenre('Medical Textbooks', 'All Books', WORLD_BOOK_CATEGORIES),
    'Medical Textbooks'
  );
  // Respects explicit selected category for specific book title
  assert.equal(
    identifyPrimaryGenre('Rich Dad Poor Dad', 'Business & Finance', WORLD_BOOK_CATEGORIES),
    'Business & Finance'
  );
  // Keeps All Books for unrelated general fiction title
  assert.equal(
    identifyPrimaryGenre('Pride and Prejudice', 'All Books', WORLD_BOOK_CATEGORIES),
    'All Books'
  );

  const mixedBooks: WorldBookResult[] = [
    {
      id: 'fin-1',
      title: 'Principles of Corporate Finance',
      author: 'Richard Brealey',
      subjects: ['Business', 'Finance', 'Corporate Management'],
      sources: ['Open Library'],
      formats: { pdf: 'https://example.org/corp-fin.pdf' },
      language: 'en',
      downloadCount: 500,
    },
    {
      id: 'fic-1',
      title: 'Dracula',
      author: 'Bram Stoker',
      subjects: ['Horror', 'Gothic Fiction'],
      sources: ['Gutendex'],
      formats: { epub: 'https://example.org/dracula.epub' },
      language: 'en',
      downloadCount: 15000,
    },
  ];

  const strictlyFiltered = filterBooksStrictlyByGenre(mixedBooks, 'Business & Finance');
  assert.equal(strictlyFiltered.length, 1);
  assert.equal(strictlyFiltered[0].id, 'fin-1');
});

test('buildUnifiedGenreOptions merges categories without redundancy or duplicates', () => {
  const allGroup = WORLD_BOOK_GENRE_GROUPS[0].categories;
  const merged = buildUnifiedGenreOptions({
    allCategories: WORLD_BOOK_CATEGORIES,
    groupCategories: allGroup,
    matchedCategories: ['Business & Finance', 'Tech & Programming'],
    activeCategory: 'Business & Finance',
  });

  // Zero duplicates
  assert.equal(merged.length, new Set(merged).size);
  // Preserves All Books first, followed by active & matched categories
  assert.equal(merged[0], 'All Books');
  assert.equal(merged[1], 'Business & Finance');
  assert.equal(merged[2], 'Tech & Programming');
  assert.equal(merged.length, WORLD_BOOK_CATEGORIES.length);
});

test('searchWorldBooks appends identified primary genre parameter and strictly filters API results', async () => {
  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);

    if (url.includes('category=Business+%26+Finance') || url.includes('category=Business%20%26%20Finance')) {
      return new Response(
        JSON.stringify({
          resolvedCategory: 'Business & Finance',
          sourceStatus: { openLibrary: 'ok' },
          sourceCounts: { openLibrary: 2 },
          results: [
            {
              id: 'biz-1',
              title: 'Modern Investment & Economics',
              author: 'A. Smith',
              subjects: ['Business', 'Economics', 'Finance'],
              sources: ['Open Library'],
              formats: { pdf: 'https://example.org/econ.pdf' },
              language: 'en',
              downloadCount: 900,
            },
            {
              id: 'noise-1',
              title: 'Medieval Poetry Anthology',
              author: 'Anon',
              subjects: ['Poetry', 'Medieval'],
              sources: ['Open Library'],
              formats: { pdf: 'https://example.org/poetry.pdf' },
              language: 'en',
              downloadCount: 400,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        resolvedCategory: 'All Books',
        sourceStatus: { gutendex: 'ok' },
        sourceCounts: { gutendex: 1 },
        results: [
          {
            id: 'pop-1',
            title: 'Pride and Prejudice',
            author: 'Jane Austen',
            subjects: ['Classic Fiction'],
            sources: ['Gutendex'],
            formats: { epub: 'https://example.org/pride.epub' },
            language: 'en',
            downloadCount: 90000,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const primaryRes = await searchWorldBooks('Business and Finance', 'All Books');
    assert.ok(
      capturedUrls.some(
        (u) =>
          (u.includes('category=Business+%26+Finance') ||
            u.includes('category=Business%20%26%20Finance')) &&
          u.includes('strictCategory=1')
      ),
      `Expected primary API URL to include Business & Finance & strictCategory=1, saw: ${capturedUrls.join(' | ')}`
    );
    assert.equal(primaryRes.resolvedPrimaryGenre, 'Business & Finance');
    assert.equal(primaryRes.results.length, 1);
    assert.equal(primaryRes.results[0].id, 'biz-1');

    // Secondary general discovery call bypasses auto-genre locking
    const secondaryRes = await searchWorldBooks('', 'All Books', undefined, 1, 'all', {
      disableAutoGenre: true,
      strictGenre: false,
    });
    assert.ok(
      capturedUrls.some(
        (u) => u.includes('category=All+Books') && u.includes('autoGenre=0')
      )
    );
    assert.equal(secondaryRes.results[0].id, 'pop-1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
