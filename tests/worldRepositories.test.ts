import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateWorldBookSearch } from '../src/services/libraryAdapters/aggregator';
import {
  oapenAdapter,
  parseStandardEbooksOpdsFeed,
  wikisourceAdapter,
} from '../src/services/libraryAdapters/academicAndCuratedAdapters';
import {
  buildCorsProxyUrls,
  fetchJsonWithTimeout,
  fetchTextWithCorsFallback,
  hasWorkingBookLink,
  isValidBookFormatUrl,
  normalizeAndValidateWorldBook,
  toNormalizedWorldBook,
} from '../src/services/libraryAdapters/httpClient';
import { createSearchMultiLayerCache } from '../src/services/multiLayerCache';
import { SafeStorage } from '../src/services/safeStorage';
import { getSearchHistory, saveSearchHistoryQuery } from '../src/services/searchHistory';
import {
  libreTextsAdapter,
  ncertAdapter,
  openStaxAdapter,
} from '../src/services/libraryAdapters/openEducationAdapters';
import {
  coreAdapter,
  ncbiAdapter,
  storyWeaverAdapter,
} from '../src/services/libraryAdapters/scienceAndStoriesAdapters';
import { internetArchiveAdapter } from '../src/services/libraryAdapters/internetArchiveAdapter';
import type { DigitalLibraryAdapter, LibraryQueryContext } from '../src/services/libraryAdapters/types';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CATEGORY_SEARCH_CONFIG,
  classifyTitleMatch,
  cleanBookSearchInput,
  detectDirectBookUrl,
  expandStudentSearchQuery,
  filterBooksStrictlyByGenre,
  identifyPrimaryGenre,
  parseBookSearchQuery,
  resolveGenreTabCategory,
  resolveLanguageCodeFromQuery,
  resolveMatchingCategories,
  scoreWorldBookRelevance,
} from '../src/services/searchRelevance';
import {
  deduplicateAndRank,
  extractReadableTextFromStructuredPayload,
  getSyncCachedWorldBookSearch,
  prepareNormalizedBookHandoff,
  resolveVerifiedFormatsDetailed,
  retryFailedWorldBookSources,
  searchWorldBooks,
} from '../src/services/worldBooks';
import {
  WORLD_BOOK_CATEGORIES,
  WORLD_BOOK_GENRE_GROUPS,
  type WorldBookResult,
} from '../src/types';

test('hasWorkingBookLink and toNormalizedWorldBook enforce non-null downloadable links and unified schema', () => {
  assert.equal(isValidBookFormatUrl('https://assets.openstax.org/oscms-prodcms/media/documents/Physics.pdf'), true);
  assert.equal(isValidBookFormatUrl('ftp://invalid.example.com/book.pdf'), false);
  assert.equal(isValidBookFormatUrl('  '), false);

  const invalidBook: WorldBookResult = {
    id: 'broken-1',
    title: 'Broken Record',
    author: 'Unknown',
    subjects: ['Science'],
    sources: ['Open Library'],
    formats: {},
    language: 'en',
    downloadCount: 10,
  };
  assert.equal(hasWorkingBookLink(invalidBook), false);

  const validBook: WorldBookResult = {
    id: 'openstax-physics',
    title: 'University Physics Volume 1',
    author: 'Samuel J. Ling',
    subjects: ['Physics', 'University Textbooks'],
    sources: ['OpenStax'],
    formats: {
      pdf: 'https://assets.openstax.org/oscms-prodcms/media/documents/UniversityPhysicsVolume1-WEB.pdf',
    },
    language: 'en',
    downloadCount: 2500,
    publishedYear: 2021,
    pageCount: 950,
    coverUrl: 'https://assets.openstax.org/cover.jpg',
  };
  assert.equal(hasWorkingBookLink(validBook), true);

  const normalized = toNormalizedWorldBook(validBook);
  assert.deepEqual(normalized, {
    id: 'openstax-physics',
    title: 'University Physics Volume 1',
    author: 'Samuel J. Ling',
    language: 'en',
    year: 2021,
    pages: 950,
    coverUrl: 'https://assets.openstax.org/cover.jpg',
    sourceName: 'OpenStax',
    category: 'Physics',
    pdfUrl: 'https://assets.openstax.org/oscms-prodcms/media/documents/UniversityPhysicsVolume1-WEB.pdf',
    epubUrl: null,
    textUrl: null,
  });
});

test('parseStandardEbooksOpdsFeed extracts entries, EPUB links, language, and cover URL', () => {
  const sampleOpds = `<?xml version="1.0" encoding="utf-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
    <entry>
      <id>https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice</id>
      <title>Pride and Prejudice</title>
      <author><name>Jane Austen</name></author>
      <dc:language>en-GB</dc:language>
      <published>1813-01-28T00:00:00Z</published>
      <summary>A classic novel of manners.</summary>
      <link rel="http://opds-spec.org/image" href="https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/cover.jpg" type="image/jpeg"/>
      <link rel="http://opds-spec.org/acquisition/open-access" href="/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub" type="application/epub+zip"/>
    </entry>
    <entry>
      <id>https://standardebooks.org/ebooks/herman-melville/moby-dick</id>
      <title>Moby-Dick</title>
      <author><name>Herman Melville</name></author>
      <dc:language>en-US</dc:language>
      <link rel="http://opds-spec.org/acquisition/open-access" href="/ebooks/herman-melville/moby-dick/downloads/herman-melville_moby-dick.epub" type="application/epub+zip"/>
    </entry>
  </feed>`;

  const results = parseStandardEbooksOpdsFeed(sampleOpds, 'pride');
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Pride and Prejudice');
  assert.equal(results[0].author, 'Jane Austen');
  assert.equal(results[0].language, 'en');
  assert.equal(
    results[0].formats.epub,
    'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub'
  );
  assert.equal(
    results[0].coverUrl,
    'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/cover.jpg'
  );
});

