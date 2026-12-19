import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../src/polyfills.ts';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  buildCorsProxyUrls,
  fetchJsonWithCorsFallback,
  fetchResponseWithCorsFallback,
  fetchTextWithCorsFallback,
  fetchVerifiedPdfWithCorsFallback,
} from '../src/services/libraryAdapters/httpClient.ts';
import { aggregateWorldBookSearch } from '../src/services/libraryAdapters/aggregator.ts';
import type { DigitalLibraryAdapter } from '../src/services/libraryAdapters/types.ts';
import { SafeStorage } from '../src/services/safeStorage.ts';
import {
  CACHE_STORES,
  getAllProgress,
  getGenericIdbRecord,
  isIndexedDbUsingFallback,
  putGenericIdbRecord,
  saveProgress,
} from '../src/services/db.ts';
import { SpeechSynthesisService } from '../src/services/speechSynthesisService.ts';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Major modules are wrapped in isolated auto-recovering ErrorBoundaries', () => {
  const appSrc = readSrc('src/App.tsx');
  const worldViewSrc = readSrc('src/components/WorldBooksView.tsx');
  const exporterSrc = readSrc('src/components/ExportPdfView.tsx');
  const readerSrc = readSrc('src/components/ReaderView.tsx');
  const ebSrc = readSrc('src/components/ErrorBoundary.tsx');

  // Auto-recovery timer + bounded auto-resets in ErrorBoundary
  assert.match(ebSrc, /autoResetDelayMs/);
  assert.match(ebSrc, /maxAutoResets/);
  assert.match(ebSrc, /isAutoRecovering/);
  assert.match(ebSrc, /onAutoRecover/);
  assert.match(ebSrc, /clearAutoResetTimer/);

  // Major modules wrapped across App & child views
  for (const scope of [
    'scope="World Books"',
    'scope="PDF Export"',
    'scope="Reader"',
    'scope="Library"',
    'scope="Al-Quran"',
    'scope="Natural Voice Player"',
    'scope="OCR & Scan Copy"',
    'scope="Natural Voice Studio"',
    'scope="Live Voice Translator"',
    'scope="Word Dictionary & Translation"',
    'scope="Save Translated PDF"',
  ]) {
    assert.ok(appSrc.includes(scope), `Expected ${scope} in App.tsx`);
  }

  assert.ok(worldViewSrc.includes('scope="World Books Catalog"'));
  assert.ok(exporterSrc.includes('scope="PDF Exporter Controls"'));
  assert.ok(readerSrc.includes('scope="Original PDF Viewer"'));
  assert.ok(readerSrc.includes('scope="Translated PDF Viewer"'));
});

test('CORS proxy builder orders api.allorigins.win before corsproxy.io with 6s timeout limit', () => {
  assert.equal(DEFAULT_HTTP_TIMEOUT_MS, 6000);
  const proxies = buildCorsProxyUrls('https://archive.org/download/sample/book.pdf');
  assert.equal(
    proxies[0],
    'https://api.allorigins.win/raw?url=https%3A%2F%2Farchive.org%2Fdownload%2Fsample%2Fbook.pdf'
  );
  assert.equal(
    proxies[1],
    'https://corsproxy.io/?url=https%3A%2F%2Farchive.org%2Fdownload%2Fsample%2Fbook.pdf'
  );
});

