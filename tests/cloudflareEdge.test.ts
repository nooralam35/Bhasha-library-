import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import worker, { type CloudflareWorkerEnv } from '../cloudflare/worker.ts';

function createMockEnv(overrides?: Partial<CloudflareWorkerEnv>): CloudflareWorkerEnv {
  return {
    ASSETS: {
      fetch: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/ads.txt')) {
          return new Response('google.com, pub-1854091458611995, DIRECT, f08c47fec0942fa0\n', {
            status: 200,
          });
        }
        return new Response('<!doctype html><html><body>BhashaLibrary</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
    WORKFLOW_NAME: 'book-publishing-workflow',
    CORS_ORIGIN: 'https://bhashalibrary.pages.dev, https://*.workers.dev',
    ...overrides,
  };
}

const dummyCtx = {
  waitUntil: () => {},
};

test('Cloudflare Worker serves /api/health, CORS preflight, and Permissions-Policy on SPA assets', async () => {
  const env = createMockEnv();

  const healthRes = await worker.fetch(
    new Request('https://bhashalibrary-ai.workers.dev/api/health', {
      headers: { Origin: 'https://bhashalibrary.pages.dev' },
    }),
    env,
    dummyCtx
  );
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('Access-Control-Allow-Origin'), 'https://bhashalibrary.pages.dev');
  const healthJson = (await healthRes.json()) as {
    ok: boolean;
    runtime: string;
    capabilities: { edgeProxy: boolean };
  };
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.runtime, 'cloudflare-worker');
  assert.equal(healthJson.capabilities.edgeProxy, true);

  const preflightRes = await worker.fetch(
    new Request('https://bhashalibrary-ai.workers.dev/api/translate', {
      method: 'OPTIONS',
      headers: { Origin: 'https://preview.bhasha.workers.dev' },
    }),
    env,
    dummyCtx
  );
  assert.equal(preflightRes.status, 204);
  assert.equal(
    preflightRes.headers.get('Access-Control-Allow-Origin'),
    'https://preview.bhasha.workers.dev'
  );

  const adsRes = await worker.fetch(
    new Request('https://bhashalibrary-ai.workers.dev/ads.txt'),
    env,
    dummyCtx
  );
  assert.equal(adsRes.status, 200);
  assert.match(adsRes.headers.get('Content-Type') || '', /text\/plain/i);
  assert.match(adsRes.headers.get('Permissions-Policy') || '', /identity-credentials-get/);
});

test('Cloudflare Worker blocks private/metadata SSRF targets and verifies HMAC workflow & Pro endpoints', async () => {
  const env = createMockEnv({
    WORKFLOW_WEBHOOK_SECRET: 'cf-webhook-secret-123',
    SUBSCRIPTION_SIGNING_SECRET: 'cf-sub-secret-456',
  });

  // SSRF checks on /api/proxy-book
  for (const badTarget of [
    'http://127.0.0.1:8080/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.10/admin',
    'file:///etc/passwd',
  ]) {
    const blockedRes = await worker.fetch(
      new Request(
        `https://bhashalibrary-ai.workers.dev/api/proxy-book?url=${encodeURIComponent(badTarget)}`
      ),
      env,
      dummyCtx
    );
    assert.equal(blockedRes.status, 400);
  }

  // Pro subscription edge verification
  const subRes = await worker.fetch(
    new Request('https://bhashalibrary-ai.workers.dev/api/verifySubscription', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', method: 'upi', paymentRef: 'UPI-TEST-99' }),
    }),
    env,
    dummyCtx
  );
  assert.equal(subRes.status, 200);
  const subData = (await subRes.json()) as { verified: boolean; proofToken: string };
  assert.equal(subData.verified, true);
  assert.match(subData.proofToken, /^[a-f0-9]{64}$/);

  // Workflow webhook HMAC verification
  const payloadStr = JSON.stringify({ id: 'ncert_class_10_science' });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac('sha256', 'cf-webhook-secret-123')
    .update(`${ts}.${payloadStr}`)
    .digest('hex');

  const okHook = await worker.fetch(
    new Request('https://bhashalibrary-ai.workers.dev/api/workflows/publish-book', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-workflow-signature': `sha256=${sig}`,
        'x-workflow-timestamp': ts,
      },
      body: payloadStr,
    }),
    env,
    dummyCtx
  );
  assert.equal(okHook.status, 202);

  const badHook = await worker.fetch(
    new Request('https://bhashalibrary-ai.workers.dev/api/workflows/publish-book', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-workflow-signature': `sha256=${'0'.repeat(64)}`,
      },
      body: payloadStr,
    }),
    env,
    dummyCtx
  );
  assert.equal(badHook.status, 403);
});

test('wrangler.jsonc, Cloudflare Pages headers/redirects, deploy workflow, and Firebase CORS allowlist are configured', () => {
  const root = process.cwd();
  const wrangler = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));
  assert.equal(wrangler.main, 'cloudflare/worker.ts');
  assert.equal(wrangler.assets.directory, './dist');
  assert.equal(wrangler.assets.not_found_handling, 'single-page-application');

  const headersFile = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');
  assert.ok(headersFile.includes('identity-credentials-get'));
  assert.ok(headersFile.includes('/pdfjs/wasm/*'));

  const redirectsFile = fs.readFileSync(path.join(root, 'public/_redirects'), 'utf8');
  assert.ok(redirectsFile.includes('/* /index.html 200'));

  const cfWorkflow = fs.readFileSync(
    path.join(root, 'deploy/github-workflows/deploy-cloudflare.yml'),
    'utf8'
  );
  assert.ok(cfWorkflow.includes('cloudflare/wrangler-action@v3'));

  const fbFunctions = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
  assert.ok(fbFunctions.includes('.pages.dev'));
  assert.ok(fbFunctions.includes('.workers.dev'));
});
