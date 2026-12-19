import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPdfRangeUrlParams } from '../src/services/pdfConfig';
import {
  buildUnicodeCanvasFont,
  createNativeBookPdfWithMapping,
} from '../src/services/pdfExporter';
import { verifyPdfIntegrity } from '../src/services/parsers';
import { scheduleAdjacentPdfPrefetch } from '../src/services/pdfPageCache';
import { translateTextCascaded } from '../src/services/translator';
import {
  downloadFullPdfForWorldBook,
  downloadOriginalWorldBookFile,
  fetchQuickViewPreview,
  triggerBlobDownload,
} from '../src/services/worldBooks';
import { triggerProxyUrlDownload } from '../src/utils/sandboxDownload';
import type { BookRecord, WorldBookResult } from '../src/types';

test('buildPdfRangeUrlParams enables lazy HTTP Range loading for Quick View without full-file download', () => {
  const params = buildPdfRangeUrlParams('/api/proxy-book?url=https%3A%2F%2Fexample.org%2Fbook.pdf&expect=pdf');
  assert.equal(params.url, '/api/proxy-book?url=https%3A%2F%2Fexample.org%2Fbook.pdf&expect=pdf');
  assert.equal(params.rangeChunkSize, 65536);
  assert.equal(params.disableAutoFetch, true);
  assert.equal(params.disableStream, true);
  assert.equal(params.cMapUrl, '/pdfjs/cmaps/');
  assert.equal(params.standardFontDataUrl, '/pdfjs/standard_fonts/');
  assert.equal(params.wasmUrl, '/pdfjs/wasm/');
  assert.equal(params.iccUrl, '/pdfjs/iccs/');
});

test('buildUnicodeCanvasFont covers all Indic, Arabic/Urdu RTL, and Latin font stacks', () => {
  assert.ok(buildUnicodeCanvasFont(400, 18, 'हिन्दी देवनागरी').includes('"Noto Sans Devanagari"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'বাংলা সাহিত্য').includes('"Noto Sans Bengali"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'தமிழ் இலக்கியம்').includes('"Noto Sans Tamil"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'తెలుగు సాహిత్యం').includes('"Noto Sans Telugu"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'ગુજરાતી સાહિત્ય').includes('"Noto Sans Gujarati"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'ਪੰਜਾਬੀ ਸਾਹਿਤ').includes('"Noto Sans Gurmukhi"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'ಕನ್ನಡ ಸಾಹಿತ್ಯ').includes('"Noto Sans Kannada"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'മലയാളം സാഹിത്യം').includes('"Noto Sans Malayalam"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'ଓଡ଼ିଆ ସାହିତ୍ୟ').includes('"Noto Sans Oriya"'));
  assert.ok(buildUnicodeCanvasFont(400, 18, 'اردو کتاب').includes('"Noto Nastaliq Urdu"') && buildUnicodeCanvasFont(400, 18, 'اردو کتاب').includes('"Noto Naskh Arabic"'));
  assert.ok(buildUnicodeCanvasFont(600, 20, 'Archival History', true).startsWith('italic 600 20px "Noto Sans"'));
});

test('triggerBlobDownload initiates anchor download and defers URL revocation for 60s', () => {
  const origDocument = (globalThis as { document?: unknown }).document;
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;
  const origSetTimeout = globalThis.setTimeout;

  let clickedHref = '';
  let clickedDownload = '';
  let clickCount = 0;
  let revokedUrlNow = false;
  let scheduledDelay = 0;

  const mockAnchor = {
    href: '',
    download: '',
    style: { display: '' },
    click() {
      clickCount += 1;
      clickedHref = this.href;
      clickedDownload = this.download;
    },
  };

  (globalThis as { document?: unknown }).document = {
    createElement: () => mockAnchor,
    body: {
      appendChild: () => {},
      removeChild: () => {},
    },
  };
  URL.createObjectURL = () => 'blob:bhashabook-test-1';
  URL.revokeObjectURL = () => {
    revokedUrlNow = true;
  };
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    scheduledDelay = ms ?? 0;
    void fn;
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  try {
    triggerBlobDownload(new Blob(['%PDF-1.4\ntest'], { type: 'application/pdf' }), 'sample-book.pdf');
    assert.equal(clickCount, 1);
    assert.equal(clickedHref, 'blob:bhashabook-test-1');
    assert.equal(clickedDownload, 'sample-book.pdf');
    assert.equal(revokedUrlNow, false);
    assert.ok(scheduledDelay >= 60_000, `Expected deferred revocation >= 60s, got ${scheduledDelay}`);
  } finally {
    (globalThis as { document?: unknown }).document = origDocument;
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
    globalThis.setTimeout = origSetTimeout;
  }
});