test('OpenStax, LibreTexts, NCBI, CORE/DOAJ, NCERT, and StoryWeaver adapters normalize verified links and discard broken entries', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('openstax.org/apps/cms/api/v2/pages')) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 101,
              title: 'College Physics 2e',
              slug: 'college-physics-2e',
              book_subjects: [{ subject_name: 'Physics' }],
              high_resolution_pdf_url: 'https://assets.openstax.org/college-physics-2e.pdf',
              cover_url: 'https://assets.openstax.org/college-physics-2e.jpg',
              authors: [{ name: 'Paul Peter Urone' }],
              publish_date: '2022-07-13',
            },
            {
              id: 102,
              title: 'Physics Missing PDF',
              slug: 'missing-pdf',
              book_subjects: [{ subject_name: 'Physics' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('commons.libretexts.org/api/v1/commons/catalog')) {
      return new Response(
        JSON.stringify({
          books: [
            {
              bookID: 'phys-1234',
              title: 'Classical Mechanics',
              author: 'Douglas Cline',
              subject: 'Physics',
              library: 'phys',
              thumbnail: 'https://chem.libretexts.org/thumb.png',
              links: {
                online: 'https://phys.libretexts.org/Bookshelves/Classical_Mechanics',
                pdf: 'https://downloads.libretexts.org/api/v1/download/phys-1234/pdf',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi')) {
      return new Response(
        JSON.stringify({ esearchresult: { idlist: ['998877'] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi')) {
      return new Response(
        JSON.stringify({
          result: {
            '998877': {
              uid: '998877',
              title: 'Human Anatomy Atlas Study',
              pubdate: '2023 May',
              source: 'Anatomy Journal',
              authors: [{ name: 'Dr. A. Sharma' }],
              articleids: [{ idtype: 'pmcid', value: 'PMC998877' }],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('ebi.ac.uk/europepmc/webservices/rest/search')) {
      return new Response(JSON.stringify({ resultList: { result: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('api.core.ac.uk')) {
      return new Response('Rate limited', { status: 429 });
    }

    if (url.includes('doaj.org/api/search/articles')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 'doaj-1',
              bibjson: {
                title: 'Quantum Optics Monograph',
                year: '2024',
                author: [{ name: 'N. Patel' }],
                subject: [{ term: 'Physics' }],
                link: [{ type: 'fulltext', url: 'https://journal.example.org/quantum-optics.pdf' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('archive.org/advancedsearch.php')) {
      const isStory = url.includes('Pratham') || url.includes('StoryWeaver');
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              isStory
                ? {
                    identifier: 'pratham-mango-tree',
                    title: 'Under the Mango Tree (Hindi)',
                    creator: 'Pratham Books',
                    language: 'hin',
                    year: 2020,
                    downloads: 800,
                    format: ['Text PDF'],
                  }
                : {
                    identifier: 'ncert-physics-class12',
                    title: 'NCERT Physics Part 1 Class 12',
                    creator: 'NCERT',
                    language: 'eng',
                    year: 2022,
                    downloads: 1500,
                    format: ['Text PDF'],
                  },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('storyweaver.org.in/api/v1/books-search')) {
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const physicsCtx: LibraryQueryContext = {
      query: 'physics',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
      lang: 'all',
    };

    const [openStaxRes, libreRes, ncbiRes, coreRes, ncertRes, storyRes] = await Promise.all([
      openStaxAdapter.search(physicsCtx),
      libreTextsAdapter.search(physicsCtx),
      ncbiAdapter.search({ ...physicsCtx, query: 'anatomy', category: 'Medical Textbooks' }),
      coreAdapter.search(physicsCtx),
      ncertAdapter.search({ ...physicsCtx, query: 'physics', category: 'School Textbooks' }),
      storyWeaverAdapter.search({ ...physicsCtx, query: 'hindi', category: 'Kids Books' }),
    ]);

    assert.equal(openStaxRes.length, 1);
    assert.equal(openStaxRes[0].formats.pdf, 'https://assets.openstax.org/college-physics-2e.pdf');

    assert.equal(libreRes.length, 1);
    assert.equal(libreRes[0].formats.pdf, 'https://downloads.libretexts.org/api/v1/download/phys-1234/pdf');

    assert.equal(ncbiRes.length, 1);
    assert.match(ncbiRes[0].formats.txt || '', /eutils\.ncbi\.nlm\.nih\.gov\/entrez\/eutils\/efetch\.fcgi/);

    assert.equal(coreRes.length, 1);
    assert.equal(coreRes[0].formats.pdf, 'https://journal.example.org/quantum-optics.pdf');

    assert.equal(ncertRes.length, 1);
    assert.match(ncertRes[0].formats.pdf || '', /archive\.org\/download\/ncert-physics-class12\//);

    assert.equal(storyRes.length, 1);
    assert.match(storyRes[0].formats.pdf || '', /archive\.org\/download\/pratham-mango-tree\//);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('aggregateWorldBookSearch filters broken links and deduplicateAndRank merges formats across sources', async () => {
  const mixedAdapter: DigitalLibraryAdapter = {
    id: 'openStax',
    sourceName: 'OpenStax',
    supportsEmptyBrowse: true,
    async search() {
      return [
        {
          id: 'openstax-empty',
          title: 'Book Without Links',
          author: 'Author A',
          subjects: ['Physics'],
          sources: ['OpenStax'],
          formats: {},
          language: 'en',
          downloadCount: 100,
        },
        {
          id: 'openstax-valid',
          title: 'University Physics: Volume 1',
          author: 'Samuel Ling',
          subjects: ['Physics'],
          sources: ['OpenStax'],
          formats: { pdf: 'https://assets.openstax.org/up1.pdf' },
          language: 'en',
          downloadCount: 500,
        },
      ];
    },
  };

  const mirrorAdapter: DigitalLibraryAdapter = {
    id: 'libreTexts',
    sourceName: 'LibreTexts',
    supportsEmptyBrowse: true,
    async search() {
      return [
        {
          id: 'libre-valid',
          title: 'University Physics',
          author: 'Samuel J. Ling',
          subjects: ['Physics'],
          sources: ['LibreTexts'],
          formats: { epub: 'https://downloads.libretexts.org/up1.epub' },
          language: 'en',
          downloadCount: 250,
        },
      ];
    },
  };

  const aggregated = await aggregateWorldBookSearch('physics', 'All Books', undefined, [
    mixedAdapter,
    mirrorAdapter,
  ]);
  assert.equal(aggregated.results.length, 2);
  assert.equal(aggregated.sourceCounts.openStax, 1);
  assert.equal(aggregated.sourceCounts.libreTexts, 1);

  const merged = deduplicateAndRank(aggregated.results, 'physics', 'All Books');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].formats.pdf, 'https://assets.openstax.org/up1.pdf');
  assert.equal(merged[0].formats.epub, 'https://downloads.libretexts.org/up1.epub');
  assert.ok(merged[0].sources.includes('OpenStax'));
  assert.ok(merged[0].sources.includes('LibreTexts'));
});

test('extractReadableTextFromStructuredPayload decodes MediaWiki JSON and JATS/PMC XML cleanly', () => {
  const wikiJson = JSON.stringify({
    query: {
      pages: {
        '42': {
          title: 'प्रेमचंद की कहानियाँ',
          extract: 'ईदगाह एक प्रसिद्ध कहानी है।\n\nहामिद ने चिमटा खरीदा।',
        },
      },
    },
  });
  const wikiText = extractReadableTextFromStructuredPayload(wikiJson);
  assert.match(wikiText, /प्रेमचंद की कहानियाँ/);
  assert.match(wikiText, /हामिद ने चिमटा खरीदा/);

  const jatsXml = `<?xml version="1.0"?>
  <pmc-articleset>
    <article>
      <front><article-meta><title-group><article-title>Cell Biology Review</article-title></title-group></article-meta></front>
      <body>
        <sec><title>Introduction</title><p>Eukaryotic cells contain membrane-bound organelles &amp; nuclei.</p></sec>
      </body>
      <back><ref-list><ref>Ignore bibliography noise</ref></ref-list></back>
    </article>
  </pmc-articleset>`;
  const jatsText = extractReadableTextFromStructuredPayload(jatsXml);
  assert.match(jatsText, /Cell Biology Review/);
  assert.match(jatsText, /Eukaryotic cells contain membrane-bound organelles & nuclei\./);
  assert.ok(!jatsText.includes('Ignore bibliography noise'));
});

test('cleanBookSearchInput and parseBookSearchQuery handle pasted filenames, download noise, and Title by Author queries', () => {
  assert.equal(cleanBookSearchInput('  "Rich Dad Poor Dad.pdf"  \n'), 'Rich Dad Poor Dad');
  assert.equal(
    cleanBookSearchInput('Think and Grow Rich free pdf download'),
    'Think and Grow Rich'
  );

  const byAuthor = parseBookSearchQuery('Atomic Habits by James Clear\n');
  assert.equal(byAuthor.titleQuery, 'Atomic Habits');
  assert.equal(byAuthor.authorQuery, 'James Clear');

  // Preserve real titles containing "by" like "Step by Step"
  const stepByStep = parseBookSearchQuery('Step by Step');
  assert.equal(stepByStep.authorQuery, '');
});

test('classifyTitleMatch and scoreWorldBookRelevance rank exact books above unrelated papers, stopword hits, and archive censor noise', () => {
  const novel: WorldBookResult = {
    id: 'novel-1',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    subjects: ['Fiction'],
    sources: ['Gutendex'],
    formats: { epub: 'https://gutenberg.org/1342.epub' },
    language: 'en',
    downloadCount: 95000,
  };
  const arxivPaper: WorldBookResult = {
    id: 'arxiv-1',
    title: 'Pride and Prejudice: Toward an Information-Theoretic Framework for Driver Modeling',
    author: 'Tingjun Li',
    subjects: ['Computer Science'],
    sources: ['arXiv Open'],
    formats: { pdf: 'https://arxiv.org/pdf/2501.0001.pdf' },
    language: 'en',
    downloadCount: 150,
  };
  const censorCert: WorldBookResult = {
    id: 'ia-cbfc',
    title: 'PRIDE AND PREJUDICE',
    author: 'Central Board of Film Certification (CBFC), India',
    subjects: ['Certificate'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/cbfc/cbfc.pdf' },
    language: 'en',
    downloadCount: 120,
  };

  const novelScore = scoreWorldBookRelevance(novel, 'Pride and Prejudice', 'All Books');
  const paperScore = scoreWorldBookRelevance(arxivPaper, 'Pride and Prejudice', 'All Books');
  const certScore = scoreWorldBookRelevance(censorCert, 'Pride and Prejudice', 'All Books');

  assert.ok(novelScore > paperScore, 'Novel should outrank colon-subtitled unrelated paper');
  assert.ok(novelScore > certScore + 40000, 'Novel should heavily outrank CBFC censor certificate');

  // Stopword-aware matching: "Introduction to Sociology" must not match "Introduction to Algorithms"
  const wrongIntro = classifyTitleMatch('Introduction to Sociology 3e', 'OpenStax', 'Introduction to Algorithms');
  assert.equal(wrongIntro.matchType, 'none');

  // Pasted "Title by Author" ranks the matching book as exact
  const byAuthorMatch = classifyTitleMatch('Atomic Habits', 'James Clear', 'Atomic Habits by James Clear');
  assert.equal(byAuthorMatch.matchType, 'exact');
  assert.ok(byAuthorMatch.score >= 100000);
});

test('deduplicateAndRank merges generic-author archive duplicates into named-author primary book entries', () => {
  const named: WorldBookResult = {
    id: 'ia-1',
    title: 'Atomic Habits',
    author: 'James Clear',
    subjects: ['Self-Help'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/ah1/ah1.pdf' },
    language: 'en',
    downloadCount: 6690,
  };
  const genericDup: WorldBookResult = {
    id: 'ia-2',
    title: 'Atomic Habits By James Clear.pdf',
    author: 'Internet Archive',
    subjects: ['Self-Help'],
    sources: ['Internet Archive'],
    formats: { epub: 'https://archive.org/download/ah2/ah2.epub' },
    language: 'en',
    downloadCount: 1636,
  };

  const merged = deduplicateAndRank([genericDup, named], 'Atomic Habits', 'All Books');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].author, 'James Clear');
  assert.equal(merged[0].formats.pdf, 'https://archive.org/download/ah1/ah1.pdf');
  assert.equal(merged[0].formats.epub, 'https://archive.org/download/ah2/ah2.epub');
});

test('internetArchiveAdapter builds all-title-word Lucene queries sorted by downloads desc', async () => {
  const capturedUrls: string[] = [];
  const originalFetch = globalThis.fetch;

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
      query: 'Rich Dad Poor Dad.pdf',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
      lang: 'all',
    });

    const primaryUrl = decodeURIComponent(capturedUrls[0] || '');
    assert.ok(primaryUrl.includes('sort[]=downloads+desc'), `Expected downloads sort, got: ${primaryUrl}`);
    assert.ok(
      primaryUrl.includes('title:(Rich) AND title:(Dad) AND title:(Poor)'),
      `Expected all-words title Lucene clause, got: ${primaryUrl}`
    );
    assert.ok(
      primaryUrl.includes('NOT collection:(cia_reading_room)'),
      `Expected CIA Reading Room exclusion, got: ${primaryUrl}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchJsonWithTimeout caps Archive.org burst concurrency and retries transient 503 automatically', async () => {
  const originalFetch = globalThis.fetch;
  let currentInFlight = 0;
  let peakInFlight = 0;
  let callsForRetryUrl = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    currentInFlight++;
    peakInFlight = Math.max(peakInFlight, currentInFlight);
    await new Promise((r) => setTimeout(r, 25));
    try {
      if (url.includes('q=retry-test')) {
        callsForRetryUrl++;
        if (callsForRetryUrl === 1) {
          return new Response('Busy', { status: 503 });
        }
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } finally {
      currentInFlight--;
    }
  }) as typeof fetch;

  try {
    const results = await Promise.all([
      fetchJsonWithTimeout<{ ok: boolean }>('https://archive.org/advancedsearch.php?q=retry-test', 2000),
      fetchJsonWithTimeout<{ ok: boolean }>('https://archive.org/advancedsearch.php?q=b', 2000),
      fetchJsonWithTimeout<{ ok: boolean }>('https://archive.org/advancedsearch.php?q=c', 2000),
      fetchJsonWithTimeout<{ ok: boolean }>('https://archive.org/advancedsearch.php?q=d', 2000),
    ]);
    assert.equal(peakInFlight <= 2, true, `Expected <=2 concurrent archive requests, got ${peakInFlight}`);
    assert.equal(callsForRetryUrl, 2);
    assert.equal(results.every((r) => r.ok), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('unified top search detects book URLs, matches genre tags, and maps scoped language queries', () => {
  assert.equal(
    detectDirectBookUrl('https://arxiv.org/pdf/2301.00001.pdf'),
    'https://arxiv.org/pdf/2301.00001.pdf'
  );
  assert.equal(
    detectDirectBookUrl('www.gutenberg.org/ebooks/1342'),
    'https://www.gutenberg.org/ebooks/1342'
  );
  assert.equal(
    detectDirectBookUrl('archive.org/download/book/sample.epub'),
    'https://archive.org/download/book/sample.epub'
  );
  assert.equal(detectDirectBookUrl('Rich Dad Poor Dad'), null);
  assert.equal(detectDirectBookUrl('Dr. Jekyll and Mr. Hyde'), null);

  const medicalGenres = resolveMatchingCategories('medical', WORLD_BOOK_CATEGORIES);
  assert.ok(medicalGenres.includes('Medical Textbooks'));

  const pythonGenres = resolveMatchingCategories('python', WORLD_BOOK_CATEGORIES);
  assert.ok(pythonGenres.includes('Tech & Programming'));

  assert.equal(resolveLanguageCodeFromQuery('Hindi'), 'hi');
  assert.equal(resolveLanguageCodeFromQuery('Urdu'), 'ur');
  assert.equal(resolveLanguageCodeFromQuery('Atomic Habits'), null);
});

test('aggregateWorldBookSearch isolates hung repository with independent AbortController timeout without blocking fast adapters', async () => {
  let slowSignalAborted = false;

  const fastAdapter: DigitalLibraryAdapter = {
    id: 'gutendex',
    sourceName: 'Gutendex',
    supportsEmptyBrowse: true,
    async search() {
      await new Promise((r) => setTimeout(r, 10));
      return [
        {
          id: 'gut-fast-1',
          title: 'Fast Classic Book',
          author: 'Author Fast',
          subjects: ['Literature'],
          sources: ['Gutendex'],
          formats: { epub: 'https://gutendex.com/books/1.epub' },
          language: 'en',
          downloadCount: 900,
        },
      ];
    },
  };

  const stalledAdapter: DigitalLibraryAdapter = {
    id: 'openLibrary',
    sourceName: 'Open Library',
    supportsEmptyBrowse: true,
    async search(ctx) {
      return new Promise((_resolve, reject) => {
        ctx.signal?.addEventListener(
          'abort',
          () => {
            slowSignalAborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      });
    },
  };

  const t0 = Date.now();
  const payload = await aggregateWorldBookSearch(
    'classic',
    'All Books',
    undefined,
    [fastAdapter, stalledAdapter],
    1,
    'all',
    75
  );
  const elapsed = Date.now() - t0;

  assert.equal(slowSignalAborted, true, 'Stalled repository should receive its own AbortController signal abort');
  assert.ok(elapsed < 400, `Expected fast completion under 400ms, took ${elapsed}ms`);
  assert.equal(payload.sourceStatus.gutendex, 'ok');
  assert.equal(payload.sourceStatus.openLibrary, 'error');
  assert.equal(payload.results.length, 1);
  assert.equal(payload.results[0].id, 'gut-fast-1');
});

test('wikisourceAdapter queries en, hi, ur, sa MediaWiki APIs in parallel and oapenAdapter merges DOAB + OAPEN', async () => {
  const originalFetch = globalThis.fetch;
  const hitHosts = new Set<string>();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const host = new URL(url).hostname;
    hitHosts.add(host);

    if (host.endsWith('wikisource.org')) {
      const lang = host.split('.')[0];
      if (lang === 'ur') {
        return new Response('Upstream error', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          query: {
            search: [
              {
                pageid: lang === 'hi' ? 101 : lang === 'sa' ? 102 : 100,
                title: `Gita (${lang.toUpperCase()})`,
                wordcount: 2000,
                snippet: 'Classic sacred text',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (host === 'library.oapen.org') {
      return new Response(
        JSON.stringify([
          {
            uuid: 'oapen-1',
            metadata: [{ key: 'dc.title', value: 'Open Access Philosophy' }],
            bitstreams: [
              {
                bundleName: 'ORIGINAL',
                mimeType: 'application/pdf',
                retrieveLink: '/bitstream/oapen-1.pdf',
              },
            ],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (host === 'directory.doabooks.org') {
      return new Response(
        JSON.stringify([
          {
            uuid: 'doab-1',
            metadata: [{ key: 'dc.title', value: 'DOAB Handbook of World History' }],
            bitstreams: [
              {
                bundleName: 'ORIGINAL',
                mimeType: 'application/pdf',
                retrieveLink: '/bitstream/doab-1.pdf',
              },
            ],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const ctx: LibraryQueryContext = {
      query: 'gita',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
      lang: 'all',
    };

    const [wikiRes, oapenDoabRes] = await Promise.all([
      wikisourceAdapter.search(ctx),
      oapenAdapter.search(ctx),
    ]);

    assert.ok(hitHosts.has('en.wikisource.org'));
    assert.ok(hitHosts.has('hi.wikisource.org'));
    assert.ok(hitHosts.has('ur.wikisource.org'));
    assert.ok(hitHosts.has('sa.wikisource.org'));

    const wikiLangs = new Set(wikiRes.map((b) => b.language));
    assert.ok(wikiLangs.has('en'));
    assert.ok(wikiLangs.has('hi'));
    assert.ok(wikiLangs.has('sa'));

    assert.equal(oapenDoabRes.length, 2);
    assert.ok(oapenDoabRes.some((b) => b.id === 'oapen-oapen-1' && b.formats.pdf?.startsWith('https://library.oapen.org/')));
    assert.ok(oapenDoabRes.some((b) => b.id === 'doab-doab-1' && b.formats.pdf?.startsWith('https://directory.doabooks.org/')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ncbiAdapter queries NCBI Bookshelf (db=books) concurrently with PMC and enforces smart pacing', async () => {
  const originalFetch = globalThis.fetch;
  let ncbiInFlight = 0;
  let ncbiPeak = 0;
  const hitDbParams = new Set<string>();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/')) {
      ncbiInFlight++;
      ncbiPeak = Math.max(ncbiPeak, ncbiInFlight);
      await new Promise((r) => setTimeout(r, 20));
      try {
        const db = new URL(url).searchParams.get('db') || '';
        hitDbParams.add(db);
        if (url.includes('esearch.fcgi')) {
          return new Response(
            JSON.stringify({ esearchresult: { idlist: [db === 'books' ? '554433' : '887766'] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (db === 'books') {
          return new Response(
            JSON.stringify({
              result: {
                '554433': {
                  uid: '554433',
                  rid: 'NBK554433',
                  rtype: 'book',
                  booktitle: 'StatPearls Clinical Anatomy',
                  pubdate: '2024',
                  publishername: 'StatPearls Publishing',
                  authors: [{ name: 'B. Clinician' }],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            result: {
              '887766': {
                uid: '887766',
                title: 'Cardiology Open Monograph',
                pubdate: '2024',
                source: 'PMC Med',
                articleids: [{ idtype: 'pmcid', value: 'PMC887766' }],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      } finally {
        ncbiInFlight--;
      }
    }

    return new Response(JSON.stringify({ resultList: { result: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const items = await ncbiAdapter.search({
      query: 'anatomy',
      category: 'Medical Textbooks',
      categoryTerm: 'medical medicine anatomy physiology',
      categoryKeywords: ['medical', 'anatomy'],
      page: 1,
      lang: 'all',
    });

    assert.ok(hitDbParams.has('books'), 'Should query NCBI Bookshelf db=books');
    assert.ok(hitDbParams.has('pmc'), 'Should query NCBI PMC db=pmc');
    assert.ok(ncbiPeak <= 2, `Expected NCBI concurrency <= 2, got ${ncbiPeak}`);
    assert.ok(items.some((b) => b.id === 'ncbi-book-554433' && b.previewUrl === 'https://www.ncbi.nlm.nih.gov/books/NBK554433/'));
    assert.ok(items.some((b) => b.id === 'ncbi-pmc-887766'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('searchWorldBooks client fallback runs all repositories including StoryWeaver, CORE, and NCERT with real counts', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.startsWith('/api/world-search')) {
      return new Response('Offline static host', { status: 503 });
    }
    if (url.includes('storyweaver.org.in/api/v1/books-search')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 77,
              title: 'Jungle Ki Kahani Fallback Test',
              language: 'Hindi',
              slug: 'jungle-ki-kahani',
              authors: [{ name: 'Pratham Author' }],
              downloadLinks: [{ type: 'PDF', href: 'https://storyweaver.org.in/files/77.pdf' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('api.core.ac.uk/v3/search/works')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 'core-91',
              title: 'Open Neural Computing Textbook',
              downloadUrl: 'https://core.ac.uk/download/pdf/91.pdf',
              authors: [{ name: 'A. Researcher' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('archive.org/advancedsearch.php') && url.includes('ncert')) {
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              {
                identifier: 'ncert-fallback-test',
                title: 'NCERT History Reader Fallback',
                creator: 'NCERT',
                language: 'eng',
                format: ['Text PDF'],
                downloads: 500,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ results: [], docs: [], items: [], books: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await searchWorldBooks('storybook-fallback-unique', 'All Books');
    assert.ok((res.sourceCounts.storyWeaver || 0) >= 1, 'Expected storyWeaver count >= 1');
    assert.ok((res.sourceCounts.core || 0) >= 1, 'Expected core count >= 1');
    assert.ok((res.sourceCounts.ncert || 0) >= 1, 'Expected ncert count >= 1');
    assert.ok(res.results.some((r) => r.id === 'sw-77'));
    assert.ok(res.results.some((r) => r.id === 'core-core-91'));
    assert.ok(res.results.some((r) => r.id === 'ncert-ncert-fallback-test'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('normalizeAndValidateWorldBook enforces 12-field schema and rejects fake/landing/invalid URLs', () => {
  assert.equal(isValidBookFormatUrl('https://archive.org/details/sample-book', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://openlibrary.org/works/OL123W', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://arxiv.org/abs/2401.0001', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://placeholder.invalid/fake.pdf', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://storyweaver.org.in/en/stories/123-demo', 'pdf'), false);

  const rejectedLanding = normalizeAndValidateWorldBook({
    id: 'fake-landing-1',
    title: 'Viewer Landing Page Only',
    author: 'Test Author',
    subjects: ['Science'],
    sources: ['Open Library'],
    formats: {
      pdf: 'https://archive.org/details/viewer-only',
      epub: 'https://placeholder.invalid/placeholder.epub',
    },
    language: 'eng',
    downloadCount: 5,
  });
  assert.equal(rejectedLanding, null);

  const partialCleaned = normalizeAndValidateWorldBook(
    {
      id: 'open-clean-1',
      title: '  Clean Physics Monograph  ',
      author: '  Dr. A. Physicist  ',
      subjects: ['Physics', 'University'],
      sources: ['OAPEN / DOAB'],
      formats: {
        pdf: 'https://library.oapen.org/bitstream/physics.pdf',
        epub: 'https://placeholder.invalid/not-real.epub',
      },
      language: 'eng',
      publishedYear: 2022,
      pageCount: 312,
      downloadCount: 400,
    },
    'Science'
  );
  assert.ok(partialCleaned);
  assert.equal(partialCleaned.formats.epub, undefined);
  assert.deepEqual(partialCleaned.normalized, {
    id: 'open-clean-1',
    title: 'Clean Physics Monograph',
    author: 'Dr. A. Physicist',
    language: 'en',
    year: 2022,
    pages: 312,
    coverUrl: null,
    sourceName: 'OAPEN / DOAB',
    category: 'Physics',
    pdfUrl: 'https://library.oapen.org/bitstream/physics.pdf',
    epubUrl: null,
    textUrl: null,
  });
});

test('deduplicateAndRank merges reversed/multi-author editions and keeps fastest direct PDF and EPUB links', () => {
  const googleWeakEdition: WorldBookResult = {
    id: 'gb-pride',
    title: 'Pride and Prejudice - Annotated Edition',
    author: 'Austen, Jane',
    subjects: ['Classic Fiction'],
    sources: ['Google Books'],
    formats: {
      pdf: 'https://books.google.com/books/download/Pride.pdf?id=123&output=pdf',
      epub: 'http://mirror.old-books.info/files/pride',
    },
    language: 'en',
    downloadCount: 1500,
  };

  const standardEpubEdition: WorldBookResult = {
    id: 'se-pride',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    subjects: ['Classic Fiction'],
    sources: ['Standard Ebooks'],
    formats: {
      epub: 'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub',
    },
    language: 'en',
    downloadCount: 2200,
  };

  const archiveDirectPdfEdition: WorldBookResult = {
    id: 'ia-pride',
    title: 'Pride and Prejudice',
    author: 'Jane Austen & Anonymous Editor',
    subjects: ['Classic Fiction'],
    sources: ['Internet Archive'],
    formats: {
      pdf: 'https://archive.org/download/prideandprejudice00aust/prideandprejudice00aust.pdf',
      txt: 'https://archive.org/download/prideandprejudice00aust/prideandprejudice00aust_djvu.txt',
    },
    iaIdentifier: 'prideandprejudice00aust',
    pageCount: 410,
    pageCountSource: 'ia-imagecount',
    language: 'en',
    downloadCount: 9500,
  };

  const merged = deduplicateAndRank(
    [googleWeakEdition, standardEpubEdition, archiveDirectPdfEdition],
    'Pride and Prejudice',
    'Classic Fiction'
  );

  assert.equal(merged.length, 1);
  assert.equal(
    merged[0].formats.pdf,
    'https://archive.org/download/prideandprejudice00aust/prideandprejudice00aust.pdf'
  );
  assert.equal(
    merged[0].formats.epub,
    'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub'
  );
  assert.equal(
    merged[0].normalized?.pdfUrl,
    'https://archive.org/download/prideandprejudice00aust/prideandprejudice00aust.pdf'
  );
  assert.equal(
    merged[0].normalized?.epubUrl,
    'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub'
  );
  assert.equal(merged[0].normalized?.category, 'Classic Fiction');
});

test('fetchTextWithCorsFallback follows Direct -> api.allorigins.win -> corsproxy.io chain with exponential backoff retry', async () => {
  const xmlProxies = buildCorsProxyUrls('https://export.arxiv.org/api/query?search_query=physics', {
    includeLocalProxy: true,
  });
  assert.ok(xmlProxies[0].startsWith('https://api.allorigins.win/raw?url='));
  assert.ok(xmlProxies[1].startsWith('https://corsproxy.io/?url='));
  assert.ok(xmlProxies[2].startsWith('/api/proxy-book?'));

  const originalFetch = globalThis.fetch;
  const attempts: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    attempts.push(url);
    if (url.startsWith('https://export.arxiv.org/')) {
      throw new TypeError('CORS blocked');
    }
    if (url.startsWith('https://api.allorigins.win/raw?url=')) {
      return new Response('Proxy overloaded', { status: 503 });
    }
    if (url.startsWith('https://corsproxy.io/?url=')) {
      return new Response('<feed><entry><title>Quantum Fields</title></entry></feed>', {
        status: 200,
        headers: { 'Content-Type': 'application/atom+xml' },
      });
    }
    return new Response('Unexpected', { status: 500 });
  }) as typeof fetch;

  try {
    const xml = await fetchTextWithCorsFallback(
      'https://export.arxiv.org/api/query?search_query=physics',
      4000,
      undefined,
      undefined,
      { allowProxyInNonBrowser: true, includeLocalProxy: false }
    );
    assert.ok(xml.includes('<title>Quantum Fields</title>'));
    assert.equal(attempts[0], 'https://export.arxiv.org/api/query?search_query=physics');
    assert.equal(
      attempts.filter((u) => u.startsWith('https://api.allorigins.win/raw?url=')).length,
      2,
      'Expected exponential backoff retry on transient api.allorigins.win failure'
    );
    assert.ok(attempts[attempts.length - 1].startsWith('https://corsproxy.io/?url='));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('SafeStorage and multi-layer search cache degrade gracefully to in-memory Map under sandboxed storage blocks', async () => {
  const throwingStorage = {
    getItem() {
      throw new DOMException('Blocked in sandboxed iframe', 'SecurityError');
    },
    setItem() {
      throw new DOMException('Blocked in sandboxed iframe', 'SecurityError');
    },
    removeItem() {
      throw new DOMException('Blocked in sandboxed iframe', 'SecurityError');
    },
  };

  const sandboxStore = new SafeStorage('custom', throwingStorage);
  sandboxStore.setItem('test-key', 'sandbox-safe');
  assert.equal(sandboxStore.getItem('test-key'), 'sandbox-safe');
  assert.equal(sandboxStore.isUsingFallback(), true);

  const historyAfterSave = saveSearchHistoryQuery('Quantum Mechanics', sandboxStore);
  assert.deepEqual(historyAfterSave, ['Quantum Mechanics']);
  assert.deepEqual(getSearchHistory(sandboxStore), ['Quantum Mechanics']);

  const cache = createSearchMultiLayerCache<{ count: number }>(60_000, 'test_sandbox_search_cache');
  await cache.set('q::physics', { count: 42 });
  const hit = await cache.get('q::physics');
  assert.deepEqual(hit, { count: 42 });
});

test('retryFailedWorldBookSources falls back to selective client adapters without clearing existing cards', async () => {
  const originalFetch = globalThis.fetch;
  const hitUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    hitUrls.push(url);

    if (url.startsWith('/api/world-search')) {
      return new Response('<html>SPA fallback</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (url.includes('export.arxiv.org/api/query')) {
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>https://arxiv.org/abs/2402.00042</id>
            <title>Recovered Relativity Lecture Notes</title>
            <published>2024-02-01T00:00:00Z</published>
            <author><name>Prof. R. Einstein</name></author>
            <summary>Science physics relativity treatise.</summary>
          </entry>
        </feed>`,
        { status: 200, headers: { 'Content-Type': 'application/atom+xml' } }
      );
    }
    return new Response('Upstream error', { status: 503 });
  }) as typeof fetch;

  try {
    const existingBook: WorldBookResult = {
      id: 'ia-existing-phys',
      title: 'Classical Mechanics',
      author: 'H. Goldstein',
      subjects: ['Physics'],
      sources: ['Internet Archive'],
      formats: { pdf: 'https://archive.org/download/mech1/mech1.pdf' },
      language: 'en',
      downloadCount: 5000,
    };

    const recovered = await retryFailedWorldBookSources({
      query: 'relativity',
      category: 'All Books',
      page: 1,
      lang: 'all',
      existingResults: [existingBook],
      existingCounts: {
        archive: 1,
        openLibrary: 0,
        gutenberg: 0,
        arxiv: 0,
        oapen: 0,
        standardEbooks: 0,
        googleBooks: 0,
        wikisource: 0,
      },
      failedSources: ['arXiv Open'],
      failedSourceIds: ['arxiv'],
    });

    assert.ok(recovered.results.some((b) => b.id === 'ia-existing-phys'), 'Existing book card must remain intact');
    assert.ok(recovered.results.some((b) => b.id === 'arxiv-2402.00042'), 'Timed-out arXiv source should recover');
    assert.equal(recovered.sourceCounts.arxiv, 1);
    assert.equal(recovered.sourceCounts.archive, 1);
    assert.equal(recovered.failedSourceIds.length, 0);
    assert.ok(!hitUrls.some((u) => u.includes('archive.org/advancedsearch.php')), 'Must not re-query non-failed sources');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('all 46 categories and 7 genre tabs map to curated high-yield multi-source queries', () => {
  assert.equal(WORLD_BOOK_CATEGORIES.length, 46);
  assert.equal(WORLD_BOOK_GENRE_GROUPS.length, 7);
  for (const cat of WORLD_BOOK_CATEGORIES) {
    const spec = CATEGORY_SEARCH_CONFIG[cat];
    assert.ok(spec, `Missing CATEGORY_SEARCH_CONFIG entry for category: ${cat}`);
    if (cat === 'All Books') {
      assert.equal(spec.upstreamQuery, '');
    } else {
      assert.ok(spec.upstreamQuery.trim().length >= 3, `Expected curated query for ${cat}`);
      assert.ok(spec.keywords.length >= 4, `Expected curated keywords for ${cat}`);
    }
  }

  for (const group of WORLD_BOOK_GENRE_GROUPS) {
    const targetCategory = resolveGenreTabCategory(group.id);
    assert.ok(
      WORLD_BOOK_CATEGORIES.includes(targetCategory),
      `Genre tab ${group.id} mapped to unknown category: ${targetCategory}`
    );
    assert.ok(
      group.categories.includes(targetCategory),
      `Genre tab ${group.id} must map to a category inside its own group (${targetCategory})`
    );
  }
});

test('Education & Study genre group covers Junior Class 1-5 through Research/PhD/Competitive tiers with adapter support', async () => {
  const eduGroup = WORLD_BOOK_GENRE_GROUPS.find((g) => g.id === 'education');
  assert.ok(eduGroup, 'Missing education genre group');
  assert.equal(eduGroup.label, 'Education & Study');

  const expectedTiers = [
    'Junior & Primary (Class 1–5)',
    'Middle & High School (Class 6–10)',
    'Senior Secondary (Class 11–12)',
    'Undergraduate & Postgraduate',
    'Research, PhD & Theses',
    'Competitive Exams & GK',
  ];
  for (const tier of expectedTiers) {
    assert.ok(eduGroup.categories.includes(tier), `Education group missing tier: ${tier}`);
    assert.ok(WORLD_BOOK_CATEGORIES.includes(tier), `WORLD_BOOK_CATEGORIES missing tier: ${tier}`);
  }

  assert.equal(resolveGenreTabCategory('education'), 'Middle & High School (Class 6–10)');
  assert.equal(
    identifyPrimaryGenre('Senior Secondary (Class 11–12)', 'All Books', WORLD_BOOK_CATEGORIES),
    'Senior Secondary (Class 11–12)'
  );

  const sampleEduBooks: WorldBookResult[] = [
    {
      id: 'jr-1',
      title: 'Phonics and Early Reader Picture Stories for Class 2',
      author: 'Pratham Books',
      subjects: ['Primary', 'EVS', 'Kids'],
      sources: ['StoryWeaver'],
      formats: { pdf: 'https://archive.org/download/jr1/jr1.pdf' },
      language: 'en',
      downloadCount: 400,
    },
    {
      id: 'mid-1',
      title: 'NCERT Science & Foundation Mathematics Class 8',
      author: 'NCERT',
      subjects: ['NCERT', 'Class 8', 'School Textbook'],
      sources: ['NCERT Books'],
      formats: { pdf: 'https://archive.org/download/mid1/mid1.pdf' },
      language: 'en',
      downloadCount: 900,
    },
    {
      id: 'sr-1',
      title: 'Class 12 Physics, Chemistry & Accountancy Guide',
      author: 'Board Reference',
      subjects: ['Senior Secondary', 'Class 12', 'Economics'],
      sources: ['NCERT Books'],
      formats: { pdf: 'https://archive.org/download/sr1/sr1.pdf' },
      language: 'en',
      downloadCount: 600,
    },
    {
      id: 'ug-1',
      title: 'University Engineering & Commerce Textbook (BTech / BCom)',
      author: 'OpenStax Authors',
      subjects: ['Undergraduate', 'University', 'OpenStax'],
      sources: ['OpenStax'],
      formats: { pdf: 'https://assets.openstax.org/ug1.pdf' },
      language: 'en',
      downloadCount: 700,
    },
    {
      id: 'phd-1',
      title: 'Doctoral Dissertation on Quantitative Research Methodology',
      author: 'Dr. A. Scholar',
      subjects: ['PhD', 'Monograph', 'Thesis'],
      sources: ['OAPEN / DOAB'],
      formats: { pdf: 'https://library.oapen.org/bitstream/phd1.pdf' },
      language: 'en',
      downloadCount: 300,
    },
    {
      id: 'comp-1',
      title: 'UPSC, JEE, NEET & Banking General Knowledge & Aptitude',
      author: 'Exam Press',
      subjects: ['Competitive', 'UPSC', 'Aptitude'],
      sources: ['Internet Archive'],
      formats: { pdf: 'https://archive.org/download/comp1/comp1.pdf' },
      language: 'en',
      downloadCount: 800,
    },
  ];

  assert.equal(filterBooksStrictlyByGenre(sampleEduBooks, 'Junior & Primary (Class 1–5)')[0]?.id, 'jr-1');
  assert.ok(
    filterBooksStrictlyByGenre(sampleEduBooks, 'Middle & High School (Class 6–10)').some(
      (b) => b.id === 'mid-1'
    )
  );
  assert.ok(
    filterBooksStrictlyByGenre(sampleEduBooks, 'Senior Secondary (Class 11–12)').some(
      (b) => b.id === 'sr-1'
    )
  );
  assert.ok(
    filterBooksStrictlyByGenre(sampleEduBooks, 'Undergraduate & Postgraduate').some(
      (b) => b.id === 'ug-1'
    )
  );
  assert.ok(
    filterBooksStrictlyByGenre(sampleEduBooks, 'Research, PhD & Theses').some(
      (b) => b.id === 'phd-1'
    )
  );
  assert.ok(
    filterBooksStrictlyByGenre(sampleEduBooks, 'Competitive Exams & GK').some(
      (b) => b.id === 'comp-1'
    )
  );

  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);

    if (url.includes('archive.org/advancedsearch.php')) {
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              {
                identifier: 'ncert-class9-sci',
                title: 'NCERT Science Class 9',
                creator: 'NCERT',
                format: ['Text PDF'],
                language: 'eng',
                downloads: 1200,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('storyweaver.org.in/api/v1/books-search')) {
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('esearch.fcgi')) {
      return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('ebi.ac.uk/europepmc')) {
      return new Response(
        JSON.stringify({
          resultList: {
            result: [
              {
                pmcid: 'PMC999999',
                title: 'Doctoral Research Methodology in Biomedical Sciences',
                authorString: 'J. Researcher',
                pubYear: '2024',
                journalTitle: 'Open Research',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const baseCtx = {
      query: '',
      page: 1,
      lang: 'all',
    };

    const ncertRes = await ncertAdapter.search({
      ...baseCtx,
      category: 'Middle & High School (Class 6–10)',
      categoryTerm: CATEGORY_SEARCH_CONFIG['Middle & High School (Class 6–10)'].upstreamQuery,
      categoryKeywords: CATEGORY_SEARCH_CONFIG['Middle & High School (Class 6–10)'].keywords,
    });
    assert.equal(ncertRes.length, 1);
    assert.equal(ncertRes[0].id, 'ncert-ncert-class9-sci');

    const swRes = await storyWeaverAdapter.search({
      ...baseCtx,
      category: 'Junior & Primary (Class 1–5)',
      categoryTerm: CATEGORY_SEARCH_CONFIG['Junior & Primary (Class 1–5)'].upstreamQuery,
      categoryKeywords: CATEGORY_SEARCH_CONFIG['Junior & Primary (Class 1–5)'].keywords,
    });
    assert.ok(swRes.length >= 1, 'StoryWeaver should activate for Junior & Primary tier on empty query');

    const ncbiRes = await ncbiAdapter.search({
      ...baseCtx,
      category: 'Research, PhD & Theses',
      categoryTerm: CATEGORY_SEARCH_CONFIG['Research, PhD & Theses'].upstreamQuery,
      categoryKeywords: CATEGORY_SEARCH_CONFIG['Research, PhD & Theses'].keywords,
    });
    assert.ok(
      ncbiRes.some((r) => r.id === 'epmc-PMC999999'),
      'NCBI/EuropePMC should activate for Research, PhD & Theses tier on empty query'
    );
    assert.ok(requestedUrls.some((u) => u.includes('ebi.ac.uk/europepmc')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('WorldBooksView wires genre tabs, 300ms debounce, AbortController cancellation, and 6-button normalized book handoff', () => {
  const worldViewSrc = readFileSync(join(process.cwd(), 'src/components/WorldBooksView.tsx'), 'utf8');
  assert.ok(worldViewSrc.includes('resolveGenreTabCategory'));
  assert.ok(worldViewSrc.includes('handleGenreGroupSelect'));
  assert.ok(worldViewSrc.includes('SEARCH_DEBOUNCE_MS'));
  assert.ok(worldViewSrc.includes('abortRef.current?.abort()'));
  assert.ok(worldViewSrc.includes('retryAbortRef.current?.abort()'));
  assert.ok(worldViewSrc.includes('loadMoreAbortRef.current?.abort()'));

  // All 6 card actions + bookmark must receive handoffBook (synced normalized + formats)
  assert.ok(worldViewSrc.includes('onBookmarkWorldBook(handoffBook, cardCategory)'));
  assert.ok(worldViewSrc.includes('onOpenScanCopy(handoffBook, cardCategory)'));
  assert.ok(worldViewSrc.includes('onOpenSaveFileMenu(handoffBook, cardCategory)'));
  assert.ok(worldViewSrc.includes("onImportWorldBook(handoffBook, cardCategory, 'read')"));
  assert.ok(worldViewSrc.includes("onImportWorldBook(handoffBook, cardCategory, 'translate')"));
  assert.ok(worldViewSrc.includes("onImportWorldBook(handoffBook, cardCategory, 'listen')"));
  assert.ok(worldViewSrc.includes('onDownloadWorldBookFile(handoffBook)'));
});

test('prepareNormalizedBookHandoff syncs pdfUrl/epubUrl/textUrl across Reader, Library, and Format Resolution pipelines', async () => {
  const normalizedOnlyInput: WorldBookResult = {
    id: 'se-ody-norm',
    title: 'The Odyssey',
    author: 'Homer',
    subjects: ['Adventure & Thrillers', 'Classic Fiction'],
    sources: ['Standard Ebooks'],
    formats: {},
    normalized: {
      id: 'se-ody-norm',
      title: 'The Odyssey',
      author: 'Homer',
      language: 'en',
      year: -800 > 1000 ? -800 : null,
      pages: 410,
      coverUrl: 'https://standardebooks.org/images/odyssey-cover.jpg',
      sourceName: 'Standard Ebooks',
      category: 'Classic Fiction',
      pdfUrl: 'https://archive.org/download/odyssey-homer/odyssey.pdf',
      epubUrl: 'https://standardebooks.org/ebooks/homer/the-odyssey/downloads/homer_the-odyssey.epub',
      textUrl: 'https://www.gutenberg.org/files/1727/1727-0.txt',
    },
    language: 'en',
    downloadCount: 2500,
    pageCount: 380,
  };

  const handoff = prepareNormalizedBookHandoff(normalizedOnlyInput, 'Adventure & Thrillers', 422);
  assert.equal(handoff.pageCount, 422);
  assert.equal(handoff.normalized?.pages, 422);
  assert.equal(handoff.normalized?.pdfUrl, 'https://archive.org/download/odyssey-homer/odyssey.pdf');
  assert.equal(handoff.formats.pdf, 'https://archive.org/download/odyssey-homer/odyssey.pdf');
  assert.equal(
    handoff.formats.epub,
    'https://standardebooks.org/ebooks/homer/the-odyssey/downloads/homer_the-odyssey.epub'
  );
  assert.equal(handoff.formats.txt, 'https://www.gutenberg.org/files/1727/1727-0.txt');

  const resolved = await resolveVerifiedFormatsDetailed(handoff);
  assert.equal(resolved.pdf, handoff.normalized?.pdfUrl);
  assert.equal(resolved.epub, handoff.normalized?.epubUrl);
  assert.equal(resolved.txt, handoff.normalized?.textUrl);
});

test('Think & Search auto-query expansion translates casual student queries into subject-tagged academic queries without distorting book titles', () => {
  const class10 = expandStudentSearchQuery('Class 10 science', 'All Books');
  assert.equal(class10.isExpandedEducationQuery, true);
  assert.equal(class10.coreQuery, 'science');
  assert.equal(class10.gradeLevel, 10);
  assert.equal(class10.inferredCategory, 'Middle & High School (Class 6–10)');
  assert.ok(class10.expandedQueries.some((q) => /science textbook.*grade 10/i.test(q)));
  assert.ok(class10.expandedQueries.some((q) => /NCERT science/i.test(q)));
  assert.ok(class10.intentBuckets.includes('school'));

  const phys12 = expandStudentSearchQuery('12th physics hindi', 'All Books');
  assert.equal(phys12.isExpandedEducationQuery, true);
  assert.equal(phys12.coreQuery, 'physics');
  assert.equal(phys12.gradeLevel, 12);
  assert.equal(phys12.inferredLang, 'hi');
  assert.equal(phys12.inferredCategory, 'Senior Secondary (Class 11–12)');
  assert.ok(phys12.expandedQueries.some((q) => /introduction to physics/i.test(q)));
  assert.ok(phys12.intentBuckets.includes('languages'));

  const btechDsa = expandStudentSearchQuery('BTech DSA notes', 'All Books');
  assert.equal(btechDsa.isExpandedEducationQuery, true);
  assert.equal(btechDsa.coreQuery, 'data structures algorithms');
  assert.equal(btechDsa.inferredCategory, 'Undergraduate & Postgraduate');
  assert.ok(btechDsa.expandedQueries.some((q) => /data structures algorithms textbook/i.test(q)));
  assert.ok(btechDsa.intentBuckets.includes('college'));
  assert.ok(btechDsa.intentBuckets.includes('stem'));

  const grammar = expandStudentSearchQuery('basic english grammar', 'All Books');
  assert.equal(grammar.isExpandedEducationQuery, true);
  assert.equal(grammar.coreQuery, 'english grammar');
  assert.ok(grammar.expandedQueries.some((q) => /english grammar composition/i.test(q)));

  const upscHist = expandStudentSearchQuery('UPSC history', 'All Books');
  assert.equal(upscHist.isExpandedEducationQuery, true);
  assert.equal(upscHist.coreQuery, 'indian history');
  assert.equal(upscHist.inferredCategory, 'Competitive Exams & GK');
  assert.ok(upscHist.expandedQueries.some((q) => /indian history textbook/i.test(q)));

  // Non-educational exact book titles stay untouched
  const regularBook = expandStudentSearchQuery('Pride and Prejudice', 'All Books');
  assert.equal(regularBook.isExpandedEducationQuery, false);
  assert.equal(regularBook.coreQuery, 'Pride and Prejudice');
  assert.equal(regularBook.expandedQueries.length, 0);

  // Relevance boosts expanded conceptual textbook matches above unrelated books
  const dsaTextbook: WorldBookResult = {
    id: 'dsa-1',
    title: 'Open Data Structures: An Introduction to Algorithms',
    author: 'Pat Morin',
    subjects: ['Computer Science', 'Data Structures', 'Algorithms', 'Undergraduate'],
    sources: ['LibreTexts'],
    formats: { pdf: 'https://downloads.libretexts.org/dsa.pdf' },
    language: 'en',
    downloadCount: 900,
  };
  const unrelatedNote: WorldBookResult = {
    id: 'misc-1',
    title: 'Campus Event Notes',
    author: 'Admin',
    subjects: ['Miscellaneous'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/misc/misc.pdf' },
    language: 'en',
    downloadCount: 900,
  };
  assert.ok(
    scoreWorldBookRelevance(dsaTextbook, 'BTech DSA notes', 'Undergraduate & Postgraduate') >
      scoreWorldBookRelevance(unrelatedNote, 'BTech DSA notes', 'Undergraduate & Postgraduate')
  );
});

test('Think & Search routes expanded academic queries across repositories with API offset pagination and infinite-scroll wiring', async () => {
  const originalFetch = globalThis.fetch;
  const hitUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    hitUrls.push(url);

    if (url.includes('openlibrary.org/search.json')) {
      return new Response(
        JSON.stringify({
          docs: [
            {
              key: '/works/OL999W',
              title: 'Open Data Structures Textbook',
              author_name: ['Pat Morin'],
              subject: ['Algorithms', 'Computer Science', 'Data Structures'],
              has_fulltext: true,
              ebook_access: 'public',
              ia: ['opendatastructures99'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('export.arxiv.org/api/query')) {
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>https://arxiv.org/abs/2403.00123</id>
            <title>Introduction to Data Structures and Algorithms</title>
            <published>2024-03-01T00:00:00Z</published>
            <author><name>Prof. A. Graph</name></author>
            <summary>Algorithms textbook for undergraduate engineering.</summary>
          </entry>
        </feed>`,
        { status: 200, headers: { 'Content-Type': 'application/atom+xml' } }
      );
    }
    if (url.includes('directory.doabooks.org/rest/search') || url.includes('library.oapen.org/rest/search')) {
      return new Response(
        JSON.stringify([
          {
            uuid: 'doab-dsa-2',
            metadata: [
              { key: 'dc.title', value: 'Algorithms and Data Structures Monograph' },
              { key: 'dc.contributor.author', value: 'Dr. K. Cormen' },
              { key: 'dc.subject.other', value: 'Computer Science' },
            ],
            bitstreams: [
              {
                bundleName: 'ORIGINAL',
                mimeType: 'application/pdf',
                retrieveLink: '/bitstream/handle/doab-dsa-2/dsa.pdf',
                name: 'dsa.pdf',
              },
            ],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('hi.wikisource.org/w/api.php')) {
      return new Response(
        JSON.stringify({
          query: {
            search: [{ pageid: 777, title: 'भौतिक विज्ञान परिचय', wordcount: 2500 }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('wikisource.org/w/api.php')) {
      return new Response(JSON.stringify({ query: { search: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    // Page 2 query with "BTech DSA notes" must expand query and advance API offsets (page=2, start=12, offset=14)
    const dsaPage2 = await aggregateWorldBookSearch(
      'BTech DSA notes',
      'Undergraduate & Postgraduate',
      undefined,
      undefined,
      2,
      'all'
    );
    assert.ok(dsaPage2.results.some((b) => b.id === 'ol-/works/OL999W'));
    assert.ok(dsaPage2.results.some((b) => b.id === 'arxiv-2403.00123'));
    assert.ok(dsaPage2.results.some((b) => b.id === 'doab-doab-dsa-2'));

    assert.ok(
      hitUrls.some(
        (u) =>
          u.includes('openlibrary.org/search.json') &&
          u.includes('has_fulltext=true') &&
          u.includes('page=2') &&
          decodeURIComponent(u.replace(/\+/g, ' ')).toLowerCase().includes('data structures algorithms')
      ),
      'Open Library should receive expanded query with has_fulltext=true and page=2'
    );
    assert.ok(
      hitUrls.some(
        (u) =>
          u.includes('export.arxiv.org/api/query') &&
          u.includes('start=12') &&
          decodeURIComponent(u.replace(/\+/g, ' ')).toLowerCase().includes('data structures algorithms')
      ),
      'arXiv should receive expanded core query and start=12 offset on page 2'
    );
    assert.ok(
      hitUrls.some(
        (u) =>
          u.includes('directory.doabooks.org/rest/search') &&
          u.includes('offset=14') &&
          decodeURIComponent(u.replace(/\+/g, ' ')).toLowerCase().includes('data structures algorithms')
      ),
      'DOAB should receive expanded core query and offset=14 on page 2'
    );

    // Language inference ("12th physics hindi") should auto-route to hi.wikisource.org
    await aggregateWorldBookSearch('12th physics hindi', 'All Books', undefined, [wikisourceAdapter], 1, 'all');
    assert.ok(
      hitUrls.some((u) => u.includes('hi.wikisource.org/w/api.php') && decodeURIComponent(u).includes('physics')),
      'Hindi query modifier should route to hi.wikisource.org with clean coreQuery physics'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Verify WorldBooksView infinite discovery & synchronous batch pagination state wiring
  const worldViewSrc = readFileSync(join(process.cwd(), 'src/components/WorldBooksView.tsx'), 'utf8');
  assert.ok(worldViewSrc.includes('loadMoreSentinelRef'));
  assert.ok(worldViewSrc.includes('IntersectionObserver'));
  assert.ok(worldViewSrc.includes('streamedExtraCount'));
  assert.ok(worldViewSrc.includes('resultsRef.current'));
  assert.ok(worldViewSrc.includes('getSyncCachedWorldBookSearch'));
  assert.ok(worldViewSrc.includes('onPartialResults'));
});

test('strict verified-link filter rejects placeholder hosts, bare roots, borrow URLs, and synthetic titles', () => {
  assert.equal(isValidBookFormatUrl('https://mock.bookrepo.org/file.pdf', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://placeholder.library.org/book.epub', 'epub'), false);
  assert.equal(isValidBookFormatUrl('https://archive.org/', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://archive.org/borrow/some-book', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://openlibrary.org/works/OL123W', 'pdf'), false);
  assert.equal(isValidBookFormatUrl('https://archive.org/download/ncert-10-sci/science.pdf', 'pdf'), true);

  const synthetic = normalizeAndValidateWorldBook({
    id: 'mock-1',
    title: 'Placeholder Book',
    author: 'System',
    subjects: ['Science'],
    sources: ['Open Library'],
    formats: { pdf: 'https://archive.org/download/valid/valid.pdf' },
    language: 'en',
    downloadCount: 100,
  });
  assert.equal(synthetic, null);

  const brokenLink = normalizeAndValidateWorldBook({
    id: 'broken-url-2',
    title: 'Real Title',
    author: 'Real Author',
    subjects: ['Science'],
    sources: ['Open Library'],
    formats: { pdf: 'https://archive.org/details/real-title' },
    language: 'en',
    downloadCount: 100,
  });
  assert.equal(brokenLink, null);
});

test('deduplicateAndRank and scoreWorldBookRelevance boost selected Language (hi/ur/sa/en) and Education Level', () => {
  const hindiNcertBook: WorldBookResult = {
    id: 'ncert-hi-10',
    title: 'Class 10 Vigyan Science Textbook Hindi Medium',
    author: 'NCERT',
    category: 'Middle & High School (Class 6–10)',
    subjects: ['Middle & High School (Class 6–10)', 'Science', 'NCERT'],
    sources: ['NCERT Books'],
    formats: { pdf: 'https://ncert.nic.in/textbook/pdf/jhsc101.pdf' },
    language: 'hi',
    downloadCount: 1800,
  };
  const frenchGenericBook: WorldBookResult = {
    id: 'fr-sci-10',
    title: 'Class 10 Science General Notes',
    author: 'J. Dupont',
    category: 'Science & Math',
    subjects: ['Science', 'General'],
    sources: ['Open Library'],
    formats: { pdf: 'https://archive.org/download/fr-sci/fr-sci.pdf' },
    language: 'fr',
    downloadCount: 2500,
  };

  // Explicit Hindi language selection boosts Hindi education book over higher-download French book
  const rankedHi = deduplicateAndRank(
    [frenchGenericBook, hindiNcertBook],
    'science textbook',
    'Middle & High School (Class 6–10)',
    'hi'
  );
  assert.equal(rankedHi[0].id, 'ncert-hi-10');

  // Urdu & Sanskrit explicitly boost when selected
  const urduScore = scoreWorldBookRelevance(
    { ...frenchGenericBook, id: 'ur-1', language: 'ur' },
    'science',
    'Middle & High School (Class 6–10)',
    'ur'
  );
  const mismatchScore = scoreWorldBookRelevance(
    { ...frenchGenericBook, id: 'fr-2', language: 'fr' },
    'science',
    'Middle & High School (Class 6–10)',
    'ur'
  );
  assert.ok(urduScore > mismatchScore + 8000);
});

test('progressive streaming delivers fastest open-access repository results immediately before slow sources settle', async () => {
  const originalFetch = globalThis.fetch;
  const partialEvents: Array<{ count: number; sources: string[] }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.startsWith('/api/world-search')) {
      return new Response('<html>SPA fallback</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (url.includes('gutendex.com/books')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 8801,
              title: 'Rapid Calculus Primer',
              authors: [{ name: 'Silvanus Thompson' }],
              subjects: ['Mathematics', 'Science'],
              languages: ['en'],
              download_count: 4200,
              formats: { 'application/epub+zip': 'https://www.gutenberg.org/ebooks/8801.epub3.images' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('export.arxiv.org/api/query')) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>https://arxiv.org/abs/2405.00999</id>
            <title>Delayed Quantum Tensor Notes</title>
            <published>2024-05-01T00:00:00Z</published>
            <author><name>A. Slow</name></author>
            <summary>Calculus and physics tensor study.</summary>
          </entry>
        </feed>`,
        { status: 200, headers: { 'Content-Type': 'application/atom+xml' } }
      );
    }
    return new Response(JSON.stringify({ results: [], docs: [], works: [], data: [], query: { search: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const finalPayload = await searchWorldBooks(
      'calculus tensor notes stream-test-unique',
      'All Books',
      undefined,
      1,
      'all',
      {
        onPartialResults: (partial) => {
          partialEvents.push({
            count: partial.results.length,
            sources: [...partial.activeSources],
          });
        },
      }
    );

    assert.ok(
      partialEvents.length >= 2,
      'Expected multiple progressive onPartialResults callbacks as fast sources settled sequentially'
    );
    assert.ok(
      !partialEvents[0].sources.includes('arXiv Open'),
      `Expected earliest partial emission to arrive before delayed arXiv Open, saw: ${partialEvents[0].sources.join(', ')}`
    );
    assert.ok(
      partialEvents.some(
        (p) => p.sources.includes('Gutendex') && !p.sources.includes('arXiv Open')
      ),
      'Expected Gutendex batch to stream to UI before delayed arXiv response settled'
    );
    assert.ok(finalPayload.results.some((b) => b.id === 'gutendex-8801'));
    assert.ok(finalPayload.results.some((b) => b.id === 'arxiv-2405.00999'));

    // Repeating or switching back to the cached search resolves synchronously in L1/SafeStorage cache
    const syncHit = getSyncCachedWorldBookSearch(
      'calculus tensor notes stream-test-unique',
      'All Books',
      1,
      'all'
    );
    assert.ok(syncHit !== null && syncHit.results.length >= 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('MultiLayerCache.getSync hits SafeStorage fallback synchronously across reloads under sandbox restrictions', async () => {
  const cache = createSearchMultiLayerCache<{ items: string[] }>(
    60_000,
    'test_sync_safestorage_reload'
  );
  await cache.set('class6::hi', { items: ['NCERT Class 6 Science'] });
  // Simulate cold reload (clear L1 memory only while retaining L2 SafeStorage fallback)
  cache.memory.clear();
  const syncReloadHit = cache.getSync('class6::hi');
  assert.deepEqual(syncReloadHit, { items: ['NCERT Class 6 Science'] });
});



