import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { locAdapter } from '../src/services/libraryAdapters/locAdapter';
import { mapInternetArchiveDoc } from '../src/services/libraryAdapters/internetArchiveAdapter';
import { mapOpenLibraryDoc } from '../src/services/libraryAdapters/openLibraryAdapter';
import { hasWorkingBookLink, normalizeAndValidateWorldBook } from '../src/services/libraryAdapters/httpClient';
import {
  autocorrectBookSearchQuery,
  classifyBookFormats,
  classifyTitleMatch,
  extractEditionLabel,
  filterWorldBooksAdvanced,
  resolveBookAccessInfo,
} from '../src/services/searchRelevance';
import { aggregateBooksByParentTitle, deduplicateAndRank, searchWorldBooks } from '../src/services/worldBooks';
import type { WorldBookResult } from '../src/types';

test('autocorrectBookSearchQuery fixes spelling typos, phonetic book titles, and author names cleanly', () => {
  const holmes = autocorrectBookSearchQuery('sherlok homles');
  assert.equal(holmes.changed, true);
  assert.equal(holmes.corrected, 'sherlock holmes');

  const premchand = autocorrectBookSearchQuery('godaan premchnad');
  assert.equal(premchand.changed, true);
  assert.equal(premchand.corrected, 'godaan premchand');

  const physcis = autocorrectBookSearchQuery('quantam physcis');
  assert.equal(physcis.changed, true);
  assert.equal(physcis.corrected, 'quantum physics');

  const exactClean = autocorrectBookSearchQuery('Introduction to Algorithms');
  assert.equal(exactClean.changed, false);
});

test('classifyTitleMatch performs fuzzy typo rescue while rejecting unrelated titles cleanly', () => {
  const fuzzyHit = classifyTitleMatch(
    'The Adventures of Sherlock Holmes',
    'Arthur Conan Doyle',
    'Shrlock Homles'
  );
  assert.notEqual(fuzzyHit.matchType, 'none');
  assert.ok(fuzzyHit.score > 0);

  const unrelated = classifyTitleMatch(
    'Introduction to Sociology 3e',
    'OpenStax',
    'Introduction to Algorithms'
  );
  assert.equal(unrelated.matchType, 'none');
  assert.equal(unrelated.score, 0);
});

