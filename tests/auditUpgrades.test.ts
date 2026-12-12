import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateWorldBookSearch } from '../src/services/libraryAdapters/aggregator';
import { gutendexAdapter } from '../src/services/libraryAdapters/gutendexAdapter';
import { openLibraryAdapter } from '../src/services/libraryAdapters/openLibraryAdapter';
import { internetArchiveAdapter } from '../src/services/libraryAdapters/internetArchiveAdapter';
import type { DigitalLibraryAdapter, LibraryQueryContext } from '../src/services/libraryAdapters/types';
import {
  buildUnicodeCanvasFont,
  ensureUnicodePdfFontsReady,
  hasDevanagariScript,
  hasRtlScript,
} from '../src/services/pdfExporter';
import {
  resolveResumeBookTarget,
  sanitizeSessionPreferences,
} from '../src/services/sessionStateStore';
import type { BookRecord, ReadingProgress } from '../src/types';

test('aggregateWorldBookSearch forwards clamped page parameter and handles partial adapter failures', async () => {
  const seenContexts: LibraryQueryContext[] = [];

  const healthyAdapter: DigitalLibraryAdapter = {
    id: 'gutendex',
    sourceName: 'Gutendex',
    supportsEmptyBrowse: true,
    async search(ctx) {
      seenContexts.push(ctx);
      return [
        {
          id: `gutendex-p${ctx.page}-1`,
          title: 'Siddhartha',
          author: 'Hermann Hesse',
          subjects: ['Philosophy', 'Fiction'],
          sources: ['Gutendex'],
          formats: { txt: 'https://www.gutenberg.org/ebooks/2500.txt.utf-8' },
          language: 'en',
          downloadCount: 1200,
        },
      ];
    },
  };

  const failingAdapter: DigitalLibraryAdapter = {
    id: 'internetArchive',
    sourceName: 'Internet Archive',
    supportsEmptyBrowse: true,
    async search(ctx) {
      seenContexts.push(ctx);
      throw new Error('Upstream timeout');
    },
  };

  const resPage3 = await aggregateWorldBookSearch(
    'Siddhartha',
    'Philosophy',
    undefined,
    [healthyAdapter, failingAdapter],
    3
  );

  assert.equal(seenContexts.length, 2);
  assert.equal(seenContexts[0].page, 3);
  assert.equal(seenContexts[1].page, 3);
  assert.equal(resPage3.results.length, 1);
  assert.equal(resPage3.results[0].id, 'gutendex-p3-1');
  assert.equal(resPage3.sourceStatus.gutendex, 'ok');
  assert.equal(resPage3.sourceStatus.internetArchive, 'error');

  // Page values < 1 clamp cleanly to 1
  await aggregateWorldBookSearch('Siddhartha', 'All Books', undefined, [healthyAdapter], 0);
  assert.equal(seenContexts[2].page, 1);
});

