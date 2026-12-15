import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateWorldBookSearch } from '../src/services/libraryAdapters/aggregator';
import { parseStandardEbooksOpdsFeed } from '../src/services/libraryAdapters/academicAndCuratedAdapters';
import {
  fetchJsonWithTimeout,
  hasWorkingBookLink,
  isValidBookFormatUrl,
  toNormalizedWorldBook,
} from '../src/services/libraryAdapters/httpClient';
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
import {
  classifyTitleMatch,
  cleanBookSearchInput,
  detectDirectBookUrl,
  parseBookSearchQuery,
  resolveLanguageCodeFromQuery,
  resolveMatchingCategories,
  scoreWorldBookRelevance,
} from '../src/services/searchRelevance';
import {
  deduplicateAndRank,
  extractReadableTextFromStructuredPayload,
} from '../src/services/worldBooks';
import { WORLD_BOOK_CATEGORIES, type WorldBookResult } from '../src/types';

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



