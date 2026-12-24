import assert from 'node:assert/strict';
import test from 'node:test';
import {
  coalesceRequest,
  getOptimizationPolicy,
  getOptimizationState,
  updateOptimizerMetricsForTest,
} from '../src/services/resourceOptimizer';
import {
  clearPendingSyncQueue,
  clearSyncedDigestsForUser,
  enqueueSyncTask,
  flushSyncQueue,
  getPendingSyncCount,
  hasMatchingSyncedDigest,
} from '../src/services/offlineSyncQueue';
import { MultiLayerCache } from '../src/services/multiLayerCache';
import {
  clearTemporaryAppCaches,
  formatStorageBytes,
  inspectStorageUsage,
  pruneBookPdfStorage,
} from '../src/services/storageManager';
import {
  CACHE_STORES,
  getAllBookmarks,
  getAllBooks,
  getAllProgress,
  getAllVocabulary,
  loadPersistedVoiceProfilePrefs,
  putGenericIdbRecord,
  saveBook,
  saveBookmark,
  savePersistedVoiceProfilePrefs,
  saveProgress,
  saveVocabulary,
} from '../src/services/db';
import {
  createHttpCompressionMiddleware,
  isCompressibleContentType,
  selectCompressionEncoding,
} from '../server/httpCompression';
import { downloadBufferWithResume } from '../src/services/worldBooks';
import type { BookRecord } from '../src/types';

function resetOptimizerDefaults() {
  updateOptimizerMetricsForTest({
    isOnline: true,
    saveData: false,
    effectiveType: '4g',
    downlinkMbps: 10,
    batteryLevel: 0.9,
    batteryCharging: false,
    isDocumentHidden: false,
    userMode: 'auto',
  });
}

test('resourceOptimizer: adapts DPR, prefetch window, concurrency, WakeLock, and flush intervals for low battery & 2G', () => {
  resetOptimizerDefaults();
  const normal = getOptimizationPolicy();
  assert.equal(normal.powerSaverActive, false);
  assert.equal(normal.maxPdfDpr, 2);
  assert.equal(normal.pdfPrefetchForward, 8);
  assert.equal(normal.allowWakeLock, true);
  assert.equal(normal.translationConcurrency, 4);

  // Simulate 18% discharging battery in auto mode
  updateOptimizerMetricsForTest({ batteryLevel: 0.18, batteryCharging: false });
  const lowBatSnap = getOptimizationState();
  assert.equal(lowBatSnap.powerSaverActive, true);
  assert.equal(lowBatSnap.powerSaverReason, 'low-battery');

  const lowBatPolicy = getOptimizationPolicy(lowBatSnap);
  assert.equal(lowBatPolicy.maxPdfDpr, 1);
  assert.equal(lowBatPolicy.pdfPrefetchForward, 1);
  assert.equal(lowBatPolicy.pdfPrefetchBackward, 0);
  assert.equal(lowBatPolicy.allowOverlayPrefetch, false);
  assert.equal(lowBatPolicy.deferBitmapPersistence, true);
  assert.equal(lowBatPolicy.allowWakeLock, false);
  assert.equal(lowBatPolicy.activityFlushMs, 15000);
  assert.equal(lowBatPolicy.cloudSyncDebounceMs, 6500);

  // Charging restores standard mode
  updateOptimizerMetricsForTest({ batteryCharging: true });
  assert.equal(getOptimizationState().powerSaverActive, false);

  // 2G connection forces low-data/slow-network policy
  updateOptimizerMetricsForTest({ effectiveType: '2g', saveData: true });
  const slowPolicy = getOptimizationPolicy();
  assert.equal(slowPolicy.isSlowNetwork, true);
  assert.equal(slowPolicy.isVeryLowBandwidth, true);
  assert.equal(slowPolicy.translationConcurrency, 1);
  assert.equal(slowPolicy.searchNetworkTimeoutMs, 16000);

  resetOptimizerDefaults();
});