test('locAdapter discovers scanned Library of Congress PDF books with OCR metadata and copyright status', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    assert.ok(url.includes('loc.gov/books/'));
    assert.ok(url.includes('online-format:pdf'));
    return new Response(
      JSON.stringify({
        results: [
          {
            id: 'https://www.loc.gov/item/123456/',
            url: 'https://www.loc.gov/item/123456/',
            title: 'The Discovery of India - Revised Edition',
            contributor: ['Jawaharlal Nehru'],
            date: '1946',
            subject: ['India', 'History'],
            language: ['english'],
            image_url: ['https://tile.loc.gov/image-services/iiif/sample/full/pct:25/0/default.jpg'],
            online_format: ['pdf', 'online text', 'ocr'],
            item: {
              created_published: ['Calcutta : Signet Press, 1946'],
              rights: ['No known restrictions on publication.'],
            },
            resources: [
              {
                pdf: 'https://tile.loc.gov/storage-services/public/gdcmassbookdig/discovery_india.pdf',
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ctx = {
      query: 'Discovery of India',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'en',
      page: 1,
    };
    const books = await locAdapter.search(ctx);
    assert.equal(books.length, 1);
    assert.equal(books[0].sources[0], 'Library of Congress');
    assert.equal(books[0].publishedYear, 1946);
    assert.equal(books[0].edition, 'Revised Edition');
    assert.ok(books[0].publisher?.includes('Signet Press'));
    assert.equal(books[0].scanInfo?.isScanned, true);
    assert.equal(books[0].scanInfo?.ocrAvailable, true);
    assert.equal(books[0].accessInfo?.accessType, 'free_open');
    assert.equal(books[0].accessInfo?.isDownloadable, true);
    assert.ok(books[0].availableFormats?.includes('searchable_pdf'));

    const suggestions = (await locAdapter.suggest?.(ctx)) || [];
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].source, 'Library of Congress');
    assert.ok(suggestions[0].book);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('scanned vs searchable PDF recognition and strict copyright compliance across IA and Open Library', () => {
  const iaScannedOcr = mapInternetArchiveDoc({
    identifier: 'ramayana_scan_1920',
    title: 'Valmiki Ramayana Vol. 1 Illustrated Edition',
    creator: 'Valmiki',
    publisher: 'Gita Press',
    year: 1920,
    language: 'hin',
    format: ['Image Container PDF', 'DjVuTXT', 'Scandata'],
    imagecount: 420,
  });
  assert.equal(iaScannedOcr.publisher, 'Gita Press');
  assert.equal(iaScannedOcr.edition, 'Illustrated Edition');
  assert.equal(iaScannedOcr.scanInfo?.isScanned, true);
  assert.equal(iaScannedOcr.scanInfo?.hasSearchableText, true);
  assert.equal(iaScannedOcr.scanInfo?.ocrAvailable, true);
  assert.ok(iaScannedOcr.scanInfo?.ocrTextUrl?.includes('_djvu.txt'));
  assert.equal(iaScannedOcr.accessInfo?.isDownloadable, true);
  assert.ok(iaScannedOcr.availableFormats?.includes('scanned_pdf'));
  assert.ok(iaScannedOcr.availableFormats?.includes('searchable_pdf'));

  const iaRestricted = mapInternetArchiveDoc({
    identifier: 'protected_textbook_2022',
    title: 'Modern Commercial Manual',
    creator: 'Academic Press',
    year: 2022,
    'access-restricted-item': true,
    format: ['LCP Encrypted PDF'],
  });
  assert.equal(iaRestricted.formats.pdf, undefined);
  assert.equal(iaRestricted.accessInfo?.accessType, 'borrow_or_paid');
  assert.equal(iaRestricted.accessInfo?.isDownloadable, false);
  assert.equal(hasWorkingBookLink(iaRestricted), false);

  const olBorrowable = mapOpenLibraryDoc({
    key: '/works/OL888W',
    title: 'Protected Contemporary Novel',
    author_name: ['Modern Author'],
    ebook_access: 'borrowable',
    has_fulltext: false,
    ia: ['protected_novel_ia'],
  });
  assert.equal(olBorrowable.formats.pdf, undefined);
  assert.equal(olBorrowable.formats.epub, undefined);
  assert.equal(olBorrowable.accessInfo?.accessType, 'borrow_or_paid');
  assert.equal(olBorrowable.accessInfo?.isDownloadable, false);

  const normalized = normalizeAndValidateWorldBook(iaScannedOcr);
  assert.ok(normalized);
  assert.equal(normalized.publisher, 'Gita Press');
  assert.equal(normalized.scanInfo?.ocrAvailable, true);
  assert.equal(extractEditionLabel('Calculus 3rd Edition'), '3rd Edition');
});

test('filterWorldBooksAdvanced filters accurately across publisher, year, granular scan format, pages, volumes, copyright, and OCR availability', () => {
  const sampleBooks: WorldBookResult[] = [
    {
      id: 'b-ocr-vol1',
      title: 'Mahabharata Vol. 1',
      author: 'K.M. Ganguli',
      publisher: 'Munshiram Manoharlal',
      subjects: ['History', 'Epics'],
      sources: ['Internet Archive'],
      formats: {
        pdf: 'https://archive.org/download/mhb_v1/mhb_v1.pdf',
        txt: 'https://archive.org/download/mhb_v1/mhb_v1_djvu.txt',
      },
      availableFormats: ['pdf', 'scanned_pdf', 'searchable_pdf', 'txt'],
      scanInfo: { isScanned: true, hasSearchableText: true, ocrAvailable: true },
      accessInfo: { accessType: 'free_open', licenseLabel: 'Public Domain', isDownloadable: true },
      language: 'en',
      pageCount: 410,
      publishedYear: 1935,
      volumeInfo: 'Vol. 1',
      partInfo: 'Part 1',
      downloadCount: 4200,
    },
    {
      id: 'b-open-short',
      title: 'Calculus Primer',
      author: 'OpenStax',
      publisher: 'Rice University OpenStax',
      subjects: ['Mathematics'],
      sources: ['OpenStax'],
      formats: {
        pdf: 'https://openstax.org/calculus_primer.pdf',
        epub: 'https://openstax.org/calculus_primer.epub',
      },
      availableFormats: ['pdf', 'searchable_pdf', 'epub'],
      scanInfo: { isScanned: false, hasSearchableText: true, ocrAvailable: false },
      accessInfo: { accessType: 'open_license', licenseLabel: 'CC BY 4.0', isDownloadable: true },
      language: 'en',
      pageCount: 85,
      publishedYear: 2023,
      downloadCount: 2500,
    },
    {
      id: 'b-preview-only',
      title: 'Copyrighted Encyclopedia',
      author: 'A. Editor',
      publisher: 'Closed Publisher',
      subjects: ['Reference'],
      sources: ['Google Books'],
      formats: {},
      previewUrl: 'https://books.google.com/books?id=xyz',
      accessInfo: { accessType: 'preview_only', licenseLabel: 'Preview Only', isDownloadable: false },
      language: 'en',
      pageCount: 210,
      publishedYear: 1988,
      downloadCount: 300,
    },
  ];

  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { publisherQuery: 'OpenStax' }).map((b) => b.id),
    ['b-open-short']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { granularFormat: 'scanned_pdf' }).map((b) => b.id),
    ['b-ocr-vol1']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { granularFormat: 'epub' }).map((b) => b.id),
    ['b-open-short']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { yearPreset: 'pre_1950' }).map((b) => b.id),
    ['b-ocr-vol1']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { yearPreset: '1950_1999' }).map((b) => b.id),
    ['b-preview-only']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { pageCountRange: 'short' }).map((b) => b.id),
    ['b-open-short']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { pageCountRange: 'long' }).map((b) => b.id),
    ['b-ocr-vol1']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { volumeMode: 'multi_volume', volumeQuery: 'Part 1' }).map((b) => b.id),
    ['b-ocr-vol1']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { accessType: 'preview_only' }).map((b) => b.id),
    ['b-preview-only']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { availability: 'ocr_searchable' }).map((b) => b.id),
    ['b-ocr-vol1', 'b-open-short']
  );
  assert.deepEqual(
    filterWorldBooksAdvanced(sampleBooks, { availability: 'downloadable' }).map((b) => b.id),
    ['b-ocr-vol1', 'b-open-short']
  );

  assert.equal(classifyBookFormats(sampleBooks[0]).isScanned, true);
  assert.equal(resolveBookAccessInfo(sampleBooks[2]).isDownloadable, false);
});

