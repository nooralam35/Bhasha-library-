import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkerRequest } from '../cloudflare/worker.ts';

function createMockEnv(assetsHandler?: (req: Request) => Promise<Response> | Response) {
  return {
    APP_NAME: 'Bhasha Library',
    ASSETS: {
      fetch: async (req: Request) =>
        assetsHandler
          ? await assetsHandler(req)
          : new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            }),
    },
  };
}

test('Cloudflare Worker serves /api/health JSON with CORS headers and delegates SPA routes to ASSETS', async () => {
  let assetCalledFor = '';
  const env = createMockEnv((req) => {
    assetCalledFor = new URL(req.url).pathname;
    return new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  });

  const healthRes = await handleWorkerRequest(
    new Request('https://bhasha-library.bhashalibrary.workers.dev/api/health'),
    env
  );
  assert.equal(healthRes.status, 200);
  assert.match(healthRes.headers.get('content-type') || '', /application\/json/i);
  assert.equal(healthRes.headers.get('access-control-allow-origin'), '*');
  const healthJson = (await healthRes.json()) as { ok: boolean; service: string };
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, 'bhasha-library-edge');

  const optionsRes = await handleWorkerRequest(
    new Request('https://bhasha-library.bhashalibrary.workers.dev/api/world-search', {
      method: 'OPTIONS',
    }),
    env
  );
  assert.equal(optionsRes.status, 204);
  assert.equal(optionsRes.headers.get('access-control-allow-origin'), '*');

  const spaRes = await handleWorkerRequest(
    new Request('https://bhasha-library.bhashalibrary.workers.dev/'),
    env
  );
  assert.equal(spaRes.status, 200);
  assert.equal(assetCalledFor, '/');
  assert.match(spaRes.headers.get('content-type') || '', /text\/html/i);
});

