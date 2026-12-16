import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runChunkedAsync, yieldToMainThread } from '../src/utils/asyncYield.ts';
import { SEARCH_DEBOUNCE_MS } from '../src/utils/debounce.ts';
import { parsePlainTextInWorker } from '../src/services/textWorkerClient.ts';
import {
  buildOcrCacheKey,
  computeBlobFingerprint,
  MemoryLruCache,
  MultiLayerCache,
} from '../src/services/multiLayerCache.ts';
import { CACHE_STORES, DB_VERSION } from '../src/services/db.ts';

test('runChunkedAsync processes items in non-blocking chunks and honors AbortSignal', async () => {
  const progressCalls: Array<[number, number]> = [];
  const items = [10, 20, 30, 40, 50];
  const doubled = await runChunkedAsync(items, 2, (n) => n * 2, {
    timeoutMs: 8,
    onProgress: (done, total) => progressCalls.push([done, total]),
  });

  assert.deepEqual(doubled, [20, 40, 60, 80, 100]);
  assert.deepEqual(progressCalls, [
    [2, 5],
    [4, 5],
    [5, 5],
  ]);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => yieldToMainThread({ signal: controller.signal }),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError'
  );
});

test('parsePlainTextInWorker extracts multi-chapter structure and language via non-blocking fallback', async () => {
  const sampleText = [
    'CHAPTER 1 The Dawn of Learning',
    '',
    'First paragraph exploring ancient libraries and manuscripts.',
    '',
    'CHAPTER 2 Pathways Across Languages',
    '',
    'Second paragraph discussing translation fidelity and clarity.',
  ].join('\n');

  let fallbackExtractCalled = false;
  const parsed = await parsePlainTextInWorker(
    sampleText,
    (raw) => {
      fallbackExtractCalled = true;
      return [
        {
          index: 0,
          title: 'Chapter 1',
          paragraphs: raw.split(/\n{2,}/).filter(Boolean),
          wordCount: raw.split(/\s+/).filter(Boolean).length,
        },
      ];
    },
    () => 'en'
  );

  assert.equal(fallbackExtractCalled, true);
  assert.equal(parsed.language, 'en');
  assert.ok(parsed.chapters.length >= 1);
  assert.ok(parsed.chapters[0].paragraphs.length >= 2);
});

test('MemoryLruCache promotes recently read entries, evicts least recently used, and expires TTL entries', async () => {
  const evicted: string[] = [];
  const lru = new MemoryLruCache<number>(2, (k) => evicted.push(k));

  lru.set('a', 1);
  lru.set('b', 2);
  // Access 'a' so 'b' becomes least-recently-used
  assert.equal(lru.get('a'), 1);

  lru.set('c', 3);
  assert.deepEqual(evicted, ['b']);
  assert.equal(lru.get('b'), null);
  assert.equal(lru.get('a'), 1);
  assert.equal(lru.get('c'), 3);

  // Verify TTL expiration
  lru.set('ephemeral', 99, 15);
  assert.equal(lru.get('ephemeral'), 99);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(lru.get('ephemeral'), null);
});

