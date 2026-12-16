import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SafeStorage, type StorageBackendLike } from '../src/services/safeStorage.ts';
import { sanitizeDownloadFilename, triggerBlobDownload } from '../src/utils/sandboxDownload.ts';
import {
  getPdfJsCdnWorkerUrls,
  getPdfJsVersion,
  isPdfWorkerError,
  resolveSelfContainedPdfWorkerUrl,
} from '../src/services/pdfConfig.ts';

test('SafeStorage automatically falls back to in-memory Map when browser storage throws SecurityError', () => {
  const throwingBackend: StorageBackendLike = {
    getItem() {
      const err = new Error('The operation is insecure.');
      err.name = 'SecurityError';
      throw err;
    },
    setItem() {
      const err = new Error('Storage access is denied.');
      err.name = 'SecurityError';
      throw err;
    },
    removeItem() {
      const err = new Error('Storage access is denied.');
      err.name = 'SecurityError';
      throw err;
    },
    clear() {
      const err = new Error('Storage access is denied.');
      err.name = 'SecurityError';
      throw err;
    },
    key() {
      return null;
    },
    length: 0,
  };

  const store = new SafeStorage('custom', throwingBackend);
  store.setItem('bhashabook_session', 'v1');
  assert.equal(store.isUsingFallback(), true);
  assert.equal(store.getItem('bhashabook_session'), 'v1');
  assert.equal(store.length, 1);
  assert.equal(store.key(0), 'bhashabook_session');

  store.setJson('prefs', { lang: 'hi', fontScale: 120 });
  assert.deepEqual(store.getJson('prefs', { lang: 'en', fontScale: 100 }), {
    lang: 'hi',
    fontScale: 120,
  });

  store.removeItem('bhashabook_session');
  assert.equal(store.getItem('bhashabook_session'), null);
  store.clear();
  assert.equal(store.length, 0);
});

test('SafeStorage survives QuotaExceededError by evicting cache keys and keeping values in memory', () => {
  const backing = new Map<string, string>([
    ['bhashabook_trans_cache_v1', 'large-stale-cache'],
  ]);
  let failOnce = true;

  const quotaBackend: StorageBackendLike = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => {
      if (failOnce) {
        failOnce = false;
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      backing.set(k, v);
    },
    removeItem: (k) => {
      backing.delete(k);
    },
    key: (i) => Array.from(backing.keys())[i] ?? null,
    get length() {
      return backing.size;
    },
  };

  const store = new SafeStorage('custom', quotaBackend);
  store.setItem('bhashabook_prefs', '{"darkMode":true}');
  assert.equal(backing.has('bhashabook_trans_cache_v1'), false);
  assert.equal(store.getItem('bhashabook_prefs'), '{"darkMode":true}');
});

test('triggerBlobDownload triggers hidden <a download> click via URL.createObjectURL without window.open', () => {
  assert.equal(sanitizeDownloadFilename('My: Book/Title?.pdf'), 'My- Book-Title-.pdf');

  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;

  const appended: unknown[] = [];
  const removed: unknown[] = [];
  const revokedUrls: string[] = [];
  let clickedAnchor: { href?: string; download?: string; rel?: string } | null = null;

  const fakeBody = {
    appendChild(el: unknown) {
      appended.push(el);
    },
    removeChild(el: unknown) {
      removed.push(el);
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      body: fakeBody,
      createElement(tag: string) {
        assert.equal(tag, 'a');
        const node = {
          href: '',
          download: '',
          rel: '',
          style: { display: '' },
          parentNode: fakeBody,
          click() {
            clickedAnchor = { href: node.href, download: node.download, rel: node.rel };
          },
        };
        return node;
      },
    },
  });

  URL.createObjectURL = () => 'blob:https://preview.local/test-pdf-123';
  URL.revokeObjectURL = (url: string) => {
    revokedUrls.push(url);
  };

  try {
    const ok = triggerBlobDownload(new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }), 'Sample:Book.pdf', 0);
    assert.equal(ok, true);
    assert.equal(appended.length, 1);
    assert.equal(removed.length, 1);
    assert.deepEqual(clickedAnchor, {
      href: 'blob:https://preview.local/test-pdf-123',
      download: 'Sample-Book.pdf',
      rel: 'noopener noreferrer',
    });
    // When revokeDelayMs is positive in browser, cleanup is deferred; when 0, skipped in unit test
    assert.equal(revokedUrls.length, 0);
  } finally {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }
});

test('pdfConfig resolves version-matched CDN fallback and self-contained inline Blob worker', async () => {
  const ver = getPdfJsVersion();
  const cdns = getPdfJsCdnWorkerUrls(ver);
  assert.ok(cdns.length >= 2);
  assert.ok(cdns.every((u) => u.includes(encodeURIComponent(ver))));

  assert.equal(isPdfWorkerError(new Error('Setting up fake worker failed: "Cannot load script".')), true);
  assert.equal(isPdfWorkerError(new Error('Invalid PDF structure')), false);

  const prevFetch = globalThis.fetch;
  const prevCreateObjectURL = URL.createObjectURL;
  const fetchedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    fetchedUrls.push(url);
    if (url.includes('jsdelivr')) {
      return new Response('/* pdfjs worker */\n' + 'self.onmessage = () => {};'.repeat(30), {
        status: 200,
        headers: { 'content-type': 'application/javascript' },
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  URL.createObjectURL = (blob: Blob | MediaSource) => {
    assert.ok(blob instanceof Blob);
    assert.equal(blob.type, 'text/javascript');
    return 'blob:self-contained-pdf-worker';
  };

  try {
    const resolved = await resolveSelfContainedPdfWorkerUrl(true);
    assert.equal(resolved, 'blob:self-contained-pdf-worker');
    assert.ok(fetchedUrls.some((u) => u.includes('jsdelivr')));
  } finally {
    globalThis.fetch = prevFetch;
    URL.createObjectURL = prevCreateObjectURL;
  }
});

test('source codebase uses SafeStorage everywhere and avoids popup window.open calls', () => {
  const srcRoot = path.join(process.cwd(), 'src');
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...walk(full));
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  };

  const files = walk(srcRoot);
  for (const file of files) {
    const rel = path.relative(srcRoot, file);
    const content = fs.readFileSync(file, 'utf8');

    assert.equal(/\bwindow\.open\s*\(/.test(content), false, `Found disallowed window.open in ${rel}`);
    if (rel !== path.join('services', 'safeStorage.ts') && rel !== 'polyfills.ts') {
      assert.equal(
        /\bwindow\.localStorage\b/.test(content),
        false,
        `Found direct window.localStorage access outside safeStorage.ts in ${rel}`
      );
      assert.equal(
        /\bglobalThis\.localStorage\b/.test(content),
        false,
        `Found direct globalThis.localStorage access outside safeStorage.ts in ${rel}`
      );
    }
  }
});