test('Cloudflare Worker /api/world-search returns JSON and NDJSON streams instead of SPA HTML', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('archive.org/advancedsearch.php')) {
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              {
                identifier: 'godan_premchand_sample',
                title: 'Godan',
                creator: 'Munshi Premchand',
                language: 'hin',
                downloads: 4200,
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (u.includes('gutendex.com/books')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 501,
              title: 'Godaan Stories',
              authors: [{ name: 'Premchand' }],
              languages: ['en'],
              download_count: 850,
              formats: { 'application/epub+zip': 'https://www.gutenberg.org/ebooks/501.epub.images' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (u.includes('openlibrary.org/search.json')) {
      return new Response(JSON.stringify({ docs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ docs: [], results: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const env = createMockEnv();
    const res = await handleWorkerRequest(
      new Request('https://bhasha-library.bhashalibrary.workers.dev/api/world-search?q=premchand'),
      env
    );
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    const data = (await res.json()) as { results: Array<{ title: string }> };
    assert.ok(Array.isArray(data.results));
    assert.ok(data.results.some((b) => /godan/i.test(b.title)));

    const streamRes = await handleWorkerRequest(
      new Request('https://bhasha-library.bhashalibrary.workers.dev/api/world-search?q=premchand&stream=1'),
      env
    );
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /application\/x-ndjson/i);
    const ndjson = await streamRes.text();
    const lines = ndjson.trim().split('\n').map((l) => JSON.parse(l) as { type: string });
    assert.ok(lines.some((l) => l.type === 'done'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Worker /api/proxy-book enforces SSRF rules, forwards 206 Range, and rejects HTML PDFs', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    const reqRange = new Headers(init?.headers).get('range');
    if (u.includes('valid.example.org/book.pdf')) {
      return new Response('%PDF-1.7\n%slice', {
        status: reqRange ? 206 : 200,
        headers: {
          'content-type': 'application/pdf',
          'accept-ranges': 'bytes',
          ...(reqRange ? { 'content-range': 'bytes 0-14/1024' } : {}),
          'content-length': '15',
        },
      });
    }
    if (u.includes('html.example.org/fake.pdf')) {
      return new Response('<!doctype html><html><body>Login required</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const env = createMockEnv();

    for (const ssrfUrl of [
      'http://127.0.0.1/secret',
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost:8787/internal',
    ]) {
      const blocked = await handleWorkerRequest(
        new Request(
          `https://bhasha-library.bhashalibrary.workers.dev/api/proxy-book?url=${encodeURIComponent(
            ssrfUrl
          )}`
        ),
        env
      );
      assert.equal(blocked.status, 403);
    }

    const partialRes = await handleWorkerRequest(
      new Request(
        `https://bhasha-library.bhashalibrary.workers.dev/api/proxy-book?url=${encodeURIComponent(
          'https://valid.example.org/book.pdf'
        )}&expect=pdf`,
        { headers: { Range: 'bytes=0-14' } }
      ),
      env
    );
    assert.equal(partialRes.status, 206);
    assert.equal(partialRes.headers.get('content-range'), 'bytes 0-14/1024');
    assert.equal(await partialRes.text(), '%PDF-1.7\n%slice');

    const htmlRejected = await handleWorkerRequest(
      new Request(
        `https://bhasha-library.bhashalibrary.workers.dev/api/proxy-book?url=${encodeURIComponent(
          'https://html.example.org/fake.pdf'
        )}&expect=pdf`
      ),
      env
    );
    assert.equal(htmlRejected.status, 502);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Worker /api/translate returns GTX array format expected by frontend translators', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify([[['नमस्ते', 'Hello', null, null, 1]]]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;

  try {
    const env = createMockEnv();
    const res = await handleWorkerRequest(
      new Request('https://bhasha-library.bhashalibrary.workers.dev/api/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sl: 'en', tl: 'hi', q: 'Hello' }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as [[string, string][]];
    assert.equal(json[0][0][0], 'नमस्ते');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Worker forwards IA workable mirror PDFs in alternatePdfs and preserves arXiv slash IDs', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (u.includes('archive.org/metadata/sample_scan_item')) {
      return new Response(
        JSON.stringify({
          d1: 'ia800100.us.archive.org',
          dir: '/10/items/sample_scan_item',
          alternate_locations: {
            workable: [{ server: 'dn790001.ca.archive.org', dir: '/0/items/sample_scan_item' }],
          },
          metadata: { imagecount: 12 },
          files: [{ name: 'sample_scan.pdf', format: 'Image Container PDF', size: '120000' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (method === 'HEAD' || u.includes('sample_scan.pdf')) {
      return new Response('%PDF-1.4\n', {
        status: 206,
        headers: { 'content-type': 'application/pdf', 'content-length': '120000' },
      });
    }
    if (u.includes('export.arxiv.org/api/query')) {
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>http://arxiv.org/abs/physics/0601001v1</id>
            <published>2006-01-01T00:00:00Z</published>
            <title>Sample Physics Paper</title>
            <summary>Test abstract</summary>
            <author><name>A. Researcher</name></author>
          </entry>
        </feed>`,
        { status: 200, headers: { 'content-type': 'application/atom+xml' } }
      );
    }
    return new Response(JSON.stringify({ docs: [], results: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const env = createMockEnv();
    const resolveRes = await handleWorkerRequest(
      new Request(
        'https://bhasha-library.bhashalibrary.workers.dev/api/resolve-book-formats?ia=sample_scan_item'
      ),
      env
    );
    assert.equal(resolveRes.status, 200);
    const resolved = (await resolveRes.json()) as {
      pdf?: string;
      alternatePdfs?: string[];
    };
    assert.ok(resolved.pdf?.includes('sample_scan.pdf'));
    assert.ok(
      resolved.alternatePdfs?.some((u) => u.includes('dn790001.ca.archive.org')),
      `Expected workable mirror in alternatePdfs, got ${JSON.stringify(resolved.alternatePdfs)}`
    );

    const arxivSearchRes = await handleWorkerRequest(
      new Request(
        'https://bhasha-library.bhashalibrary.workers.dev/api/world-search?q=physics'
      ),
      env
    );
    assert.equal(arxivSearchRes.status, 200);
    const searchJson = (await arxivSearchRes.json()) as {
      results: Array<{ id: string; formats?: { pdf?: string } }>;
    };
    const arxivItem = searchJson.results.find((r) => r.id.startsWith('arxiv-'));
    assert.equal(arxivItem?.formats?.pdf, 'https://arxiv.org/pdf/physics/0601001v1.pdf');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