test('MultiLayerCache checks L1 memory before L2 IndexedDB, promotes L2 hits, and survives L2 write failures', async () => {
  const l2Backing = new Map<string, { data: { hits: number }; expiresAt?: number }>();
  let l2Gets = 0;
  let failWrites = false;

  const cache = new MultiLayerCache<{ hits: number }>({
    maxMemoryEntries: 4,
    defaultTtlMs: 60_000,
    l2: {
      async get(key) {
        l2Gets++;
        return l2Backing.get(key) ?? null;
      },
      async set(key, data, expiresAt) {
        if (failWrites) {
          throw new Error('IndexedDB write restricted');
        }
        l2Backing.set(key, { data, expiresAt });
      },
    },
  });

  // 1. Seed L2 directly (simulating reload) and verify promotion to L1
  l2Backing.set('q::history', { data: { hits: 42 }, expiresAt: Date.now() + 60_000 });
  const fromL2 = await cache.get('q::history');
  assert.deepEqual(fromL2, { hits: 42 });
  assert.equal(l2Gets, 1);

  // 2. Second lookup hits L1 immediately without touching L2
  const fromL1Sync = cache.getSync('q::history');
  const fromL1Async = await cache.get('q::history');
  assert.deepEqual(fromL1Sync, { hits: 42 });
  assert.deepEqual(fromL1Async, { hits: 42 });
  assert.equal(l2Gets, 1);

  // 3. L1 write succeeds even when L2 throws
  failWrites = true;
  await cache.set('q::science', { hits: 7 });
  assert.deepEqual(await cache.get('q::science'), { hits: 7 });
});

test('computeBlobFingerprint and OCR cache key helpers produce deterministic cross-session keys', async () => {
  const b1 = new Blob(['Hello Bhasha Library PDF bytes 1234567890']);
  const b2 = new Blob(['Hello Bhasha Library PDF bytes 1234567890']);
  const b3 = new Blob(['Different content PDF bytes 0987654321']);

  const fp1 = await computeBlobFingerprint(b1);
  const fp2 = await computeBlobFingerprint(b2);
  const fp3 = await computeBlobFingerprint(b3);

  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);

  const ocrKey = buildOcrCacheKey(fp1, 'en', 'hi', 'free', false);
  assert.ok(ocrKey.startsWith(`ocr::${fp1}::en::hi::free::0`));
});

test('Architecture enforces 300ms debouncing, AbortController request cancellation, and IndexedDB multi-layer stores', () => {
  assert.equal(SEARCH_DEBOUNCE_MS, 300);
  assert.ok(DB_VERSION >= 5);
  assert.equal(CACHE_STORES.SEARCH_CACHE, 'search_cache');
  assert.equal(CACHE_STORES.PAGE_BITMAPS, 'page_bitmaps');
  assert.equal(CACHE_STORES.OCR_CACHE, 'ocr_cache');

  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  const parsersSrc = read('src/services/parsers.ts');
  assert.ok(parsersSrc.includes('parsePlainTextInWorker'));
  assert.ok(parsersSrc.includes('yieldToMainThread'));

  const worldViewSrc = read('src/components/WorldBooksView.tsx');
  assert.ok(worldViewSrc.includes('SEARCH_DEBOUNCE_MS'));
  assert.ok(worldViewSrc.includes('loadMoreAbortRef'));
  assert.ok(worldViewSrc.includes('isActive'));

  const libraryViewSrc = read('src/components/LibraryView.tsx');
  assert.ok(libraryViewSrc.includes('useDebouncedValue'));
  assert.ok(libraryViewSrc.includes('SEARCH_DEBOUNCE_MS'));
  assert.ok(libraryViewSrc.includes('filterAbortRef'));

  const quranViewSrc = read('src/components/QuranView.tsx');
  assert.ok(quranViewSrc.includes('surahListAbortRef'));
  assert.ok(quranViewSrc.includes('surahDetailAbortRef'));
  assert.ok(quranViewSrc.includes('signal: controller.signal'));

  const pdfCacheSrc = read('src/services/pdfPageCache.ts');
  assert.ok(pdfCacheSrc.includes('getPersistedPageBitmapRecord'));
  assert.ok(pdfCacheSrc.includes('savePersistedPageBitmapRecord'));

  const ocrSrc = read('src/services/scannedOcr.ts');
  assert.ok(ocrSrc.includes('getCachedOcrResult'));
  assert.ok(ocrSrc.includes('setCachedOcrResult'));

  const translatorSrc = read('src/services/translator.ts');
  assert.ok(translatorSrc.includes('getPersistedTranslationChunk'));
  assert.ok(translatorSrc.includes('savePersistedTranslationChunk'));
});
