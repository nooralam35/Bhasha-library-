import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KeyedActionLock } from '../src/utils/actionLock.ts';
import {
  DEFAULT_SESSION_PREFERENCES,
  loadLibrarySnapshot,
  loadProgressSnapshot,
  loadWorldFeedSnapshot,
  resolveResumeBookTarget,
  saveLibrarySnapshot,
  saveProgressSnapshot,
  saveWorldFeedSnapshot,
} from '../src/services/sessionStateStore.ts';
import type { BookRecord, ReadingProgress, WorldBookResult } from '../src/types.ts';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('KeyedActionLock prevents rapid double-clicks on same key while allowing concurrent distinct keys', async () => {
  const lock = new KeyedActionLock();
  let primaryRuns = 0;
  let secondaryRuns = 0;

  let resolveFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });

  const p1 = lock.runLocked('download:book-1', async () => {
    primaryRuns += 1;
    await firstGate;
    return 'first';
  });

  // Immediate rapid second click (<1ms) must be rejected synchronously
  const p2 = lock.runLocked('download:book-1', async () => {
    primaryRuns += 1;
    return 'duplicate';
  });

  // Independent key must still execute concurrently
  const p3 = lock.runLocked('download:book-2', async () => {
    secondaryRuns += 1;
    return 'second-book';
  });

  assert.equal(lock.isLocked('download:book-1'), true);
  assert.equal(lock.isAnyLocked(), true);

  const dupResult = await p2;
  assert.deepEqual(dupResult, { executed: false });

  const otherResult = await p3;
  assert.deepEqual(otherResult, { executed: true, value: 'second-book' });

  resolveFirst();
  const firstResult = await p1;
  assert.deepEqual(firstResult, { executed: true, value: 'first' });
  assert.equal(primaryRuns, 1);
  assert.equal(secondaryRuns, 1);
  assert.equal(lock.isLocked('download:book-1'), false);
});

test('KeyedActionLock releases lock on error and enforces cooldownMs', async () => {
  const lock = new KeyedActionLock();

  await assert.rejects(
    () =>
      lock.runLocked('save', async () => {
        throw new Error('disk failure');
      }),
    /disk failure/
  );
  assert.equal(lock.isLocked('save'), false);

  const okAfterError = await lock.runLocked(
    'save',
    async () => 'recovered',
    { cooldownMs: 80 }
  );
  assert.deepEqual(okAfterError, { executed: true, value: 'recovered' });
  assert.equal(lock.isLocked('save'), true);

  const duringCooldown = await lock.runLocked('save', async () => 'too-soon');
  assert.deepEqual(duringCooldown, { executed: false });

  await new Promise((r) => setTimeout(r, 100));
  const afterCooldown = await lock.runLocked('save', async () => 'allowed');
  assert.deepEqual(afterCooldown, { executed: true, value: 'allowed' });
});

test('Library snapshot strips heavy blobs, bounds size, and resumes instantly (<50ms)', () => {
  const storage = createMemoryStorage();
  const books: BookRecord[] = Array.from({ length: 30 }).map((_, idx) => ({
    id: `book-${idx}`,
    title: `Book Title ${idx}`,
    author: `Author ${idx}`,
    language: 'en',
    category: 'Classic',
    format: 'pdf',
    rawPdfBlob: new Blob([new Uint8Array(1024)]),
    coverBlob: new Blob([new Uint8Array(512)]),
    pageParagraphs: [['Heavy page paragraph text']],
    chapters: Array.from({ length: 5 }).map((__, chIdx) => ({
      index: chIdx,
      title: `Chapter ${chIdx + 1}`,
      paragraphs: ['Sample paragraph '.repeat(50)],
      wordCount: 100,
      startPage: chIdx + 1,
      endPage: chIdx + 1,
    })),
    totalWords: 500,
    totalPages: 120,
    createdAt: 1000 + idx,
  }));

  const t0 = performance.now();
  saveLibrarySnapshot(books, storage);
  const restored = loadLibrarySnapshot(storage);
  const progressMap: Record<string, ReadingProgress> = {
    'book-2': {
      bookId: 'book-2',
      chapterIndex: 3,
      sentenceIndex: 4,
      pageNumber: 42,
      percentage: 35,
      updatedAt: 5000,
    },
  };
  saveProgressSnapshot(progressMap, storage);
  const restoredProgress = loadProgressSnapshot(storage);
  const resume = resolveResumeBookTarget(
    restored,
    restoredProgress,
    {
      ...DEFAULT_SESSION_PREFERENCES,
      activeBookId: 'book-2',
      chapterIndex: 3,
      sentenceIndex: 4,
      pdfPage: 42,
      isTranslatedAudio: false,
      audioBookId: null,
      audioChapterIndex: 0,
      audioSentenceIndex: 0,
      audioPdfPage: 1,
      audioIsTranslated: false,
      audioTargetLang: 'hi',
      audioUpdatedAt: 0,
    },
    undefined,
    { initialBoot: true }
  );
  const elapsed = performance.now() - t0;

  assert.ok(elapsed < 50, `Expected instant snapshot roundtrip <50ms, got ${elapsed}ms`);
  assert.equal(restored.length, 24);
  assert.equal(restored[0].rawPdfBlob, undefined);
  assert.equal(restored[0].coverBlob, undefined);
  assert.equal(restored[0].pageParagraphs, undefined);
  assert.equal(restored[2].totalPages, 120);
  assert.equal(resume.book?.id, 'book-2');
  assert.equal(resume.pdfPage, 42);
  assert.equal(restoredProgress['book-2']?.pageNumber, 42);
});

