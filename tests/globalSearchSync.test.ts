import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePreferredBookLanguageCode } from '../src/data/languages';
import { wikisourceAdapter } from '../src/services/libraryAdapters/academicAndCuratedAdapters';
import { wikimediaCommonsAdapter } from '../src/services/libraryAdapters/wikimediaCommonsAdapter';
import { internetArchiveAdapter } from '../src/services/libraryAdapters/internetArchiveAdapter';
import { aggregateBookTitleSuggestions } from '../src/services/libraryAdapters/aggregator';
import { hasWorkingBookLink } from '../src/services/libraryAdapters/httpClient';
import { openLibraryAdapter, expandOpenLibraryDocVolumes } from '../src/services/libraryAdapters/openLibraryAdapter';
import {
  expandStudentSearchQuery,
  extractNormalizedVolumeKey,
  extractParentBookTitle,
  formatVolumeBadgeLabel,
} from '../src/services/searchRelevance';
import {
  aggregateBooksByParentTitle,
  deduplicateAndRank,
  searchBooksByCoverImage,
  searchWorldBooks,
} from '../src/services/worldBooks';

test('wikimediaCommonsAdapter searches and suggests original scanned PDF books with cover and pageCount', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    assert.ok(url.includes('commons.wikimedia.org/w/api.php'));
    assert.ok(url.includes('filetype%3Apdf'));

    return new Response(
      JSON.stringify({
        query: {
          pages: {
            '90210': {
              pageid: 90210,
              title: 'File:Godan_-_Munshi_Premchand_1936.pdf',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/1/12/Godan_-_Munshi_Premchand_1936.pdf',
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Godan_-_Munshi_Premchand_1936.pdf',
                  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Godan.jpg',
                  mime: 'application/pdf',
                  pagecount: 348,
                  extmetadata: {
                    Artist: { value: '<b>Munshi Premchand</b>' },
                    DateTimeOriginal: { value: '1936' },
                    ImageDescription: { value: 'Original scanned edition in Hindi.' },
                  },
                },
              ],
            },
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ctx = {
      query: 'Godan',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'hi',
      page: 1,
    };
    const books = await wikimediaCommonsAdapter.search(ctx);
    assert.equal(books.length, 1);
    assert.equal(books[0].title, 'Godan - Munshi Premchand 1936');
    assert.equal(books[0].author, 'Munshi Premchand');
    assert.equal(books[0].pageCount, 348);
    assert.equal(books[0].publishedYear, 1936);
    assert.equal(
      books[0].formats.pdf,
      'https://upload.wikimedia.org/wikipedia/commons/1/12/Godan_-_Munshi_Premchand_1936.pdf'
    );
    assert.equal(hasWorkingBookLink(books[0]), true);

    const suggestions = (await wikimediaCommonsAdapter.suggest?.(ctx)) || [];
    assert.equal(suggestions.length, 1);
    assert.ok(suggestions[0].book);
    assert.equal(suggestions[0].formats?.pdf, books[0].formats.pdf);
    assert.equal(suggestions[0].source, 'Wikimedia Commons');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('internetArchiveAdapter includes scanned DjVu/JP2/Scandata items in search and attaches full book in suggest', async () => {
  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);

    return new Response(
      JSON.stringify({
        response: {
          docs: [
            {
              identifier: 'godan_premchand_scan_1936',
              title: 'Godan Original Scan',
              creator: 'Premchand',
              year: '1936',
              downloads: 1240,
              language: 'hin',
              format: ['DjVu', 'Scandata', 'Single Page Processed JP2 ZIP'],
              imagecount: 352,
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ctx = {
      query: 'Godan',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'all',
      page: 1,
    };
    const searchRes = await internetArchiveAdapter.search(ctx);
    assert.equal(searchRes.length, 1);
    assert.equal(searchRes[0].iaIdentifier, 'godan_premchand_scan_1936');
    assert.ok(searchRes[0].formats.pdf?.includes('godan_premchand_scan_1936'));
    assert.ok(
      capturedUrls.some((u) => u.includes('DjVu') && u.includes('Scandata')),
      'Search query should include scanned DjVu and Scandata formats'
    );

    const suggestRes = (await internetArchiveAdapter.suggest?.(ctx)) || [];
    assert.equal(suggestRes.length, 1);
    assert.equal(suggestRes[0].iaIdentifier, 'godan_premchand_scan_1936');
    assert.ok(suggestRes[0].book);
    assert.ok(suggestRes[0].formats?.pdf);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('aggregateBookTitleSuggestions forwards resolvable book objects so All Categories can always mirror Matching Book Titles', async () => {
  const suggestions = await aggregateBookTitleSuggestions(
    'Ramcharitmanas',
    'All Books',
    undefined,
    [
      {
        id: 'internetArchive',
        sourceName: 'Internet Archive',
        supportsEmptyBrowse: true,
        search: async () => [],
        suggest: async () => [
          {
            id: 'ia-rcm',
            title: 'Sri Ramcharitmanas Original Scan',
            author: 'Tulsidas',
            subjects: ['Religion', 'Original Scan'],
            source: 'Internet Archive',
            iaIdentifier: 'ramcharitmanas_gita_press',
            formats: {
              pdf: 'https://archive.org/download/ramcharitmanas_gita_press/ramcharitmanas_gita_press.pdf',
            },
            book: {
              id: 'ia-rcm',
              title: 'Sri Ramcharitmanas Original Scan',
              author: 'Tulsidas',
              subjects: ['Religion', 'Original Scan'],
              sources: ['Internet Archive'],
              formats: {
                pdf: 'https://archive.org/download/ramcharitmanas_gita_press/ramcharitmanas_gita_press.pdf',
              },
              iaIdentifier: 'ramcharitmanas_gita_press',
              language: 'hi',
              downloadCount: 5400,
            },
            popularity: 5400,
          },
        ],
      },
    ],
    'all'
  );

  assert.equal(suggestions.length, 1);
  assert.ok(suggestions[0].book);
  assert.equal(hasWorkingBookLink(suggestions[0].book!), true);
  assert.equal(suggestions[0].formats?.pdf, suggestions[0].book?.formats.pdf);
});

test('searchWorldBooks preserves All Books mode without auto-genre filtering when disableAutoGenre is enabled', async () => {
  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(
      JSON.stringify({
        resolvedCategory: 'All Books',
        sourceStatus: { wikimediaCommons: 'ok', globalWeb: 'ok' },
        sourceCounts: { wikimediaCommons: 1, globalWeb: 1 },
        results: [
          {
            id: 'wm-py',
            title: 'Python Scientific Computing Notes',
            author: 'Community Author',
            subjects: ['Original Scan'],
            sources: ['Wikimedia Commons'],
            formats: { pdf: 'https://upload.wikimedia.org/wikipedia/commons/python_notes.pdf' },
            language: 'en',
            downloadCount: 400,
          },
          {
            id: 'gw-py',
            title: 'Python Classic Scan',
            author: 'Global Web Archive',
            subjects: ['Original Scan'],
            sources: ['Global Web Scan'],
            formats: { pdf: 'https://archive.org/download/python_classic/python_classic.pdf' },
            language: 'en',
            downloadCount: 300,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const res = await searchWorldBooks('Python', 'All Books', undefined, 1, 'all', {
      disableAutoGenre: true,
      strictGenre: false,
    });
    assert.ok(capturedUrls.some((u) => u.includes('category=All+Books') && u.includes('autoGenre=0')));
    assert.equal(res.results.length, 2);
    assert.equal(res.sourceCounts.wikimediaCommons, 1);
    assert.equal(res.sourceCounts.globalWeb, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('WorldBooksView preserves All Categories during search and wires suggestion sync + global web scan + cover search + volume badges', () => {
  const src = readFileSync(join(process.cwd(), 'src/components/WorldBooksView.tsx'), 'utf-8');
  assert.ok(src.includes('const isAllBooksMode = category === \'All Books\';'));
  assert.ok(src.includes('disableAutoGenre: isAllBooksMode'));
  assert.ok(src.includes('resolveSuggestionBook('));
  assert.ok(src.includes('fetchGlobalWebBookScans('));
  assert.ok(src.includes('Search Worldwide Web & Libraries'));
  assert.ok(src.includes('Search by Book Cover'));
  assert.ok(src.includes('handleCoverImageFile'));
  assert.ok(src.includes('CornerDownLeft'));
  assert.ok(src.includes('aria-label="Enter search"'));
  assert.ok(src.includes('formatVolumeBadgeLabel'));
});

test('extractNormalizedVolumeKey and formatVolumeBadgeLabel normalize English, Roman, Hindi, and Urdu volumes cleanly', () => {
  assert.equal(extractNormalizedVolumeKey('History of India (Vol. I)'), 'vol-1');
  assert.equal(extractNormalizedVolumeKey('History of India Vol. 1'), 'vol-1');
  assert.equal(extractNormalizedVolumeKey('History of India: Part II'), 'part-2');
  assert.equal(extractNormalizedVolumeKey('Srimad Bhagavatam भाग २'), 'bhag-2');
  assert.equal(extractNormalizedVolumeKey('Tarikh-e-Islam جلد 3'), 'jild-3');
  assert.equal(extractNormalizedVolumeKey('Mahabharata', undefined, 'mahabharata_pt4'), 'part-4');

  assert.equal(formatVolumeBadgeLabel('2'), 'Vol. 2');
  assert.equal(formatVolumeBadgeLabel('ii'), 'Vol. II');
  assert.equal(formatVolumeBadgeLabel(undefined, 'Mahabharata Part 3'), 'Part 3');
});

test('deduplicateAndRank keeps every distinct volume and part of a book as its own search card', () => {
  const makeVol = (id: string, title: string, volInfo?: string, iaId?: string) => ({
    id,
    title,
    author: 'K.M. Ganguli',
    subjects: ['History', 'Classics'],
    sources: ['Internet Archive' as const],
    formats: {
      pdf: `https://archive.org/download/${iaId || id}/${iaId || id}.pdf`,
    },
    iaIdentifier: iaId || id,
    volumeInfo: volInfo,
    isPartialVolume: true,
    language: 'en',
    downloadCount: 2500,
  });

  const ranked = deduplicateAndRank(
    [
      makeVol('mhb-v2', 'The Mahabharata (Vol. 2)', 'Vol. 2', 'mahabharata_v2'),
      makeVol('mhb-v1-a', 'The Mahabharata: Vol. I', 'Vol. I', 'mahabharata_v1_scanA'),
      makeVol('mhb-v1-b', 'The Mahabharata Vol. 1', '1', 'mahabharata_v1_scanB'),
      makeVol('mhb-v3', 'The Mahabharata Part 3', 'Part 3', 'mahabharata_pt3'),
      makeVol('mhb-v4', 'The Mahabharata भाग ४', undefined, 'mahabharata_bhag4'),
    ],
    'Mahabharata',
    'All Books'
  );

  assert.equal(ranked.length, 4);
  const vols = ranked.map((r) => extractNormalizedVolumeKey(r.title, r.volumeInfo, r.iaIdentifier));
  assert.ok(vols.includes('vol-1'));
  assert.ok(vols.includes('vol-2'));
  assert.ok(vols.includes('part-3'));
  assert.ok(vols.includes('bhag-4'));
});

test('expandOpenLibraryDocVolumes emits separate full-PDF cards for every scanned volume in doc.ia', () => {
  const expanded = expandOpenLibraryDocVolumes({
    key: '/works/OL99999W',
    title: 'Decline and Fall of the Roman Empire',
    author_name: ['Edward Gibbon'],
    ebook_access: 'public',
    has_fulltext: true,
    edition_count: 10,
    language: ['eng'],
    ia: [
      'declinefall_vol1_gibb',
      'declinefall_vol2_gibb',
      'declinefall_vol3_gibb',
      'declinefall_vol4_gibb',
    ],
  });

  assert.equal(expanded.length, 4);
  assert.equal(expanded[0].iaIdentifier, 'declinefall_vol1_gibb');
  assert.equal(expanded[1].iaIdentifier, 'declinefall_vol2_gibb');
  assert.equal(expanded[2].iaIdentifier, 'declinefall_vol3_gibb');
  assert.equal(expanded[3].iaIdentifier, 'declinefall_vol4_gibb');
  assert.ok(expanded.every((item) => Boolean(item.formats.pdf)));
  assert.ok(openLibraryAdapter.id === 'openLibrary');
});

test('searchBooksByCoverImage sends cover image payload and returns matching full book PDFs or clear API error', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    assert.equal(url, '/api/search-by-cover');
    assert.equal(init?.method, 'POST');
    const parsedBody = JSON.parse(String(init?.body || '{}'));
    assert.equal(parsedBody.mimeType, 'image/jpeg');
    assert.equal(parsedBody.imageBase64, 'ZmFrZWNvdmVy');

    return new Response(
      JSON.stringify({
        extracted: {
          title: 'Godan',
          author: 'Munshi Premchand',
          language: 'hi',
          searchQueries: ['Godan Munshi Premchand', 'Godan'],
          confidence: 'high',
        },
        searchQuery: 'Godan',
        sourceCounts: { internetArchive: 1 },
        results: [
          {
            id: 'ia-godan-cover-match',
            title: 'Godan Full Original Book',
            author: 'Munshi Premchand',
            subjects: ['Fiction', 'Hindi Literature'],
            sources: ['Internet Archive'],
            formats: { pdf: 'https://archive.org/download/godan_full/godan_full.pdf' },
            iaIdentifier: 'godan_full',
            language: 'hi',
            downloadCount: 3200,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const res = await searchBooksByCoverImage('ZmFrZWNvdmVy', 'image/jpeg', 'all');
    assert.equal(res.extracted.title, 'Godan');
    assert.equal(res.extracted.author, 'Munshi Premchand');
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].formats.pdf, 'https://archive.org/download/godan_full/godan_full.pdf');

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ error: 'Cover image AI quota is temporarily reached.' }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(
      () => searchBooksByCoverImage('ZmFrZWNvdmVy', 'image/jpeg', 'all'),
      /Cover image AI quota/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('multilingual language resolution preserves non-English editions and detects native scripts accurately', async () => {
  assert.equal(resolvePreferredBookLanguageCode(['eng', 'ara'], 'ar', 'Al-Muqaddimah'), 'ar');
  assert.equal(resolvePreferredBookLanguageCode(undefined, 'all', 'ألف ليلة وليلة'), 'ar');
  assert.equal(resolvePreferredBookLanguageCode(['eng'], 'all', 'Кобзар Український'), 'uk');
  assert.equal(resolvePreferredBookLanguageCode(['fra'], 'all', 'Les Misérables'), 'fr');

  assert.equal(expandStudentSearchQuery('Persian literature', 'All Books').inferredLang, 'fa');
  assert.equal(expandStudentSearchQuery('Russian physics textbook', 'All Books').inferredLang, 'ru');

  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    if (url.includes('commons.wikimedia.org/w/api.php')) {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              '77': {
                pageid: 77,
                title: 'File:गोदान.pdf',
                imageinfo: [
                  {
                    url: 'https://upload.wikimedia.org/wikipedia/commons/7/77/Godan_Hindi.pdf',
                    mime: 'application/pdf',
                    pagecount: 320,
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('.wikisource.org/')) {
      return new Response(
        JSON.stringify({
          query: {
            search: [{ pageid: 501, title: 'ألف ليلة وليلة', wordcount: 4200, snippet: 'كتاب تراثي' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const commonsBooks = await wikimediaCommonsAdapter.search({
      query: 'गोदान',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'hi',
      page: 1,
    });
    assert.equal(commonsBooks.length, 1);
    assert.equal(commonsBooks[0].language, 'hi');
    assert.ok(
      capturedUrls.some((u) => u.includes('commons.wikimedia.org') && !u.includes('Hindi')),
      'Title search on Commons should not append English language name onto native script queries'
    );

    const wikiArabic = await wikisourceAdapter.search({
      query: 'ألف ليلة وليلة',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'all',
      page: 1,
    });
    assert.ok(capturedUrls.some((u) => u.includes('ar.wikisource.org')));
    assert.ok(wikiArabic.some((b) => b.language === 'ar'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rankSuggestionCandidates prioritizes resolvable full-book editions over metadata-only stubs so Matching Book Titles matches All Categories', async () => {
  const { rankSuggestionCandidates } = await import('../src/services/libraryAdapters/aggregator');
  const ranked = rankSuggestionCandidates(
    [
      {
        id: 'ol-stub',
        title: 'Wings of Fire',
        author: 'A. P. J. Abdul Kalam',
        subjects: ['Biography'],
        source: 'Open Library',
        popularity: 50_000,
      },
      {
        id: 'ia-full',
        title: 'Wings of Fire',
        author: 'A. P. J. Abdul Kalam',
        subjects: ['Biography', 'Autobiography'],
        source: 'Internet Archive',
        iaIdentifier: 'wings_of_fire_full',
        formats: { pdf: 'https://archive.org/download/wings_of_fire_full/wings_of_fire_full.pdf' },
        book: {
          id: 'ia-full',
          title: 'Wings of Fire',
          author: 'A. P. J. Abdul Kalam',
          subjects: ['Biography'],
          sources: ['Internet Archive'],
          formats: { pdf: 'https://archive.org/download/wings_of_fire_full/wings_of_fire_full.pdf' },
          iaIdentifier: 'wings_of_fire_full',
          language: 'en',
          downloadCount: 2500,
        },
        popularity: 2500,
      },
    ],
    'Wings of Fire',
    'All Books'
  );

  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].id, 'ia-full');
  assert.ok(ranked[0].book);
});

test('WorldBooksView locks synced suggestions across partial/final updates without 3-item cap and server runs parallel global enrichment', () => {
  const viewSrc = readFileSync(join(process.cwd(), 'src/components/WorldBooksView.tsx'), 'utf-8');
  assert.ok(viewSrc.includes('lockedBooksByBucketRef'));
  assert.ok(viewSrc.includes('mergeWithLockedBooks'));
  assert.ok(viewSrc.includes('globalWebNotice'));
  assert.ok(!viewSrc.includes('needResolve = suggestions\n      .filter((s) => !s.book && !isPresentInResults(s) && !syncedSuggestionIdsRef.current.has(s.id))\n      .slice(0, 3)'));

  const serverSrc = readFileSync(join(process.cwd(), 'server.ts'), 'utf-8');
  assert.ok(serverSrc.includes('startEagerEnrichment'));
  assert.ok(serverSrc.includes('rankServerBookResults'));
  assert.ok(serverSrc.includes('verifiedRelevantWebHits'));
});

test('aggregateBooksByParentTitle clusters all volumes & parts under one parent title and keeps installments contiguous', () => {
  assert.equal(extractParentBookTitle('The Mahabharata (Vol. 2)'), 'The Mahabharata');
  assert.equal(extractParentBookTitle('The Mahabharata: Vol. I'), 'The Mahabharata');
  assert.equal(extractParentBookTitle('The Mahabharata भाग ४'), 'The Mahabharata');

  const makeEntry = (
    id: string,
    title: string,
    author: string,
    downloads: number,
    volInfo?: string,
    iaId?: string
  ) => ({
    id,
    title,
    author,
    subjects: ['History', 'Classics'],
    sources: ['Internet Archive' as const],
    formats: {
      pdf: `https://archive.org/download/${iaId || id}/${iaId || id}.pdf`,
    },
    iaIdentifier: iaId || id,
    volumeInfo: volInfo,
    language: 'en',
    downloadCount: downloads,
  });

  // Deliberately interleave an unrelated high-download book between volumes
  const ranked = deduplicateAndRank(
    [
      makeEntry('mhb-v3', 'The Mahabharata Part 3', 'K.M. Ganguli', 1500, 'Part 3', 'mhb_pt3'),
      makeEntry('other-1', 'Mahabharata War Commentary', 'A. Scholar', 9000, undefined, 'other_war'),
      makeEntry('mhb-v1', 'The Mahabharata: Vol. I', 'K.M. Ganguli', 22000, 'Vol. I', 'mhb_v1'),
      makeEntry('mhb-v2', 'The Mahabharata (Vol. 2)', 'K.M. Ganguli', 4000, 'Vol. 2', 'mhb_v2'),
    ],
    'Mahabharata',
    'All Books'
  );

  // All 3 Mahabharata installments must stay contiguous in ascending volume order
  const mhbIndices = ranked
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.parentTitle === 'The Mahabharata')
    .map(({ i }) => i);
  assert.deepEqual(mhbIndices, [0, 1, 2]);
  assert.equal(ranked[0].volumeInfo, 'Vol. I');
  assert.equal(ranked[1].volumeInfo, 'Vol. 2');
  assert.equal(ranked[2].volumeInfo, 'Part 3');

  const groups = aggregateBooksByParentTitle(ranked);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].parentTitle, 'The Mahabharata');
  assert.equal(groups[0].isMultiVolume, true);
  assert.equal(groups[0].installments.length, 3);
  assert.equal(groups[0].primaryBook.id, 'mhb-v1');
  assert.equal(groups[1].parentTitle, 'Mahabharata War Commentary');
  assert.equal(groups[1].isMultiVolume, false);

  const viewSrc = readFileSync(join(process.cwd(), 'src/components/WorldBooksView.tsx'), 'utf-8');
  assert.ok(viewSrc.includes('aggregateBooksByParentTitle(displayedResults)'));
  assert.ok(viewSrc.includes('renderAggregatedGroupCard'));
  assert.ok(viewSrc.includes('All Related Installments'));
});