test('resourceOptimizer: coalesceRequest deduplicates concurrent identical requests into one call', async () => {
  let executions = 0;
  const factory = async () => {
    executions++;
    await new Promise((r) => setTimeout(r, 15));
    return { items: [1, 2, 3] };
  };

  const [a, b, c] = await Promise.all([
    coalesceRequest('search::kautilya::hi', factory),
    coalesceRequest('search::kautilya::hi', factory),
    coalesceRequest('search::kautilya::hi', factory),
  ]);

  assert.equal(executions, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);
});

test('offlineSyncQueue: coalesces offline mutations, skips duplicates, and replays cleanly on reconnect', async () => {
  const uid = 'test-user-offline-1';
  clearPendingSyncQueue(uid);
  clearSyncedDigestsForUser(uid);

  // Queue two updates for same book offline -> coalesced into 1 item
  const first = enqueueSyncTask({
    entityKey: `${uid}::progress::book-1`,
    kind: 'progress',
    userId: uid,
    payload: { bookId: 'book-1', chapterIndex: 0, sentenceIndex: 2, pageNumber: 1, percentage: 10 },
  });
  assert.equal(first.queued, true);
  assert.equal(first.deduplicated, false);

  const second = enqueueSyncTask({
    entityKey: `${uid}::progress::book-1`,
    kind: 'progress',
    userId: uid,
    payload: { bookId: 'book-1', chapterIndex: 0, sentenceIndex: 5, pageNumber: 2, percentage: 20 },
  });
  assert.equal(second.queued, true);
  assert.equal(getPendingSyncCount(uid), 1);

  // While offline, flush must do nothing and keep queue intact
  let uploadedPayloads: Array<{ chapterIndex: number; sentenceIndex: number }> = [];
  const offlineRes = await flushSyncQueue({
    userId: uid,
    isOnline: false,
    handlers: {
      progress: async (_u, p) => {
        uploadedPayloads.push(p as { chapterIndex: number; sentenceIndex: number });
      },
    },
  });
  assert.equal(offlineRes.synced, 0);
  assert.equal(offlineRes.remaining, 1);
  assert.equal(uploadedPayloads.length, 0);

  // Reconnect online -> flushes the coalesced final payload once
  const onlineRes = await flushSyncQueue({
    userId: uid,
    isOnline: true,
    handlers: {
      progress: async (_u, p) => {
        uploadedPayloads.push(p as { chapterIndex: number; sentenceIndex: number });
      },
    },
  });
  assert.equal(onlineRes.synced, 1);
  assert.equal(onlineRes.remaining, 0);
  assert.equal(uploadedPayloads.length, 1);
  assert.equal(uploadedPayloads[0].sentenceIndex, 5);

  // Identical payload re-enqueued -> skipped cleanly via digest check
  assert.equal(
    hasMatchingSyncedDigest(`${uid}::progress::book-1`, {
      bookId: 'book-1',
      chapterIndex: 0,
      sentenceIndex: 5,
      pageNumber: 2,
      percentage: 20,
    }),
    true
  );
  const dupEnqueue = enqueueSyncTask({
    entityKey: `${uid}::progress::book-1`,
    kind: 'progress',
    userId: uid,
    payload: { bookId: 'book-1', chapterIndex: 0, sentenceIndex: 5, pageNumber: 2, percentage: 20 },
  });
  assert.equal(dupEnqueue.queued, false);
  assert.equal(dupEnqueue.deduplicated, true);

  clearPendingSyncQueue(uid);
  clearSyncedDigestsForUser(uid);
});

