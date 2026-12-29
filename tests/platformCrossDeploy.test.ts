import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CLOUDFLARE_WORKER_URL,
  fetchApiWithFallback,
  getConfiguredApiBaseUrl,
  isHtmlFallbackResponse,
  markSameOriginApiUnavailable,
  resetPlatformConfigStateForTests,
  resolveApiUrl,
} from '../src/services/platformConfig.ts';

const ROOT = process.cwd();

function readRootFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('platformConfig resolves relative paths locally/on Workers and points static mirrors to bhasha-library Workers edge', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;

  try {
    resetPlatformConfigStateForTests();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { hostname: 'localhost', origin: 'http://localhost:3000' } },
    });
    assert.equal(getConfiguredApiBaseUrl(), '');
    assert.equal(resolveApiUrl('/api/world-search?q=gita'), '/api/world-search?q=gita');

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          hostname: 'bhasha-library.bhashalibrary.workers.dev',
          origin: DEFAULT_CLOUDFLARE_WORKER_URL,
        },
      },
    });
    assert.equal(getConfiguredApiBaseUrl(), '');
    assert.equal(resolveApiUrl('/api/world-search?q=gita'), '/api/world-search?q=gita');

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          hostname: 'example-user.github.io',
          origin: 'https://example-user.github.io',
        },
      },
    });
    assert.equal(getConfiguredApiBaseUrl(), DEFAULT_CLOUDFLARE_WORKER_URL);
    assert.equal(
      resolveApiUrl('/api/world-search?q=gita'),
      `${DEFAULT_CLOUDFLARE_WORKER_URL}/api/world-search?q=gita`
    );

    // Unknown custom domain returning SPA HTML fallback switches automatically to Workers edge
    resetPlatformConfigStateForTests();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          hostname: 'custom-mirror.example.com',
          origin: 'https://custom-mirror.example.com',
        },
      },
    });
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.startsWith('/api/')) {
        return new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const recovered = await fetchApiWithFallback('/api/health');
    assert.equal(recovered.status, 200);
    assert.equal(isHtmlFallbackResponse(recovered), false);
    assert.deepEqual(fetchedUrls, ['/api/health', `${DEFAULT_CLOUDFLARE_WORKER_URL}/api/health`]);
    assert.equal(getConfiguredApiBaseUrl(), DEFAULT_CLOUDFLARE_WORKER_URL);

    resetPlatformConfigStateForTests();
    markSameOriginApiUnavailable();
    assert.equal(getConfiguredApiBaseUrl(), DEFAULT_CLOUDFLARE_WORKER_URL);
  } finally {
    resetPlatformConfigStateForTests();
    globalThis.fetch = originalFetch;
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    }
  }
});

test('All deployment targets stay synced to cloudflare/worker.ts and bhasha-library.bhashalibrary.workers.dev', () => {
  const wrangler = readRootFile('wrangler.jsonc');
  assert.match(wrangler, /"name"\s*:\s*"bhasha-library"/);
  assert.match(wrangler, /"account_id"\s*:\s*"a8e2c02cae9241f215dce6b24d2e6aeb"/);
  assert.match(wrangler, /"main"\s*:\s*"cloudflare\/worker\.ts"/);
  assert.match(wrangler, /"run_worker_first"[\s\S]*"\/api\/\*"/);

  assert.equal(
    fs.existsSync(path.join(ROOT, '.github/workflows')),
    false,
    '.github/workflows must not exist so AI Studio GitHub Sync succeeds without extra workflow permissions'
  );

  const cfWorkflow = readRootFile('deploy/github-workflows/deploy-cloudflare.yml');
  assert.match(cfWorkflow, /wrangler-action/);
  assert.match(cfWorkflow, /npm run build/);

  const pagesWorkflow = readRootFile('deploy/github-workflows/deploy-pages.yml');
  assert.match(pagesWorkflow, /https:\/\/bhasha-library\.bhashalibrary\.workers\.dev/);

  const vercelJson = readRootFile('vercel.json');
  assert.match(vercelJson, /https:\/\/bhasha-library\.bhashalibrary\.workers\.dev\/api\/\$1/);

  const netlifyToml = readRootFile('netlify.toml');
  assert.match(netlifyToml, /https:\/\/bhasha-library\.bhashalibrary\.workers\.dev\/api\/:splat/);

  assert.equal(
    fs.existsSync(path.join(ROOT, 'public/_redirects')),
    false,
    'public/_redirects must not exist because Cloudflare Workers Assets rejects external 200 proxy rules'
  );
  assert.equal(
    fs.existsSync(path.join(ROOT, 'package-lock.json')),
    true,
    'package-lock.json must exist so Cloudflare Workers Builds npm ci succeeds cleanly'
  );

  const headers = readRootFile('public/_headers');
  assert.match(headers, /\/pdfjs\/\*/);
});