test('fetchResponseWithCorsFallback cascades through api.allorigins.win -> corsproxy.io and rejects HTML for PDFs', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    if (url === 'https://blocked.example.com/book.pdf') {
      throw new TypeError('Failed to fetch (CORS blocked)');
    }
    if (url.startsWith('https://api.allorigins.win/raw?url=')) {
      return new Response('<html><body>Rate limited</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.startsWith('https://corsproxy.io/?url=')) {
      return new Response('%PDF-1.7\n%valid', {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await fetchResponseWithCorsFallback('https://blocked.example.com/book.pdf', {
      timeoutMs: 2500,
      expectPdf: true,
      allowProxyInNonBrowser: true,
      includeLocalProxy: false,
    });
    assert.equal(res.status, 200);
    assert.equal(calledUrls.length, 3);
    assert.equal(calledUrls[0], 'https://blocked.example.com/book.pdf');
    assert.ok(calledUrls[1].startsWith('https://api.allorigins.win/raw?url='));
    assert.ok(calledUrls[2].startsWith('https://corsproxy.io/?url='));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchTextWithCorsFallback and fetchJsonWithCorsFallback recover automatically after timeout', async () => {
  const originalFetch = globalThis.fetch;
  const attempts: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    attempts.push(url);
    if (url === 'https://slow.example.com/feed.json') {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted due to timeout', 'AbortError'));
        });
      });
    }
    if (url.startsWith('https://api.allorigins.win/raw?url=')) {
      return new Response(JSON.stringify({ ok: true, items: ['book-1'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error('Unexpected URL');
  }) as typeof fetch;

  try {
    const json = await fetchJsonWithCorsFallback<{ ok: boolean; items: string[] }>(
      'https://slow.example.com/feed.json',
      80,
      undefined,
      undefined,
      { allowProxyInNonBrowser: true, includeLocalProxy: false }
    );
    assert.deepEqual(json, { ok: true, items: ['book-1'] });
    assert.equal(attempts[0], 'https://slow.example.com/feed.json');
    assert.ok(attempts[1].startsWith('https://api.allorigins.win/raw?url='));

    const text = await fetchTextWithCorsFallback(
      'https://slow.example.com/feed.json',
      80,
      undefined,
      undefined,
      { allowProxyInNonBrowser: true, includeLocalProxy: false }
    );
    assert.ok(text.includes('book-1'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('SpeechSynthesisService watchdog auto-resumes paused state and restarts mid-sentence stalls preserving chunk & settings', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevUtteranceCtor = (globalThis as { SpeechSynthesisUtterance?: unknown })
    .SpeechSynthesisUtterance;

  interface MockUtterance {
    text: string;
    lang: string;
    rate: number;
    pitch: number;
    volume: number;
    voice: SpeechSynthesisVoice | null;
    onstart: ((ev: Event) => void) | null;
    onboundary: ((ev: { charIndex: number; charLength: number }) => void) | null;
    onpause: ((ev: Event) => void) | null;
    onresume: ((ev: Event) => void) | null;
    onend: ((ev: Event) => void) | null;
    onerror: ((ev: Event) => void) | null;
  }

  class FakeSpeechSynthesisUtterance implements MockUtterance {
    text: string;
    lang = 'en-US';
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    onstart: ((ev: Event) => void) | null = null;
    onboundary: ((ev: { charIndex: number; charLength: number }) => void) | null = null;
    onpause: ((ev: Event) => void) | null = null;
    onresume: ((ev: Event) => void) | null = null;
    onend: ((ev: Event) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }

  let speakCount = 0;
  let resumeCalls = 0;
  const spokenHistory: MockUtterance[] = [];

  const mockSynth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => [
      {
        voiceURI: 'voice-hi-swara',
        name: 'Microsoft Swara Online (Natural) - Hindi',
        lang: 'hi-IN',
        localService: false,
        default: false,
      } as SpeechSynthesisVoice,
    ],
    speak(utterance: MockUtterance) {
      speakCount++;
      spokenHistory.push(utterance);
      const attempt = speakCount;
      mockSynth.speaking = true;
      mockSynth.paused = false;

      queueMicrotask(() => {
        utterance.onstart?.({} as Event);
        utterance.onboundary?.({ charIndex: 0, charLength: 4 });

        if (attempt === 1) {
          // Simulate Chrome/Android stall: drops speaking mid-sentence without firing onend
          setTimeout(() => {
            mockSynth.speaking = false;
            mockSynth.pending = false;
          }, 15);
        } else if (attempt === 2) {
          // Simulate browser spontaneously pausing -> watchdog calls resume() -> finishes
          setTimeout(() => {
            mockSynth.paused = true;
          }, 15);
        }
      });
    },
    pause() {
      mockSynth.paused = true;
    },
    resume() {
      resumeCalls++;
      mockSynth.paused = false;
      const current = spokenHistory[spokenHistory.length - 1];
      if (current) {
        current.onresume?.({} as Event);
        setTimeout(() => {
          mockSynth.speaking = false;
          current.onend?.({} as Event);
        }, 10);
      }
    },
    cancel() {
      mockSynth.speaking = false;
      mockSynth.pending = false;
      mockSynth.paused = false;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: FakeSpeechSynthesisUtterance,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      speechSynthesis: mockSynth,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      location: { origin: 'http://localhost:3000' },
    },
  });

  try {
    const recoveryEvents: Array<{ chunkIndex: number; action: string; reason: string }> = [];
    const chunkStarts: number[] = [];

    const service = new SpeechSynthesisService(
      {
        lang: 'hi',
        rate: 1.25,
        pitch: 1.15,
        volume: 0.85,
        voiceMode: 'neural',
        voiceURI: 'voice-hi-swara',
        watchdogCheckIntervalMs: 30,
        watchdogStallMs: 150,
      },
      {
        onChunkStart: (chunkIdx) => chunkStarts.push(chunkIdx),
        onWatchdogRecover: (ev) => recoveryEvents.push(ev),
      }
    );

    const completed = await service.speak('First stalled sentence keeps settings cleanly.');
    assert.equal(completed, true);
    assert.equal(chunkStarts.length, 1);
    assert.equal(chunkStarts[0], 0);
    assert.ok(speakCount >= 2, `Expected watchdog restart of stalled utterance, got ${speakCount}`);
    assert.ok(resumeCalls >= 1, 'Expected watchdog to call speechSynthesis.resume() on stall');
    assert.ok(
      recoveryEvents.some((e) => e.chunkIndex === 0 && e.action === 'restart'),
      'Expected restart recovery event on same chunk index 0'
    );
    assert.ok(
      recoveryEvents.some((e) => e.chunkIndex === 0 && e.action === 'resume'),
      'Expected resume recovery event on paused stall'
    );

    // Confirm rate, pitch, volume, and voice selection were preserved identically across restarts
    const firstUtterance = spokenHistory[0];
    const recoveredUtterance = spokenHistory[1];
    assert.equal(recoveredUtterance.text, firstUtterance.text);
    assert.equal(recoveredUtterance.rate, firstUtterance.rate);
    assert.equal(recoveredUtterance.pitch, firstUtterance.pitch);
    assert.equal(recoveredUtterance.volume, firstUtterance.volume);
    assert.equal(recoveredUtterance.voice?.voiceURI, 'voice-hi-swara');

    service.destroy();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    }
    if (prevUtteranceCtor === undefined) {
      delete (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    } else {
      Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
        configurable: true,
        value: prevUtteranceCtor,
      });
    }
  }
});

test('SafeStorage and IndexedDB silently fall back to in-memory Maps under sandbox restrictions', async () => {
  // 1. Silent no-op storage (setItem does not throw, getItem returns null) falls back safely
  const noopWindowStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: noopWindowStorage,
      sessionStorage: noopWindowStorage,
      location: { origin: 'http://localhost:3000' },
    },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        throw new DOMException('Blocked in sandboxed iframe', 'SecurityError');
      },
    },
  });

  try {
    const ss = new SafeStorage('localStorage');
    ss.setItem('sandbox_key', 'safe-value');
    assert.equal(ss.isUsingFallback(), true);
    assert.equal(ss.getItem('sandbox_key'), 'safe-value');

    // 2. IndexedDB SecurityError falls back cleanly to in-memory Maps without throwing
    await saveProgress({
      bookId: 'offline-test-book',
      chapterIndex: 2,
      sentenceIndex: 4,
      percentage: 45,
      updatedAt: 1700000000000,
    });
    assert.equal(isIndexedDbUsingFallback(), true);
    const loadedMap = await getAllProgress();
    const loadedProgress = loadedMap['offline-test-book'];
    assert.equal(loadedProgress?.chapterIndex, 2);
    assert.equal(loadedProgress?.percentage, 45);

    await putGenericIdbRecord(CACHE_STORES.SEARCH_CACHE, {
      key: 'q::test',
      updatedAt: 1700000000000,
      payload: { ok: true, count: 7 },
    });
    const cached = await getGenericIdbRecord<{
      key: string;
      updatedAt: number;
      payload: { ok: boolean; count: number };
    }>(CACHE_STORES.SEARCH_CACHE, 'q::test');
    assert.deepEqual(cached?.payload, { ok: true, count: 7 });
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: prevIndexedDb });
    }
  }
});

