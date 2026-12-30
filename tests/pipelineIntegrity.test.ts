import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { handleWorkerRequest } from '../cloudflare/worker.ts';
import {
  fetchJsonWithCorsFallback,
  fetchTextWithCorsFallback,
} from '../src/services/libraryAdapters/httpClient.ts';
import { DEFAULT_CLOUDFLARE_WORKER_URL } from '../src/services/platformConfig.ts';

function createWorkerEnv(overrides: Record<string, unknown> = {}) {
  return {
    APP_NAME: 'Bhasha Library',
    ...overrides,
  };
}

test('WelcomeView bundles hero and audiobook images via static ES imports (no unbundled /src/assets/ paths)', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/WelcomeView.tsx'),
    'utf8'
  );
  assert.doesNotMatch(src, /src="\/src\/assets\/images\//);
  assert.match(src, /import\s+welcomeHeroImg\s+from\s+['"]\.\.\/assets\/images\//);
  assert.match(src, /import\s+welcomeAudiobookImg\s+from\s+['"]\.\.\/assets\/images\//);
});

test('firebaseSync respects firestore.rules create/update immutability in syncLibraryBookToCloud and upsertCloudStoreBook', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/services/firebaseSync.ts'),
    'utf8'
  );
  assert.match(src, /syncLibraryBookToCloud[\s\S]*existing\.exists\(\)[\s\S]*updateDoc\([\s\S]*createdAt:\s*serverTimestamp\(\)/);
  const upsertSlice = src.slice(src.indexOf('export async function upsertCloudStoreBook'));
  const updateBranch = upsertSlice.slice(0, upsertSlice.indexOf('deleteCloudStoreBook'));
  assert.ok(updateBranch.includes('const mutablePayload'));
  assert.ok(!updateBranch.includes('id: safeId,\n      ownerId: user.uid,\n      title'));
});

test('Cloudflare Worker /api/verifySubscription issues 64-hex proofToken and validates Razorpay HMAC when configured', async () => {
  const env = createWorkerEnv({
    SUBSCRIPTION_SIGNING_SECRET: 'edge-test-signing-secret',
    RAZORPAY_KEY_SECRET: 'rzp-test-secret',
  });

  // Invalid plan returns 400
  const badPlanRes = await handleWorkerRequest(
    new Request('https://bhasha-library.bhashalibrary.workers.dev/api/verifySubscription', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'invalid', method: 'upi' }),
    }),
    env
  );
  assert.equal(badPlanRes.status, 400);

  // Bad Razorpay signature returns 403
  const badSigRes = await handleWorkerRequest(
    new Request('https://bhasha-library.bhashalibrary.workers.dev/api/verifySubscription', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        plan: 'monthly',
        method: 'razorpay',
        paymentRef: 'pay_12345',
        razorpayOrderId: 'order_12345',
        razorpaySignature: '0000',
      }),
    }),
    env
  );
  assert.equal(badSigRes.status, 403);

  // Valid Razorpay HMAC succeeds
  const validSig = crypto
    .createHmac('sha256', 'rzp-test-secret')
    .update('order_12345|pay_12345')
    .digest('hex');
  const okRes = await handleWorkerRequest(
    new Request('https://bhasha-library.bhashalibrary.workers.dev/api/verifySubscription', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        plan: 'yearly',
        method: 'razorpay',
        paymentRef: 'pay_12345',
        razorpayOrderId: 'order_12345',
        razorpaySignature: validSig,
      }),
    }),
    env
  );
  assert.equal(okRes.status, 200);
  const json = (await okRes.json()) as {
    verified: boolean;
    plan: string;
    paymentRef: string;
    proofToken: string;
    verifiedAt: number;
  };
  assert.equal(json.verified, true);
  assert.equal(json.plan, 'yearly');
  assert.equal(json.paymentRef, 'pay_12345');
  assert.match(json.proofToken, /^[a-f0-9]{64}$/);
  assert.ok(json.verifiedAt > 0);
});

