import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/polyfills.ts';
import { createSafeId } from '../src/utils/id.ts';

test('polyfills provide ES2025/ES2026 Map/WeakMap/Promise/Uint8Array methods', () => {
  const m = new Map<string, number[]>();
  const first = (m as Map<string, number[]> & {
    getOrInsertComputed: (k: string, fn: (k: string) => number[]) => number[];
  }).getOrInsertComputed('a', () => [1, 2]);
  assert.deepEqual(first, [1, 2]);
  first.push(3);
  const second = (m as Map<string, number[]> & {
    getOrInsertComputed: (k: string, fn: (k: string) => number[]) => number[];
  }).getOrInsertComputed('a', () => [99]);
  assert.deepEqual(second, [1, 2, 3]);

  const bytes = new Uint8Array([72, 105, 33]);
  const b64 = (bytes as Uint8Array & { toBase64: () => string }).toBase64();
  assert.equal(b64, 'SGkh');
  const decoded = (Uint8Array as Uint8ArrayConstructor & { fromBase64: (s: string) => Uint8Array }).fromBase64(b64);
  assert.deepEqual(Array.from(decoded), [72, 105, 33]);

  const { promise, resolve } = (Promise as PromiseConstructor & {
    withResolvers: <T>() => { promise: Promise<T>; resolve: (v: T) => void; reject: (e?: unknown) => void };
  }).withResolvers<number>();
  resolve(42);
  return promise.then((val) => assert.equal(val, 42));
});

test('createSafeId works even when crypto.randomUUID throws SecurityError', () => {
  const originalCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      randomUUID() {
        throw new Error('Blocked');
      },
    },
  });

  try {
    const a = createSafeId('book');
    const b = createSafeId('book');
    assert.ok(a.startsWith('book-'));
    assert.ok(b.startsWith('book-'));
    assert.notEqual(a, b);
  } finally {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: originalCrypto,
    });
  }
});

test('db.ts seeds and persists in memory when IndexedDB and localStorage throw SecurityError', async () => {
  const securityError = () => {
    const err = new Error('Storage access is denied in this sandboxed iframe');
    err.name = 'SecurityError';
    throw err;
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const mockWindow = {
    get localStorage() {
      return securityError();
    },
  };

  Object.defineProperty(globalThis, 'window', { configurable: true, value: mockWindow });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      return securityError();
    },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        return securityError();
      },
    },
  });

  try {
    const db = await import('../src/services/db.ts');
    await db.seedInitialBooksIfEmpty();

    const books = await db.getAllBooks();
    assert.ok(books.length >= 2, 'Expected starter books to be seeded in fallback memory');

    await db.saveProgress({
      bookId: books[0].id,
      chapterIndex: 1,
      sentenceIndex: 2,
      pageNumber: 2,
      percentage: 50,
      updatedAt: Date.now(),
    });
    const progMap = await db.getAllProgress();
    assert.equal(progMap[books[0].id]?.chapterIndex, 1);

    await db.saveBookmark({
      id: createSafeId('bm'),
      bookId: books[0].id,
      bookTitle: books[0].title,
      chapterIndex: 0,
      chapterTitle: books[0].chapters[0].title,
      sentenceIndex: 0,
      pageNumber: 1,
      excerpt: 'Test excerpt',
      createdAt: Date.now(),
    });
    const bms = await db.getAllBookmarks();
    assert.equal(bms.length, 1);

    await db.saveTranslatedCacheEntry(`${books[0].id}::0::hi`, books[0].id, ['नमस्ते']);
    const transCache = await db.getAllTranslatedCache();
    assert.deepEqual(transCache[`${books[0].id}::0::hi`], ['नमस्ते']);

    const backup = await db.exportBackupJson();
    assert.ok(backup.includes('BhashaBook'));
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLocalStorage });
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: prevIndexedDb });
  }
});

test('db.ts recovers within timeout when indexedDB.open hangs indefinitely in restricted iframes', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const memMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => memMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memMap.set(k, v);
    },
    removeItem: (k: string) => {
      memMap.delete(k);
    },
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockLocalStorage },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockLocalStorage,
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        // Never settles (simulates Chrome iframe hung IDB lock)
        return {};
      },
    },
  });

  try {
    const start = Date.now();
    const dbUrl = new URL(`../src/services/db.ts?hung=${Date.now()}`, import.meta.url).href;
    const db = await (import(dbUrl) as Promise<typeof import('../src/services/db.ts')>);
    await db.seedInitialBooksIfEmpty();
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 4500, `Expected IDB timeout fallback under 4.5s, got ${elapsed}ms`);

    const books = await db.getAllBooks();
    assert.ok(books.length >= 2, 'Expected starter books to be seeded in fallback memory after IDB timeout');
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLocalStorage });
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: prevIndexedDb });
  }
});

test('index.css uses 2D compositor-safe page turn animations without 3D perspective/rotateY over canvas', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const css = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');

  assert.equal(/perspective\s*:/.test(css), false, 'Avoid 3D perspective over <canvas> inside Chromium iframes');
  assert.equal(/rotateY\s*\(/.test(css), false, 'Avoid rotateY transforms over <canvas> inside Chromium iframes');
  assert.ok(css.includes('.bb-page-stage'));
  assert.ok(css.includes('bbPageTurnNext'));
  assert.ok(css.includes('bbPageTurnPrev'));
});