test('All 7 core parallel library sources execute concurrently via Promise.allSettled and keep only verified working links', async () => {
  const worldBooksSrc = readSrc('src/services/worldBooks.ts');
  for (const adapterSymbol of [
    'internetArchiveAdapter',
    'openLibraryAdapter',
    'gutendexAdapter',
    'oapenAdapter',
    'arxivAdapter',
    'wikisourceAdapter',
  ]) {
    assert.ok(
      worldBooksSrc.includes(adapterSymbol),
      `Expected ${adapterSymbol} in worldBooks.ts client fallback`
    );
  }
  assert.match(worldBooksSrc, /Promise\.allSettled\(clientAdapters\.map/);

  const oapenSrc = readSrc('src/services/libraryAdapters/academicAndCuratedAdapters.ts');
  assert.ok(oapenSrc.includes('library.oapen.org/rest/search'));
  assert.ok(oapenSrc.includes('directory.doabooks.org/rest/search'));

  const mockAdapters: DigitalLibraryAdapter[] = [
    {
      id: 'internetArchive',
      sourceName: 'Internet Archive',
      supportsEmptyBrowse: true,
      search: async () => [
        {
          id: 'ia-valid',
          title: 'Archive Verified',
          author: 'IA Author',
          subjects: ['History'],
          sources: ['Internet Archive'],
          formats: { pdf: 'https://archive.org/download/sample/sample.pdf' },
          language: 'en',
          downloadCount: 100,
        },
        {
          id: 'ia-dead',
          title: 'Dead Book',
          author: 'None',
          subjects: [],
          sources: ['Internet Archive'],
          formats: {},
          language: 'en',
          downloadCount: 0,
        },
      ],
    },
    {
      id: 'openLibrary',
      sourceName: 'Open Library',
      supportsEmptyBrowse: true,
      search: async () => {
        throw new Error('Open Library timeout');
      },
    },
    {
      id: 'gutendex',
      sourceName: 'Gutendex',
      supportsEmptyBrowse: true,
      search: async () => [
        {
          id: 'guten-1',
          title: 'Gutenberg Verified',
          author: 'Author G',
          subjects: ['Fiction'],
          sources: ['Gutendex'],
          formats: { epub: 'https://www.gutenberg.org/ebooks/1.epub.images' },
          language: 'en',
          downloadCount: 200,
        },
      ],
    },
    {
      id: 'oapen',
      sourceName: 'OAPEN / DOAB',
      supportsEmptyBrowse: true,
      search: async () => [
        {
          id: 'doab-1',
          title: 'DOAB Open Monograph',
          author: 'Scholar D',
          subjects: ['DOAB'],
          sources: ['OAPEN / DOAB'],
          formats: { pdf: 'https://directory.doabooks.org/bitstream/sample.pdf' },
          language: 'en',
          downloadCount: 80,
        },
      ],
    },
    {
      id: 'arxiv',
      sourceName: 'arXiv Open',
      supportsEmptyBrowse: false,
      search: async () => {
        throw new DOMException('Aborted', 'AbortError');
      },
    },
    {
      id: 'wikisource',
      sourceName: 'Wikisource',
      supportsEmptyBrowse: true,
      search: async () => [
        {
          id: 'wiki-1',
          title: 'Wikisource Text',
          author: 'Wikisource Archive',
          subjects: ['Public Domain'],
          sources: ['Wikisource'],
          formats: { txt: 'https://en.wikisource.org/w/api.php?action=query&titles=Sample&format=json' },
          language: 'en',
          downloadCount: 50,
        },
      ],
    },
  ];

  const aggregated = await aggregateWorldBookSearch('science', 'All Books', undefined, mockAdapters);
  assert.equal(aggregated.sourceStatus.internetArchive, 'ok');
  assert.equal(aggregated.sourceCounts.internetArchive, 1);
  assert.equal(aggregated.sourceStatus.openLibrary, 'error');
  assert.equal(aggregated.sourceStatus.gutendex, 'ok');
  assert.equal(aggregated.sourceStatus.oapen, 'ok');
  assert.equal(aggregated.sourceStatus.arxiv, 'error');
  assert.equal(aggregated.sourceStatus.wikisource, 'ok');
  assert.equal(aggregated.results.length, 4);
  assert.ok(!aggregated.results.some((r) => r.id === 'ia-dead'));
});

test('fetchVerifiedPdfWithCorsFallback retries via api.allorigins.win on CORS/timeout and verifies %PDF- bytes', async () => {
  const originalFetch = globalThis.fetch;
  const attempts: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    attempts.push(url);
    if (url === 'https://cors-blocked.example.com/manual.pdf') {
      throw new TypeError('Failed to fetch');
    }
    if (url.startsWith('https://api.allorigins.win/raw?url=')) {
      const pdfBytes = new TextEncoder().encode('%PDF-1.7\n%Verified PDF payload\n' + '0'.repeat(96));
      return new Response(pdfBytes, {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    const verified = await fetchVerifiedPdfWithCorsFallback('https://cors-blocked.example.com/manual.pdf', {
      allowProxyInNonBrowser: true,
      includeLocalProxy: false,
    });
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0], 'https://cors-blocked.example.com/manual.pdf');
    assert.ok(attempts[1].startsWith('https://api.allorigins.win/raw?url='));
    assert.ok(verified.arrayBuffer.byteLength >= 64);
    assert.ok(new TextDecoder('ascii').decode(verified.arrayBuffer.slice(0, 16)).includes('%PDF-'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Browser CORS fallback uses same-origin /api/proxy-book only and surfaces descriptive error instead of bare HTTP 401', async () => {
  const proxies = buildCorsProxyUrls('https://archive.org/download/sample/book.pdf', {
    expectPdf: true,
    includeLocalProxy: true,
  });
  assert.deepEqual(proxies, [
    '/api/proxy-book?url=https%3A%2F%2Farchive.org%2Fdownload%2Fsample%2Fbook.pdf&expect=pdf',
  ]);
  assert.ok(!proxies.some((u) => u.includes('corsproxy.io')));
  assert.ok(!proxies.some((u) => u.includes('api.allorigins.win')));

  const prevWindow = (globalThis as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;
  const attempts: string[] = [];

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { origin: 'http://localhost:3000' },
    },
  });

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    attempts.push(url);
    if (url.startsWith('/api/proxy-book?')) {
      return new Response(
        JSON.stringify({
          error:
            'Source requires authorization (HTTP 401) — this edition may be borrow-only or restricted.',
        }),
        {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }
      );
    }
    throw new TypeError('Failed to fetch (CORS)');
  }) as typeof fetch;

  try {
    await assert.rejects(
      async () =>
        await fetchResponseWithCorsFallback('https://archive.org/download/restricted/book.pdf', {
          expectPdf: true,
          includeLocalProxy: true,
          preferLocalProxyFirst: true,
        }),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.notEqual(msg.trim(), 'HTTP 401');
        assert.match(msg, /borrow-only or restricted/i);
        return true;
      }
    );
    assert.ok(!attempts.some((u) => u.includes('corsproxy.io')));
    assert.ok(attempts[0].startsWith('/api/proxy-book?'));
  } finally {
    globalThis.fetch = originalFetch;
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    }
  }
});

test('Open Library adapter excludes lending and no_ebook items from downloadable Archive URLs', async () => {
  const { mapOpenLibraryDoc } = await import('../src/services/libraryAdapters/openLibraryAdapter.ts');
  const lendingBook = mapOpenLibraryDoc({
    key: '/works/OL1W',
    title: 'Lending Only Title',
    ia: ['sample_lending_id'],
    ebook_access: 'lending',
    has_fulltext: true,
  });
  const noEbook = mapOpenLibraryDoc({
    key: '/works/OL2W',
    title: 'No Ebook Title',
    ia: ['sample_no_ebook_id'],
    ebook_access: 'no_ebook',
    has_fulltext: true,
  });
  const publicBook = mapOpenLibraryDoc({
    key: '/works/OL3W',
    title: 'Public Domain Title',
    ia: ['sample_public_id'],
    ebook_access: 'public',
    has_fulltext: true,
  });

  assert.deepEqual(lendingBook.formats, {});
  assert.deepEqual(noEbook.formats, {});
  assert.ok(publicBook.formats.pdf?.includes('sample_public_id.pdf'));
});