test('World feed snapshot and progress snapshot tolerate storage quota/security errors safely', () => {
  const mem = createMemoryStorage();
  const sampleResult: WorldBookResult = {
    id: 'ia-test-1',
    sources: ['Internet Archive'],
    title: 'Gitanjali',
    author: 'Rabindranath Tagore',
    language: 'en',
    subjects: ['Poetry'],
    formats: { pdf: 'https://example.org/gitanjali.pdf' },
    downloadCount: 1200,
  };
  saveWorldFeedSnapshot(
    {
      results: [sampleResult],
      sourceCounts: { internet_archive: 1 },
      hasMore: true,
      page: 1,
    },
    mem
  );

  const loaded = loadWorldFeedSnapshot(mem);
  assert.ok(loaded);
  assert.equal(loaded.results.length, 1);
  assert.equal(loaded.results[0].title, 'Gitanjali');
  assert.equal(loaded.hasMore, true);

  const hostileStorage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };

  assert.doesNotThrow(() => saveLibrarySnapshot([], hostileStorage));
  assert.doesNotThrow(() => saveProgressSnapshot({}, hostileStorage));
  assert.doesNotThrow(() =>
    saveWorldFeedSnapshot(
      { results: loaded.results, sourceCounts: {}, hasMore: false, page: 1 },
      hostileStorage
    )
  );
  assert.deepEqual(loadLibrarySnapshot(hostileStorage), []);
  assert.deepEqual(loadProgressSnapshot(hostileStorage), {});
  assert.equal(loadWorldFeedSnapshot(hostileStorage), null);
});

test('App shell, skeletons, tactile button feedback, and action locks are wired across views', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  const css = read('src/index.css');
  assert.ok(css.includes('@keyframes bbSkeletonShimmer'));
  assert.ok(css.includes('.bb-skeleton'));
  assert.ok(css.includes('button:not(:disabled):active'));
  assert.ok(css.includes('touch-action: manipulation'));

  const appTsx = read('src/App.tsx');
  assert.ok(appTsx.includes('loadLibrarySnapshot'));
  assert.ok(appTsx.includes('loadProgressSnapshot'));
  assert.ok(appTsx.includes('reconcileAndUpgradeStoredBooksInBackground'));
  assert.ok(appTsx.includes('new KeyedActionLock()'));

  const dbTs = read('src/services/db.ts');
  assert.ok(dbTs.includes('export async function reconcileAndUpgradeStoredBooksInBackground'));

  const libraryTsx = read('src/components/LibraryView.tsx');
  assert.ok(libraryTsx.includes('bb-skeleton'));
  assert.ok(libraryTsx.includes('useAsyncActionLock'));

  const worldTsx = read('src/components/WorldBooksView.tsx');
  assert.ok(worldTsx.includes('loadWorldFeedSnapshot'));
  assert.ok(worldTsx.includes('isBackgroundRefreshing'));
  assert.ok(worldTsx.includes('bb-skeleton'));
  assert.ok(worldTsx.includes('useAsyncActionLock'));

  const readerTsx = read('src/components/ReaderView.tsx');
  assert.ok(readerTsx.includes('bb-skeleton'));

  const quranTsx = read('src/components/QuranView.tsx');
  assert.ok(quranTsx.includes('bb-skeleton'));
  assert.ok(quranTsx.includes('useAsyncActionLock'));

  const converterTsx = read('src/components/TextConverterView.tsx');
  assert.ok(converterTsx.includes('useAsyncActionLock'));

  const exportTsx = read('src/components/ExportPdfView.tsx');
  assert.ok(exportTsx.includes('KeyedActionLock'));

  const scanModalTsx = read('src/components/ScanCopyQuickModal.tsx');
  assert.ok(scanModalTsx.includes('useAsyncActionLock'));

  const saveModalTsx = read('src/components/SaveFileLanguageModal.tsx');
  assert.ok(saveModalTsx.includes('useAsyncActionLock'));
});