test('httpCompression: compresses JSON payloads over threshold with Brotli/Gzip and skips binary proxy routes', () => {
  assert.equal(selectCompressionEncoding('gzip, deflate, br'), 'br');
  assert.equal(selectCompressionEncoding('gzip, deflate'), 'gzip');
  assert.equal(selectCompressionEncoding(''), null);
  assert.equal(isCompressibleContentType('application/json; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('application/x-ndjson'), false);

  const middleware = createHttpCompressionMiddleware(256);
  const headers: Record<string, string> = {};
  let endedPayload: unknown = null;

  const mockReq = {
    method: 'GET',
    path: '/api/world-search',
    headers: { 'accept-encoding': 'gzip, br' },
  } as unknown as Parameters<typeof middleware>[0];

  const mockRes = {
    headersSent: false,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    removeHeader(k: string) {
      delete headers[k.toLowerCase()];
    },
    json(body: unknown) {
      endedPayload = body;
      return this;
    },
    send(body: unknown) {
      endedPayload = body;
      return this;
    },
    end(chunk: unknown) {
      endedPayload = chunk;
      return this;
    },
  } as unknown as Parameters<typeof middleware>[1];

  middleware(mockReq, mockRes, () => {});
  const largePayload = {
    results: Array.from({ length: 20 }, (_, i) => ({
      id: `book-${i}`,
      title: `Sanskrit & Philosophy Volume ${i} Repeated Words for Compression`,
    })),
  };
  mockRes.json(largePayload);

  assert.equal(headers['content-encoding'], 'br');
  assert.ok(Buffer.isBuffer(endedPayload));
  const rawSize = Buffer.byteLength(JSON.stringify(largePayload));
  assert.ok((endedPayload as Buffer).byteLength < rawSize * 0.5);
});

test('downloadBufferWithResume: resumes mid-stream dropped PDF downloads using HTTP Range 206 without re-downloading prior bytes', async () => {
  const fullPayload = new TextEncoder().encode(`%PDF-1.4\n${'A'.repeat(240)}%%EOF`);
  const splitAt = 96;
  const requestedOffsets: number[] = [];

  const { buffer, resumedCount } = await downloadBufferWithResume({
    url: 'https://example.org/test-book.pdf',
    label: 'Test Book',
    expectPdf: true,
    maxRetries: 2,
    fetcher: async (offset) => {
      requestedOffsets.push(offset);
      if (offset === 0) {
        // First response drops midway after delivering `splitAt` bytes
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(fullPayload.slice(0, splitAt));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Length': String(fullPayload.byteLength),
            'Accept-Ranges': 'bytes',
          },
        });
      }

      // Second request MUST resume cleanly at exact offset `splitAt`
      assert.equal(offset, splitAt);
      const remainder = fullPayload.slice(offset);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(remainder);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${offset}-${fullPayload.byteLength - 1}/${fullPayload.byteLength}`,
          'Content-Length': String(remainder.byteLength),
        },
      });
    },
  });

  assert.deepEqual(requestedOffsets, [0, splitAt]);
  assert.equal(resumedCount, 1);
  assert.deepEqual(new Uint8Array(buffer), fullPayload);
});

test('MultiLayerCache: serves offline stale search entries when normal TTL expired', async () => {
  const memL2 = new Map<string, { data: { results: string[] }; expiresAt?: number }>();
  const cache = new MultiLayerCache<{ results: string[] }>({
    defaultTtlMs: 1000,
    l2: {
      get: async (k) => memL2.get(k) || null,
      set: async (k, data, expiresAt) => {
        memL2.set(k, { data, expiresAt });
      },
    },
  });

  // Insert already-expired L2 entry and clear L1 memory
  memL2.set('stale-query', {
    data: { results: ['Rigveda Samhita PDF'] },
    expiresAt: Date.now() - 60_000,
  });

  assert.equal(await cache.get('stale-query'), null);
  const offlineFallback = await cache.getOfflineStale('stale-query');
  assert.deepEqual(offlineFallback, { results: ['Rigveda Samhita PDF'] });
});

test('storageManager: clears only temporary caches while preserving books, progress, bookmarks, vocabulary, and voice prefs', async () => {
  const testBookId = 'storage-preserve-book-1';
  const pdfBlob = new Blob([new TextEncoder().encode(`%PDF-1.4\n${'X'.repeat(512)}`)], {
    type: 'application/pdf',
  });
  const book: BookRecord = {
    id: testBookId,
    title: 'Offline Student Primer',
    author: 'Test Scholar',
    language: 'en',
    category: 'Science',
    format: 'pdf',
    chapters: [
      {
        index: 0,
        title: 'Chapter 1',
        paragraphs: ['Offline reading preserves student battery and data cleanly.'],
        wordCount: 9,
      },
    ],
    rawPdfBlob: pdfBlob,
    totalWords: 9,
    createdAt: Date.now(),
  };

  await saveBook(book);
  await saveProgress({
    bookId: testBookId,
    chapterIndex: 0,
    sentenceIndex: 1,
    pageNumber: 3,
    percentage: 45,
    updatedAt: Date.now(),
  });
  await saveBookmark({
    id: 'bm-preserve-1',
    bookId: testBookId,
    bookTitle: book.title,
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    sentenceIndex: 0,
    excerpt: 'Student primer highlight',
    createdAt: Date.now(),
  });
  await saveVocabulary({
    id: 'voc-preserve-1',
    bookId: testBookId,
    word: 'resilience',
    translation: 'लचीलापन',
    sourceLang: 'en',
    targetLang: 'hi',
    bookTitle: book.title,
    contextSentence: 'Offline reading builds resilience for students.',
    mastered: false,
    createdAt: Date.now(),
  });
  await savePersistedVoiceProfilePrefs({
    personaId: 'meera',
    personaName: 'Meera',
    pitch: 1.0,
    rate: 1.1,
    volume: 0.9,
    studioCategory: 'teacher',
    studioTone: 'teacher',
    voiceMode: 'neural',
    selectedVoiceURI: '',
  });
  await putGenericIdbRecord(
    CACHE_STORES.SEARCH_CACHE,
    { key: 'temp-search-entry', data: { foo: 'bar' }, updatedAt: Date.now() },
    50
  );
  await putGenericIdbRecord(
    CACHE_STORES.OCR_CACHE,
    { key: 'temp-ocr-entry', data: { lines: ['a', 'b'] }, updatedAt: Date.now() },
    50
  );

  const before = await inspectStorageUsage();
  assert.ok(before.tempCacheEntries >= 2);
  assert.ok(before.booksPdfBytes >= 512);
  assert.equal(formatStorageBytes(1536), '1.5 KB');

  const cleared = await clearTemporaryAppCaches();
  assert.ok(cleared.clearedIdbEntries >= 2);

  const afterTempClear = await inspectStorageUsage();
  assert.equal(afterTempClear.tempCacheEntries, 0);

  // Original book, progress, bookmarks, vocabulary, AND voice prefs MUST remain intact!
  const books = await getAllBooks();
  assert.ok(books.some((b) => b.id === testBookId));
  const progress = await getAllProgress();
  assert.equal(progress[testBookId]?.pageNumber, 3);
  const bookmarks = await getAllBookmarks();
  assert.ok(bookmarks.some((bm) => bm.id === 'bm-preserve-1'));
  const vocab = await getAllVocabulary();
  assert.ok(vocab.some((v) => v.id === 'voc-preserve-1'));
  const voicePrefs = await loadPersistedVoiceProfilePrefs();
  assert.equal(voicePrefs?.personaId, 'meera');

  // Prune large PDF blob while preserving book chapters
  const pruned = await pruneBookPdfStorage(testBookId);
  assert.equal(pruned, true);
  const booksAfterPrune = await getAllBooks();
  const prunedBook = booksAfterPrune.find((b) => b.id === testBookId);
  assert.ok(prunedBook);
  assert.equal(prunedBook?.rawPdfBlob, undefined);
  assert.equal(prunedBook?.chapters[0].paragraphs[0], 'Offline reading preserves student battery and data cleanly.');
});