test('Cloudflare Worker /api/literary-rewrite and /api/ocr-layout match exact frontend response schemas', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    assert.ok(!url.includes('gemini-2.5-flash'), `Must not use retired gemini-2.5-flash: ${url}`);
    const reqBody = JSON.parse(String(init?.body || '{}')) as {
      contents?: Array<{ parts?: Array<{ text?: string }> }>;
    };
    const promptText = JSON.stringify(reqBody);
    if (promptText.includes('Source language hint') && promptText.includes('Original text')) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n{"analysis":{"tone":"Poetic","sentenceStructure":"Periodic","emotionalDepth":"Deep","authorVoice":"Lyrical","cadenceNotes":"Calm"},"rewrittenText":"जहाँ मन निर्भय हो।"}\n```',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '```json\n{"blocks":[{"bbox":[100,80,220,900],"text":"Hello world","translatedText":"नमस्ते दुनिया"}]}\n```',
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const env = createWorkerEnv({ GEMINI_API_KEY: 'test-gemini-key' });

    const litRes = await handleWorkerRequest(
      new Request('https://bhasha-library.bhashalibrary.workers.dev/api/literary-rewrite', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: 'Where the mind is without fear.',
          sourceLang: 'en',
          targetLang: 'hi',
        }),
      }),
      env
    );
    assert.equal(litRes.status, 200);
    const litJson = (await litRes.json()) as {
      analysis: { tone: string; sentenceStructure: string; emotionalDepth: string; authorVoice: string; cadenceNotes: string };
      rewrittenText: string;
      sourceLang: string;
      targetLang: string;
    };
    assert.equal(litJson.analysis.tone, 'Poetic');
    assert.equal(litJson.rewrittenText, 'जहाँ मन निर्भय हो।');
    assert.equal(litJson.targetLang, 'hi');

    const ocrRes = await handleWorkerRequest(
      new Request('https://bhasha-library.bhashalibrary.workers.dev/api/ocr-layout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          imageBase64: 'dGVzdA==',
          mimeType: 'image/jpeg',
          targetLang: 'hi',
          sourceLang: 'en',
          mode: 'free',
        }),
      }),
      env
    );
    assert.equal(ocrRes.status, 200);
    const ocrJson = (await ocrRes.json()) as {
      blocks: Array<{ ymin: number; xmin: number; ymax: number; xmax: number; text: string; translatedText: string }>;
    };
    assert.equal(ocrJson.blocks.length, 1);
    assert.deepEqual(ocrJson.blocks[0], {
      ymin: 100,
      xmin: 80,
      ymax: 220,
      xmax: 900,
      text: 'Hello world',
      translatedText: 'नमस्ते दुनिया',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Worker /api/tts splits long text > 200 chars into multiple upstream audio chunks without truncation', async () => {
  const originalFetch = globalThis.fetch;
  const requestedSegments: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    requestedSegments.push(u.searchParams.get('q') || '');
    const fakeMp3 = new Uint8Array(120).fill(0xaa);
    return new Response(fakeMp3, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    });
  }) as typeof fetch;

  try {
    const env = createWorkerEnv();
    const longText =
      'First complete sentence of reasonable reading length for testing audio synthesis concatenation. Second complete sentence ensuring total length far exceeds the old 195-character hard slice limit and gets spoken completely.';
    const res = await handleWorkerRequest(
      new Request('https://bhasha-library.bhashalibrary.workers.dev/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tl: 'en', q: longText, voice: 'warm-scholar' }),
      }),
      env
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-tts-voice'), 'warm-scholar');
    assert.ok(requestedSegments.length >= 2, 'Long TTS text should be split into >= 2 segments');
    const rejoined = requestedSegments.join(' ');
    assert.ok(rejoined.includes('spoken completely'), 'End of sentence must not be truncated');
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.equal(bytes.byteLength, requestedSegments.length * 120);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Worker /api/book-cover rejects blank tiny placeholders and returns 404 on miss', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(new Uint8Array(43), {
      status: 200,
      headers: { 'content-type': 'image/gif' },
    })) as typeof fetch;

  try {
    const env = createWorkerEnv();
    const res = await handleWorkerRequest(
      new Request(
        'https://bhasha-library.bhashalibrary.workers.dev/api/book-cover?url=https%3A%2F%2Fcovers.openlibrary.org%2Fb%2Fid%2F999-L.jpg'
      ),
      env
    );
    assert.equal(res.status, 404);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('httpClient text & JSON CORS fallbacks fail over to Cloudflare Worker when same-origin /api/proxy-book serves SPA HTML', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    location: { origin: 'https://pages.example.dev', hostname: 'pages.example.dev' },
  };
  const attemptedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    attemptedUrls.push(url);
    if (url.startsWith(`${DEFAULT_CLOUDFLARE_WORKER_URL}/api/proxy-book`)) {
      return new Response(JSON.stringify({ ok: true, source: 'edge' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.startsWith('/api/proxy-book')) {
      return new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    throw new Error('CORS blocked');
  }) as typeof fetch;

  try {
    const textOut = await fetchTextWithCorsFallback('https://example.org/feed.xml', 4000);
    assert.match(textOut, /"source":"edge"/);
    assert.ok(
      attemptedUrls.some((u) => u.startsWith(`${DEFAULT_CLOUDFLARE_WORKER_URL}/api/proxy-book`))
    );

    const jsonOut = await fetchJsonWithCorsFallback<{ ok: boolean; source: string }>(
      'https://example.org/book.json',
      4000
    );
    assert.equal(jsonOut.ok, true);
    assert.equal(jsonOut.source, 'edge');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