test('Gutendex, Open Library, and Internet Archive adapters include upstream page query parameters', async () => {
  const capturedUrls: string[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(
      JSON.stringify({
        results: [],
        docs: [],
        response: { docs: [] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ctx: LibraryQueryContext = {
      query: 'history of india',
      category: 'History',
      categoryTerm: 'history',
      categoryKeywords: ['history'],
      page: 4,
    };

    await gutendexAdapter.search(ctx);
    await openLibraryAdapter.search(ctx);
    await internetArchiveAdapter.search(ctx);

    assert.ok(
      capturedUrls.some((u) => u.includes('gutendex.com/books') && u.includes('page=4')),
      `Expected Gutendex URL to include page=4, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('openlibrary.org/search.json') && u.includes('page=4')),
      `Expected Open Library URL to include page=4, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('archive.org/advancedsearch.php') && u.includes('page=4')),
      `Expected Internet Archive URL to include page=4, saw: ${capturedUrls.join(' | ')}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pdfExporter Unicode script detectors and canvas font builders select Devanagari, RTL, and Serif stacks cleanly', async () => {
  assert.equal(hasDevanagariScript('नमस्ते दुनिया — अध्याय १'), true);
  assert.equal(hasDevanagariScript('Hello World Chapter 1'), false);

  assert.equal(hasRtlScript('السلام علیکم اردو ادب'), true);
  assert.equal(hasRtlScript('שלום עולם'), true);
  assert.equal(hasRtlScript('नमस्ते'), false);

  const hiFont = buildUnicodeCanvasFont(600, 20, 'हिन्दी अनुवाद पुस्तक');
  assert.ok(hiFont.startsWith('600 20px "Noto Sans Devanagari"'));

  const urFont = buildUnicodeCanvasFont('normal', 18, 'اردو کتاب کا ترجمہ', true);
  assert.ok(urFont.startsWith('italic normal 18px "Noto Naskh Arabic"'));

  const enFont = buildUnicodeCanvasFont(700, 24, 'Classic English Literature');
  assert.ok(enFont.startsWith('700 24px "Source Serif 4"'));

  // Should resolve cleanly in headless/Node environments without throwing
  await ensureUnicodePdfFontsReady('नमस्ते اردو English');
});

test('resolveResumeBookTarget restores exact stopped audio book, page, chapter, and sentence on boot', () => {
  const book1: BookRecord = {
    id: 'b-1',
    title: 'First Book',
    author: 'Author 1',
    language: 'en',
    category: 'History',
    format: 'pdf',
    totalWords: 500,
    totalPages: 20,
    createdAt: 1000,
    chapters: [
      { index: 0, title: 'Ch 1', paragraphs: ['p1'], wordCount: 250, startPage: 1, endPage: 10 },
      { index: 1, title: 'Ch 2', paragraphs: ['p2'], wordCount: 250, startPage: 11, endPage: 20 },
    ],
  };
  const book2: BookRecord = {
    id: 'b-2',
    title: 'Second Book',
    author: 'Author 2',
    language: 'ur',
    category: 'Philosophy',
    format: 'pdf',
    totalWords: 600,
    totalPages: 30,
    createdAt: 2000,
    chapters: [
      { index: 0, title: 'Ch 1', paragraphs: ['p1'], wordCount: 300, startPage: 1, endPage: 15 },
      { index: 1, title: 'Ch 2', paragraphs: ['p2'], wordCount: 300, startPage: 16, endPage: 30 },
    ],
  };

  const progressMap: Record<string, ReadingProgress> = {
    'b-1': {
      bookId: 'b-1',
      chapterIndex: 0,
      sentenceIndex: 1,
      pageNumber: 3,
      percentage: 10,
      updatedAt: 5000,
    },
    'b-2': {
      bookId: 'b-2',
      chapterIndex: 0,
      sentenceIndex: 2,
      pageNumber: 4,
      percentage: 15,
      updatedAt: 7000,
    },
  };

  const prefs = sanitizeSessionPreferences({
    activeBookId: 'b-1',
    chapterIndex: 0,
    sentenceIndex: 1,
    pdfPage: 3,
    targetLang: 'hi',
    audioBookId: 'b-2',
    audioChapterIndex: 1,
    audioSentenceIndex: 9,
    audioPdfPage: 19,
    audioIsTranslated: true,
    audioTargetLang: 'hi',
    audioUpdatedAt: 9500,
  });

  const bootRes = resolveResumeBookTarget([book1, book2], progressMap, prefs, undefined, {
    initialBoot: true,
  });

  assert.equal(bootRes.book?.id, 'b-2');
  assert.equal(bootRes.chapterIndex, 1);
  assert.equal(bootRes.sentenceIndex, 9);
  assert.equal(bootRes.pdfPage, 19);
  assert.equal(bootRes.isTranslatedAudio, true);
  assert.equal(bootRes.readerSubTab, 'translated');
  assert.equal(bootRes.targetLang, 'hi');
});