test('deduplicateAndRank & aggregateBooksByParentTitle preserve multi-volume series metadata and complete editions', () => {
  const v1: WorldBookResult = {
    id: 'vol1-id',
    title: 'History of Modern Europe Vol. 1',
    author: 'C. Hayes',
    publisher: 'Macmillan',
    edition: '2nd Edition',
    partInfo: 'Part 1',
    subjects: ['History'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/hayes_v1/hayes_v1.pdf' },
    availableFormats: ['pdf', 'scanned_pdf'],
    scanInfo: { isScanned: true, hasSearchableText: true, ocrAvailable: true },
    language: 'en',
    volumeInfo: 'Vol. 1',
    downloadCount: 900,
  };
  const v2: WorldBookResult = {
    ...v1,
    id: 'vol2-id',
    title: 'History of Modern Europe Vol. 2',
    formats: { pdf: 'https://archive.org/download/hayes_v2/hayes_v2.pdf' },
    volumeInfo: 'Vol. 2',
    partInfo: 'Part 2',
    downloadCount: 700,
  };

  const ranked = deduplicateAndRank([v2, v1], 'History of Modern Europe', 'All Books');
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].publisher, 'Macmillan');
  assert.equal(ranked[0].edition, '2nd Edition');
  assert.equal(ranked[0].scanInfo?.ocrAvailable, true);

  const grouped = aggregateBooksByParentTitle(ranked);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].isMultiVolume, true);
  assert.equal(grouped[0].installments.length, 2);
});

test('searchWorldBooks client fallback applies spell correction when enabled and respects exactQuery bypass', async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    if (url.startsWith('/api/world-search')) {
      return new Response('offline backend', { status: 503 });
    }
    if (url.includes('loc.gov/books/')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 'https://www.loc.gov/item/holmes-test/',
              url: 'https://www.loc.gov/item/holmes-test/',
              title: 'The Adventures of Sherlock Holmes',
              contributor: ['Arthur Conan Doyle'],
              date: '1892',
              online_format: ['pdf', 'ocr'],
              resources: [
                { pdf: 'https://tile.loc.gov/storage-services/public/sherlock_holmes.pdf' },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const correctedRes = await searchWorldBooks('sherlok homles', 'All Books', undefined, 1, 'all');
    assert.equal(correctedRes.queryCorrection?.wasAutoCorrected, true);
    assert.equal(correctedRes.queryCorrection?.originalQuery, 'sherlok homles');
    assert.equal(correctedRes.queryCorrection?.correctedQuery, 'sherlock holmes');
    assert.ok(requestedUrls.some((u) => u.includes('sherlock%20holmes') || u.includes('sherlock+holmes')));

    const exactRes = await searchWorldBooks('sherlok homles', 'All Books', undefined, 1, 'all', {
      exactQuery: true,
    });
    assert.equal(exactRes.queryCorrection, undefined);
    assert.ok(requestedUrls.some((u) => u.includes('exactQuery=1')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('WorldBooksView and server wire spell-correction banner, advanced filter panel, and Library of Congress source', () => {
  const viewSrc = readFileSync(join(process.cwd(), 'src/components/WorldBooksView.tsx'), 'utf-8');
  assert.ok(viewSrc.includes('filterWorldBooksAdvanced'));
  assert.ok(viewSrc.includes('Advanced Filters'));
  assert.ok(viewSrc.includes('Search exact spelling'));
  assert.ok(viewSrc.includes('Legal Preview Only'));
  assert.ok(viewSrc.includes('Library of Congress'));

  const serverSrc = readFileSync(join(process.cwd(), 'server.ts'), 'utf-8');
  assert.ok(serverSrc.includes('smartQuerySpellCorrectServer'));
  assert.ok(serverSrc.includes('queryCorrection'));
  assert.ok(serverSrc.includes('loc:'));

  const aggSrc = readFileSync(join(process.cwd(), 'src/services/libraryAdapters/aggregator.ts'), 'utf-8');
  assert.ok(aggSrc.includes('locAdapter'));
});