test('fetchQuickViewPreview returns Table of Contents + 5 opening pages and caches repeat opens', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        summary: 'Archival treatise on classical Indian philosophy.',
        authorName: 'Swami Vivekananda',
        authorDetails: '1863 – 1902',
        pageCount: 240,
        subjects: ['Philosophy', 'Vedanta'],
        tableOfContents: [
          { title: 'Chapter I: Introduction', page: 1 },
          { title: 'Chapter II: Karma Yoga', page: 24 },
        ],
        initialPageImages: [],
        initialPageExcerpts: [
          { pageNumber: 1, label: 'Opening Page 1', text: 'First page excerpt text.' },
          { pageNumber: 2, label: 'Opening Page 2', text: 'Second page excerpt text.' },
          { pageNumber: 3, label: 'Opening Page 3', text: 'Third page excerpt text.' },
          { pageNumber: 4, label: 'Opening Page 4', text: 'Fourth page excerpt text.' },
          { pageNumber: 5, label: 'Opening Page 5', text: 'Fifth page excerpt text.' },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const sampleItem: WorldBookResult = {
    id: 'qv-cache-test-item',
    title: 'Karma Yoga',
    author: 'Swami Vivekananda',
    subjects: ['Philosophy'],
    sources: ['Internet Archive'],
    formats: { txt: 'https://archive.org/download/karma/karma.txt' },
    language: 'en',
    downloadCount: 900,
  };

  try {
    const first = await fetchQuickViewPreview(sampleItem);
    assert.equal(fetchCalls, 1);
    assert.equal(first.tableOfContents?.length, 2);
    assert.equal(first.initialPageExcerpts.length, 5);
    assert.equal(first.pageCount, 240);

    const second = await fetchQuickViewPreview(sampleItem);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(second, first);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('1-Click PDF & Save Original reuse offline IndexedDB cached rawPdfBlob without network fetches', async () => {
  const origDocument = (globalThis as { document?: unknown }).document;
  const origFetch = globalThis.fetch;
  const origCreateObj = URL.createObjectURL;
  const origSetTimeout = globalThis.setTimeout;

  let networkCalled = false;
  const downloadedFiles: string[] = [];

  (globalThis as { document?: unknown }).document = {
    createElement: () => ({
      href: '',
      download: '',
      style: { display: '' },
      click() {
        downloadedFiles.push(this.download);
      },
    }),
    body: {
      appendChild: () => {},
      removeChild: () => {},
    },
  };
  globalThis.fetch = (async () => {
    networkCalled = true;
    throw new Error('Network should not be called when cached rawPdfBlob exists');
  }) as typeof fetch;
  URL.createObjectURL = () => 'blob:cached-pdf-1';
  globalThis.setTimeout = ((fn: () => void) => {
    void fn;
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  const cachedPdfContent = '%PDF-1.4\n' + '0'.repeat(120) + '\n%%EOF';
  const existingBook: BookRecord = {
    id: 'cached-offline-book-1',
    title: 'Offline Philosophy Classic',
    author: 'Archival Author',
    language: 'hi',
    category: 'Philosophy',
    format: 'pdf',
    totalWords: 1200,
    totalPages: 48,
    rawPdfBlob: new Blob([cachedPdfContent], { type: 'application/pdf' }),
    chapters: [{ index: 0, title: 'Chapter 1', paragraphs: ['Sample'], wordCount: 1 }],
    createdAt: Date.now(),
  };

  const item: WorldBookResult = {
    id: 'ia-offline-1',
    title: 'Offline Philosophy Classic',
    author: 'Archival Author',
    subjects: ['Philosophy'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/offline/offline.pdf' },
    language: 'hi',
    downloadCount: 500,
  };

  try {
    const extFull = await downloadFullPdfForWorldBook(item, undefined, undefined, existingBook);
    const extOrig = await downloadOriginalWorldBookFile(item, undefined, undefined, existingBook);
    assert.equal(extFull, 'PDF');
    assert.equal(extOrig, 'PDF');
    assert.equal(networkCalled, false);
    assert.deepEqual(downloadedFiles, [
      'offline-philosophy-classic.pdf',
      'offline-philosophy-classic.pdf',
    ]);
  } finally {
    (globalThis as { document?: unknown }).document = origDocument;
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObj;
    globalThis.setTimeout = origSetTimeout;
  }
});

test('fetchQuickViewPreview passes pdf/epub hints, keeps resolvedFormats, and avoids caching failed network calls', async () => {
  const origFetch = globalThis.fetch;
  const capturedUrls: string[] = [];
  let attempt = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    attempt += 1;
    capturedUrls.push(String(input));
    if (attempt === 1) {
      return new Response('Upstream error', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        summary: 'Premchand classic novel.',
        authorName: 'Munshi Premchand',
        authorDetails: 'Hindi literary novelist.',
        pageCount: 380,
        subjects: ['Hindi Fiction'],
        iaIdentifier: 'godaan-by-munshi-premchand-ebook_202310',
        resolvedFormats: {
          pdf: 'https://archive.org/download/godaan-by-munshi-premchand-ebook_202310/GodaanByMunshiPremchandEbook.pdf',
          txt: 'https://archive.org/download/godaan-by-munshi-premchand-ebook_202310/GodaanByMunshiPremchandEbook_djvu.txt',
        },
        tableOfContents: [{ title: 'भाग १', page: 1 }],
        initialPageImages: ['https://archive.org/download/godaan-by-munshi-premchand-ebook_202310/page/n0_w600.jpg'],
        initialPageExcerpts: [{ pageNumber: 1, label: 'Page 1', text: 'होरी राम ने दोनों बैलों को सानी-पानी दे दिया...' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const sampleItem: WorldBookResult = {
    id: 'qv-resolved-format-test',
    title: 'Godaan',
    author: 'Munshi Premchand',
    subjects: ['Fiction'],
    sources: ['Internet Archive'],
    formats: {
      pdf: 'https://archive.org/download/godaan-by-munshi-premchand-ebook_202310/godaan-by-munshi-premchand-ebook_202310.pdf',
      epub: 'https://archive.org/download/godaan-by-munshi-premchand-ebook_202310/godaan.epub',
    },
    language: 'hi',
    downloadCount: 1500,
  };

  try {
    const failedFallback = await fetchQuickViewPreview(sampleItem);
    assert.equal(attempt, 1);
    assert.equal(failedFallback.initialPageExcerpts.length, 0);

    // Must retry network instead of serving empty failed response from cache
    const recovered = await fetchQuickViewPreview(sampleItem);
    assert.equal(attempt, 2);
    assert.ok(capturedUrls[1].includes('pdf='));
    assert.ok(capturedUrls[1].includes('epub='));
    assert.equal(
      recovered.resolvedFormats?.pdf,
      'https://archive.org/download/godaan-by-munshi-premchand-ebook_202310/GodaanByMunshiPremchandEbook.pdf'
    );
    assert.equal(recovered.iaIdentifier, 'godaan-by-munshi-premchand-ebook_202310');
    assert.equal(recovered.pageCount, 380);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('aborting in-flight translation and superseding scheduleAdjacentPdfPrefetch waves emits zero unhandled rejections', async () => {
  const origFetch = globalThis.fetch;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const sig = init?.signal;
      if (sig?.aborted) {
        reject(sig.reason ?? new DOMException('signal is aborted without reason', 'AbortError'));
        return;
      }
      sig?.addEventListener(
        'abort',
        () => {
          reject(sig.reason ?? new DOMException('signal is aborted without reason', 'AbortError'));
        },
        { once: true }
      );
    })) as typeof fetch;

  try {
    const controller = new AbortController();
    const pending = translateTextCascaded(
      'Regression check paragraph for clean abort handling without unhandled rejections.',
      'en',
      'hi',
      controller.signal
    );

    // Trigger abort without reason, matching browser AbortController.abort() behavior
    controller.abort();

    await assert.rejects(pending, (err: unknown) => {
      return err instanceof DOMException && err.name === 'AbortError';
    });

    // Supersede multiple prefetch waves rapidly on the same PDF blob
    const dummyBlob = new Blob(['%PDF-1.4\n'], { type: 'application/pdf' });
    scheduleAdjacentPdfPrefetch({
      pdfBlob: dummyBlob,
      anchorPage: 1,
      zoomPercent: 115,
      stepSize: 1,
      translateOverlayOptions: {
        sourceLang: 'en',
        translateToLang: 'hi',
        translationMode: 'free',
        keepTechTerms: false,
      },
    });
    scheduleAdjacentPdfPrefetch({
      pdfBlob: dummyBlob,
      anchorPage: 1,
      zoomPercent: 115,
      stepSize: 1,
    });
    scheduleAdjacentPdfPrefetch({
      pdfBlob: dummyBlob,
      anchorPage: 2,
      zoomPercent: 115,
      stepSize: 1,
    });

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(unhandled.length, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    globalThis.fetch = origFetch;
  }
});

test('unlimited file size, >600 page PDF export, and bookmarking pipelines are wired cleanly without caps', () => {
  const root = process.cwd();
  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  const worldViewSrc = fs.readFileSync(path.join(root, 'src/components/WorldBooksView.tsx'), 'utf8');
  const pdfExporterSrc = fs.readFileSync(path.join(root, 'src/services/pdfExporter.ts'), 'utf8');
  const drawerSrc = fs.readFileSync(path.join(root, 'src/components/DrawerPanel.tsx'), 'utf8');
  const readerSrc = fs.readFileSync(path.join(root, 'src/components/ReaderView.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');

  assert.ok(!serverSrc.includes('150 * 1024 * 1024'), 'server.ts must not impose 150MB proxy cap');
  assert.ok(!serverSrc.includes('Book exceeds 150MB limit'));
  assert.ok(serverSrc.includes("query.download === '1'"));
  assert.ok(!serverSrc.includes('Math.min(2500,'), 'Archive scan count must not be capped at 2500');

  assert.ok(!worldViewSrc.includes('up to 150 MB'), 'WorldBooksView copy should advertise unlimited downloads');
  assert.ok(!pdfExporterSrc.includes('MAX_CANVAS_PAGES'), 'Unicode PDF exporter must not cap pages at 600');

  assert.ok(drawerSrc.includes('Page ${bm.pageNumber}'), 'DrawerPanel must show page number on bookmarks');
  assert.ok(readerSrc.includes('isCurrentPageBookmarked'), 'ReaderView must reflect active page bookmark state');
  assert.ok(appSrc.includes('Marked') || readerSrc.includes('Marked p.'), 'ReaderView button should indicate bookmarked state');
  assert.ok(appSrc.includes('deleteBookmark(existingMatch.id)'), 'App.tsx should toggle bookmarks instead of creating duplicates');
});

test('triggerProxyUrlDownload builds /api/proxy-book attachment link for arbitrarily large files', () => {
  const origDocument = (globalThis as { document?: unknown }).document;
  let clickedHref = '';
  let clickedDownload = '';
  let clickCount = 0;

  (globalThis as { document?: unknown }).document = {
    createElement: () => ({
      href: '',
      download: '',
      rel: '',
      style: { display: '' },
      click() {
        clickCount += 1;
        clickedHref = this.href;
        clickedDownload = this.download;
      },
    }),
    body: {
      appendChild: () => {},
      removeChild: () => {},
    },
  };

  try {
    const ok = triggerProxyUrlDownload('https://archive.org/download/huge/volume.pdf', 'Huge Book.pdf', {
      expectPdf: true,
    });
    assert.equal(ok, true);
    assert.equal(clickCount, 1);
    assert.ok(clickedHref.startsWith('/api/proxy-book?'));
    assert.ok(clickedHref.includes('download=1'));
    assert.ok(clickedHref.includes('expect=pdf'));
    assert.equal(clickedDownload, 'Huge Book.pdf');
  } finally {
    (globalThis as { document?: unknown }).document = origDocument;
  }
});

test('createNativeBookPdfWithMapping exports 700+ page complete books without truncation', () => {
  const longChapters = Array.from({ length: 700 }, (_, i) => ({
    title: `Chapter ${i + 1}`,
    paragraphs: [`Content paragraph for full archival chapter ${i + 1}.`],
  }));
  const pkg = createNativeBookPdfWithMapping('Complete Epic', 'Archival Author', longChapters);
  assert.equal(pkg.totalPages, 700);
  assert.equal(pkg.chapterRanges.length, 700);
  assert.ok(pkg.pdfBlob.size > 10_000);
});

test('verifyPdfIntegrity handles Blob payloads >100MB without throwing OOM or truncating valid header/trailer', async () => {
  // Sparse Blob exceeding 100 MB (allocates minimal memory in Blob sequence)
  const chunkZero = new Uint8Array(1024 * 1024);
  const parts: BlobPart[] = [new TextEncoder().encode('%PDF-1.7\n')];
  for (let i = 0; i < 105; i++) parts.push(chunkZero);
  parts.push(new TextEncoder().encode('\nstartxref\n0\n%%EOF\n'));

  const largeBlob = new Blob(parts, { type: 'application/pdf' });
  assert.ok(largeBlob.size > 100 * 1024 * 1024);

  const origCreateObj = URL.createObjectURL;
  (URL as unknown as { createObjectURL?: unknown }).createObjectURL = undefined;
  try {
    const res = await verifyPdfIntegrity(largeBlob);
    assert.equal(res.byteLength, largeBlob.size);
    assert.equal(res.pdfBlob, largeBlob);
  } finally {
    URL.createObjectURL = origCreateObj;
  }
});

test('downloadFullPdfForWorldBook surfaces real error instead of silent 1-page stub when downloadable format fails', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('Upstream server unavailable');
  }) as typeof fetch;

  const downloadableBook: WorldBookResult = {
    id: 'failing-full-pdf-book',
    title: 'Complete Physics Compendium',
    author: 'Prof. Scientist',
    subjects: ['Science'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/physics/physics.pdf' },
    language: 'en',
    downloadCount: 100,
  };

  try {
    await assert.rejects(
      downloadFullPdfForWorldBook(downloadableBook),
      (err: unknown) => err instanceof Error && err.message.length > 0
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});


