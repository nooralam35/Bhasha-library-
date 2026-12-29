import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fetchWithSafeRedirects } from '../server/safeFetch';
import { shouldApplyIslamicHindiLexicon } from '../server/translationGuards';

test('fetchWithSafeRedirects validates every redirect hop and blocks SSRF targets', async () => {
  const originalFetch = globalThis.fetch;
  const validator = async (rawUrl: string): Promise<URL> => {
    const parsed = new URL(rawUrl);
    if (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '169.254.169.254'
    ) {
      throw new Error(`Blocked private host: ${parsed.hostname}`);
    }
    return parsed;
  };

  try {
    // 1. Blocks 302 redirect to loopback/cloud metadata BEFORE following
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
      if (url === 'https://public.example.org/book') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      return new Response('SECRET', { status: 200 });
    }) as typeof fetch;

    await assert.rejects(
      fetchWithSafeRedirects('https://public.example.org/book', {}, { validateUrl: validator }),
      /Blocked private host: 169\.254\.169\.254/
    );
    assert.deepEqual(fetchedUrls, ['https://public.example.org/book']);

    // 2. Follows safe multi-hop redirects and strips Authorization across origins
    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      seenHeaders.push({ url, auth: headers.get('authorization') });
      if (url === 'https://origin-a.example.org/start') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://origin-b.example.org/final.pdf' },
        });
      }
      return new Response('OK', { status: 200 });
    }) as typeof fetch;

    const okRes = await fetchWithSafeRedirects(
      'https://origin-a.example.org/start',
      { headers: { Authorization: 'Bearer secret-token' } },
      { validateUrl: validator }
    );
    assert.equal(okRes.finalUrl, 'https://origin-b.example.org/final.pdf');
    assert.equal(await okRes.response.text(), 'OK');
    assert.equal(seenHeaders[0].auth, 'Bearer secret-token');
    assert.equal(seenHeaders[1].auth, null);

    // 3. Rejects excessive redirect loops
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { Location: 'https://loop.example.org/next' },
      })) as typeof fetch;

    await assert.rejects(
      fetchWithSafeRedirects(
        'https://loop.example.org/start',
        {},
        { validateUrl: validator, maxRedirects: 2 }
      ),
      /Exceeded maximum redirect limit/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('shouldApplyIslamicHindiLexicon applies only to Arabic/Urdu/Persian or Islamic source text', () => {
  assert.equal(shouldApplyIslamicHindiLexicon('en', 'Hello world'), false);
  assert.equal(
    shouldApplyIslamicHindiLexicon('en', 'Welcome to the science and literature library.'),
    false
  );
  assert.equal(shouldApplyIslamicHindiLexicon('hi', 'नमस्ते दुनिया'), false);

  assert.equal(shouldApplyIslamicHindiLexicon('ar', 'مرحبا'), true);
  assert.equal(shouldApplyIslamicHindiLexicon('ur', 'کتاب'), true);
  assert.equal(shouldApplyIslamicHindiLexicon('fa', 'سلام'), true);
  assert.equal(shouldApplyIslamicHindiLexicon('auto', 'بسم الله الرحمن الرحيم'), true);
  assert.equal(
    shouldApplyIslamicHindiLexicon('en', 'Explanation of Surah Al-Fatiha and Salah'),
    true
  );
});

test('ReaderView keeps all React hooks unconditionally before early returns and uses unique PDF page keys', () => {
  const readerSource = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ReaderView.tsx'),
    'utf-8'
  );
  const earlyReturnIdx = readerSource.indexOf("if ((!book || !chapter) && subTab !== 'converter')");
  assert.ok(earlyReturnIdx > 0, 'Expected ReaderView early return guard');

  const afterEarlyReturn = readerSource.slice(earlyReturnIdx);
  assert.equal(
    /\b(?:useState|useEffect|useMemo|useCallback|useRef|useContext)\s*\(/.test(afterEarlyReturn),
    false,
    'Found React hook invocation after an early return inside ReaderView'
  );
  assert.ok(
    readerSource.includes('key={`${book.id}-${pgNum}`}'),
    'Expected unique key per visible PDF page'
  );
});

test('firebase client connection check does not probe rules-denied /test/connection path', () => {
  const fbSource = fs.readFileSync(path.join(process.cwd(), 'src/firebase.ts'), 'utf-8');
  assert.equal(fbSource.includes("doc(db, 'test', 'connection')"), false);
  assert.ok(fbSource.includes("doc(db, 'books_catalog', '_healthcheck')"));
});
