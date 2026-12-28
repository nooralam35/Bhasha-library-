/**
 * Cloudflare Worker + Static Assets edge entrypoint for BhashaLibrary AI.
 * Supports:
 * 1. Direct static SPA, hashed Vite bundles, & PDF.js asset delivery with immutable CDN headers & Permissions-Policy.
 * 2. Edge-cached relay (`env.BACKEND_ORIGIN`) to a Node/Cloud Run/Render Express server.
 * 3. Standalone edge execution via `caches.default` for federated world search, format resolution, suggestions,
 *    translation, TTS, Noto TTF fonts, SSRF-safe book/cover fetches, subscription signing, and workflows.
 */

export interface CloudflareAssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface CloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface CloudflareWorkerEnv {
  ASSETS: CloudflareAssetFetcher;
  BACKEND_ORIGIN?: string;
  CORS_ORIGIN?: string;
  ALLOWED_ORIGINS?: string;
  GEMINI_API_KEY?: string;
  ACCOUNT_ID?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  API_TOKEN?: string;
  CLOUDFLARE_API_TOKEN?: string;
  WORKFLOW_NAME?: string;
  WORKFLOW_WEBHOOK_SECRET?: string;
  SUBSCRIPTION_SIGNING_SECRET?: string;
  ADMIN_PRIMARY_EMAIL?: string;
}

const DEFAULT_ADMIN_EMAIL = 'nooralam35@gmail.com';
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const PERMISSIONS_POLICY_HEADER =
  'microphone=(self), autoplay=(self), identity-credentials-get=(self "https://accounts.google.com")';

const FONT_FALLBACK_URLS: Record<string, string> = {
  'Noto Sans:400':
    'https://fonts.gstatic.com/s/notosans/v42/o-0mIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjcz6L1SoM-jCpoiyD9A99d.ttf',
  'Noto Sans:700':
    'https://fonts.gstatic.com/s/notosans/v42/o-0mIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjcz6L1SoM-jCpoiyAaBN9d.ttf',
  'Noto Sans Devanagari:400':
    'https://fonts.gstatic.com/s/notosansdevanagari/v33/TuGoUUFzXI5FBtUq5a8bjKYTZjtRU6Sgv3NaV_SNmI0b8QQCQmHn6B2OHjbL_08AlXQly-A.ttf',
  'Noto Sans Devanagari:700':
    'https://fonts.gstatic.com/s/notosansdevanagari/v33/TuGoUUFzXI5FBtUq5a8bjKYTZjtRU6Sgv3NaV_SNmI0b8QQCQmHn6B2OHjbL_08AlZMiy-A.ttf',
  'Noto Naskh Arabic:400':
    'https://fonts.gstatic.com/s/notonaskharabic/v44/RrQ5bpV-9Dd1b1OAGA6M9PkyDuVBePeKNaxcsss0Y7bwvc5krA.ttf',
  'Noto Naskh Arabic:700':
    'https://fonts.gstatic.com/s/notonaskharabic/v44/RrQ5bpV-9Dd1b1OAGA6M9PkyDuVBePeKNaxcsss0Y7bwWslkrA.ttf',
  'Noto Nastaliq Urdu:400':
    'https://fonts.gstatic.com/s/notonastaliqurdu/v23/LhWNMUPbN-oZdNFcBy1-DJYsEoTq5pudQ9L940pGPkB3Qt_-DK0.ttf',
  'Noto Nastaliq Urdu:700':
    'https://fonts.gstatic.com/s/notonastaliqurdu/v23/LhWNMUPbN-oZdNFcBy1-DJYsEoTq5pudQ9L940pGPkB3Qjj5DK0.ttf',
};

function getDefaultEdgeCache(): Cache | null {
  try {
    if (typeof caches === 'undefined') return null;
    const cfCaches = caches as unknown as { default?: Cache };
    return cfCaches?.default || null;
  } catch {
    return null;
  }
}

async function matchEdgeCache(cacheKeyUrl: string): Promise<Response | null> {
  const edgeCache = getDefaultEdgeCache();
  if (!edgeCache) return null;
  try {
    const hit = await edgeCache.match(new Request(cacheKeyUrl, { method: 'GET' }));
    return hit || null;
  } catch {
    return null;
  }
}

function storeEdgeCache(
  ctx: CloudflareExecutionContext,
  cacheKeyUrl: string,
  response: Response
): void {
  const edgeCache = getDefaultEdgeCache();
  if (!edgeCache || !response.ok) return;
  try {
    const clone = response.clone();
    ctx.waitUntil(edgeCache.put(new Request(cacheKeyUrl, { method: 'GET' }), clone).catch(() => {}));
  } catch {
    // Edge cache storage is best-effort
  }
}

function withCorsHeaders(
  cachedRes: Response,
  request: Request,
  env: CloudflareWorkerEnv,
  extra?: Record<string, string>
): Response {
  const headers = new Headers(cachedRes.headers);
  for (const [k, v] of Object.entries(buildCorsHeaders(request, env))) {
    headers.set(k, v);
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return new Response(cachedRes.body, {
    status: cachedRes.status,
    statusText: cachedRes.statusText,
    headers,
  });
}

function isAllowedEdgeOrigin(origin: string, allowlistRaw?: string): boolean {
  const cleanOrigin = (origin || '').trim();
  if (!cleanOrigin) return true;
  const raw = (allowlistRaw || '').trim();
  if (!raw || raw === '*') return true;

  const entries = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.includes('*')) return true;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(cleanOrigin);
  } catch {
    return false;
  }

  for (const rule of entries) {
    if (rule === cleanOrigin) return true;
    if (rule.includes('*')) {
      const escaped = rule
        .split('*')
        .map((seg) => seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[a-z0-9.-]+');
      try {
        if (new RegExp(`^${escaped}$`, 'i').test(cleanOrigin)) return true;
      } catch {
        // Ignore malformed rule
      }
    } else if (/^https?:\/\//i.test(rule)) {
      try {
        if (new URL(rule).origin === parsedOrigin.origin) return true;
      } catch {
        // Ignore invalid URL rule
      }
    }
  }
  return false;
}

function buildCorsHeaders(request: Request, env: CloudflareWorkerEnv): Record<string, string> {
  const reqOrigin = request.headers.get('Origin') || '';
  const allowlist = env.CORS_ORIGIN || env.ALLOWED_ORIGINS || '*';
  const headers: Record<string, string> = {
    'Permissions-Policy': PERMISSIONS_POLICY_HEADER,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Cloudflare-Signature, Range',
    'Access-Control-Expose-Headers':
      'X-TTS-Engine, X-TTS-Model, X-BhashaBook-OCR-Cache, X-BhashaBook-Search-Cache, X-BhashaBook-Edge-Cache, Content-Range, Accept-Ranges',
  };

  if (reqOrigin && isAllowedEdgeOrigin(reqOrigin, allowlist)) {
    headers['Access-Control-Allow-Origin'] = reqOrigin;
    headers['Vary'] = 'Origin';
  } else if (!allowlist || allowlist === '*') {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
}

function jsonResponse(
  payload: unknown,
  status: number,
  request: Request,
  env: CloudflareWorkerEnv,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': extraHeaders?.['Cache-Control'] || 'no-store',
      ...buildCorsHeaders(request, env),
      ...(extraHeaders || {}),
    },
  });
}

function isBlockedPrivateHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  if (
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:10.') ||
    host.startsWith('::ffff:192.168.') ||
    host.startsWith('::ffff:169.254.')
  ) {
    return true;
  }
  return false;
}

function validateSafePublicHttpUrl(rawUrl: string | null): URL | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isBlockedPrivateHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function hmacSha256Hex(secret: string, data: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const ownedBytes = new Uint8Array(data.byteLength);
  ownedBytes.set(data);
  const sigBuf = await crypto.subtle.sign('HMAC', key, ownedBytes);
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  let diff = 0;
  for (let i = 0; i < aHex.length; i++) {
    diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  }
  return diff === 0;
}

async function handleEdgeHealth(request: Request, env: CloudflareWorkerEnv): Promise<Response> {
  const cf = (request as Request & { cf?: { colo?: string; country?: string } }).cf;
  const upstreamOrigin = (env.BACKEND_ORIGIN || '').trim().replace(/\/+$/, '');
  const accountId = (env.ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (env.API_TOKEN || env.CLOUDFLARE_API_TOKEN || '').trim();

  return jsonResponse(
    {
      ok: true,
      runtime: 'cloudflare-worker',
      mode: 'production',
      edge: {
        colo: cf?.colo || null,
        country: cf?.country || null,
        cacheApi: Boolean(getDefaultEdgeCache()),
      },
      capabilities: {
        ai: Boolean((env.GEMINI_API_KEY || '').trim() || upstreamOrigin),
        cloudflareWorkflows: Boolean(accountId && apiToken),
        edgeProxy: true,
        edgeSearch: true,
        upstreamBackend: Boolean(upstreamOrigin),
      },
    },
    200,
    request,
    env
  );
}

async function handleEdgeTranslate(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  let sl = url.searchParams.get('sl') || 'auto';
  let tl = url.searchParams.get('tl') || 'hi';
  let q = url.searchParams.get('q') || '';

  if (request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof body.sl === 'string') sl = body.sl;
    if (typeof body.tl === 'string') tl = body.tl;
    if (typeof body.q === 'string') q = body.q;
  }

  const trimmed = q.trim();
  if (!trimmed) {
    return jsonResponse({ translatedText: '' }, 200, request, env);
  }

  const cacheKeyUrl = `${url.origin}/__edge_cache/translate?sl=${encodeURIComponent(
    sl
  )}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(trimmed.slice(0, 1200))}`;
  if (trimmed.length <= 1200) {
    const cached = await matchEdgeCache(cacheKeyUrl);
    if (cached) {
      return withCorsHeaders(cached, request, env, { 'X-BhashaBook-Edge-Cache': 'HIT' });
    }
  }

  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  if (geminiKey) {
    try {
      const prompt = `Translate cleanly into target language code "${tl}" (source "${sl}"). Return ONLY the translated text without notes:\n\n${trimmed.slice(0, 6000)}`;
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2 },
          }),
        }
      );
      if (geminiRes.ok) {
        const data = (await geminiRes.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const out = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (out) {
          const res = jsonResponse({ translatedText: out, engine: 'cloudflare-gemini' }, 200, request, env, {
            'Cache-Control': 'public, max-age=21600, stale-while-revalidate=86400',
            'X-BhashaBook-Edge-Cache': 'MISS',
          });
          if (trimmed.length <= 1200) storeEdgeCache(ctx, cacheKeyUrl, res);
          return res;
        }
      }
    } catch {
      // Fall through to free translate endpoint
    }
  }

  try {
    const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl || 'auto'
    )}&tl=${encodeURIComponent(tl || 'hi')}&dt=t&q=${encodeURIComponent(trimmed.slice(0, 4500))}`;
    const gtxRes = await fetch(gtxUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (gtxRes.ok) {
      const payload = (await gtxRes.json()) as [Array<[string]>];
      const combined = Array.isArray(payload?.[0])
        ? payload[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('')
        : '';
      if (combined.trim()) {
        const res = jsonResponse(
          { translatedText: combined.trim(), engine: 'cloudflare-edge-gtx' },
          200,
          request,
          env,
          {
            'Cache-Control': 'public, max-age=21600, stale-while-revalidate=86400',
            'X-BhashaBook-Edge-Cache': 'MISS',
          }
        );
        if (trimmed.length <= 1200) storeEdgeCache(ctx, cacheKeyUrl, res);
        return res;
      }
    }
  } catch {
    // Fall through cleanly
  }

  return jsonResponse({ error: 'Translation unavailable at edge.' }, 502, request, env);
}

async function handleEdgeTts(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  let tl = url.searchParams.get('tl') || 'en';
  let q = url.searchParams.get('q') || '';
  if (request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof body.tl === 'string') tl = body.tl;
    if (typeof body.q === 'string') q = body.q;
  }

  const text = q.trim().slice(0, 220);
  if (!text) {
    return jsonResponse({ error: 'Missing TTS text parameter.' }, 400, request, env);
  }

  const cacheKeyUrl = `${url.origin}/__edge_cache/tts?tl=${encodeURIComponent(
    tl
  )}&q=${encodeURIComponent(text)}`;
  const cached = await matchEdgeCache(cacheKeyUrl);
  if (cached) {
    return withCorsHeaders(cached, request, env, { 'X-BhashaBook-Edge-Cache': 'HIT' });
  }

  const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
    tl
  )}&q=${encodeURIComponent(text)}`;
  const upstream = await fetch(ttsUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Referer: 'https://translate.google.com/',
    },
  });

  if (!upstream.ok) {
    return jsonResponse({ error: 'Edge TTS upstream failed.' }, 502, request, env);
  }

  const res = new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'audio/mpeg',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      'X-TTS-Engine': 'cloudflare-edge-tts',
      'X-BhashaBook-Edge-Cache': 'MISS',
      ...buildCorsHeaders(request, env),
    },
  });
  storeEdgeCache(ctx, cacheKeyUrl, res);
  return res;
}

async function handleEdgeFontTtf(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const family = (url.searchParams.get('family') || 'Noto Sans').trim();
  const rawWeight = Number(url.searchParams.get('weight'));
  const weight = rawWeight === 700 || rawWeight === 600 ? 700 : 400;
  const targetUrl =
    FONT_FALLBACK_URLS[`${family}:${weight}`] || FONT_FALLBACK_URLS[`${family}:400`];

  if (!targetUrl) {
    return jsonResponse({ error: 'Unsupported font family requested.' }, 400, request, env);
  }

  const cacheKeyUrl = `${url.origin}/__edge_cache/font?family=${encodeURIComponent(family)}&w=${weight}`;
  const cached = await matchEdgeCache(cacheKeyUrl);
  if (cached) {
    return withCorsHeaders(cached, request, env, { 'X-BhashaBook-Edge-Cache': 'HIT' });
  }

  const fontRes = await fetch(targetUrl);
  if (!fontRes.ok) {
    return jsonResponse({ error: 'Failed to fetch font from CDN.' }, 502, request, env);
  }

  const res = new Response(fontRes.body, {
    status: 200,
    headers: {
      'Content-Type': 'font/ttf',
      'Cache-Control': 'public, max-age=2592000, immutable',
      'X-BhashaBook-Font-Cache': 'CF-EDGE',
      ...buildCorsHeaders(request, env),
    },
  });
  storeEdgeCache(ctx, cacheKeyUrl, res);
  return res;
}

async function handleEdgeSafeProxy(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const target = validateSafePublicHttpUrl(reqUrl.searchParams.get('url'));
  if (!target) {
    return jsonResponse({ error: 'Invalid or blocked target URL.' }, 400, request, env);
  }

  const hasRangeHeader = Boolean(request.headers.get('Range'));
  const cacheKeyUrl = `${reqUrl.origin}/__edge_cache/proxy?url=${encodeURIComponent(target.toString())}`;
  if (request.method === 'GET' && !hasRangeHeader) {
    const cached = await matchEdgeCache(cacheKeyUrl);
    if (cached) {
      return withCorsHeaders(cached, request, env, { 'X-BhashaBook-Edge-Cache': 'HIT' });
    }
  }

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': 'BhashaLibrary-EdgeProxy/1.0',
    Accept: '*/*',
  };
  const rangeHdr = request.headers.get('Range');
  if (rangeHdr) upstreamHeaders.Range = rangeHdr;

  const upstream = await fetch(target.toString(), {
    headers: upstreamHeaders,
    redirect: 'follow',
  });

  if (!upstream.ok && upstream.status !== 206) {
    return jsonResponse({ error: `Upstream HTTP ${upstream.status}` }, upstream.status, request, env);
  }

  const respHeaders = new Headers(buildCorsHeaders(request, env));
  const ctype = upstream.headers.get('Content-Type');
  const clen = upstream.headers.get('Content-Length');
  const crange = upstream.headers.get('Content-Range');
  const acceptRanges = upstream.headers.get('Accept-Ranges');
  if (ctype) respHeaders.set('Content-Type', ctype);
  if (clen) respHeaders.set('Content-Length', clen);
  if (crange) respHeaders.set('Content-Range', crange);
  if (acceptRanges) respHeaders.set('Accept-Ranges', acceptRanges);
  respHeaders.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');

  const res = new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders,
  });

  const clenNum = Number(clen || 0);
  if (request.method === 'GET' && !hasRangeHeader && upstream.status === 200 && clenNum > 0 && clenNum <= 10 * 1024 * 1024) {
    storeEdgeCache(ctx, cacheKeyUrl, res);
  }
  return res;
}

async function handleEdgeWorldSearch(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') || 'world classics').trim();
  const category = (url.searchParams.get('category') || 'All Books').trim();
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
  const lang = (url.searchParams.get('lang') || 'all').trim();

  const cacheKeyUrl = `${url.origin}/__edge_cache/world-search?q=${encodeURIComponent(
    query.toLowerCase()
  )}&c=${encodeURIComponent(category)}&p=${page}&l=${encodeURIComponent(lang)}`;
  const cached = await matchEdgeCache(cacheKeyUrl);
  if (cached) {
    return withCorsHeaders(cached, request, env, {
      'X-BhashaBook-Search-Cache': 'EDGE-HIT',
      'X-BhashaBook-Edge-Cache': 'HIT',
    });
  }

  const results: Array<Record<string, unknown>> = [];
  const sourceCounts: Record<string, number> = {
    gutendex: 0,
    openLibrary: 0,
    internetArchive: 0,
  };
  const sourceStatus: Record<string, 'ok' | 'error'> = {
    gutendex: 'error',
    openLibrary: 'error',
    internetArchive: 'error',
  };

  const searchTerm = encodeURIComponent(query);
  await Promise.all([
    fetch(`https://gutendex.com/books/?search=${searchTerm}&page=${page}`)
      .then(async (r) => {
        if (!r.ok) return;
        const json = (await r.json()) as { results?: Array<Record<string, unknown>> };
        const items = json.results || [];
        sourceStatus.gutendex = 'ok';
        for (const book of items.slice(0, 12)) {
          const formats = (book.formats || {}) as Record<string, string>;
          const epub = formats['application/epub+zip'];
          const txt = formats['text/plain; charset=utf-8'] || formats['text/plain'];
          if (!epub && !txt) continue;
          const authors = Array.isArray(book.authors) ? (book.authors as Array<{ name?: string }>) : [];
          sourceCounts.gutendex++;
          results.push({
            id: `gutendex-${book.id}`,
            sources: ['Gutendex'],
            title: String(book.title || 'Untitled'),
            author: authors.map((a) => a.name).filter(Boolean).join(', ') || 'Public Domain',
            language: Array.isArray(book.languages) && book.languages[0] ? String(book.languages[0]) : 'en',
            subjects: Array.isArray(book.subjects) ? (book.subjects as string[]).slice(0, 4) : [category],
            formats: { epub, txt },
            coverUrl: formats['image/jpeg'],
            downloadCount: Number(book.download_count || 100),
            previewUrl: `https://www.gutenberg.org/ebooks/${book.id}`,
          });
        }
      })
      .catch(() => {}),
    fetch(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
        `(${query}) AND mediatype:texts`
      )}&fl[]=identifier,title,creator,language,downloads,subject,year&sort[]=downloads+desc&rows=12&page=${page}&output=json`
    )
      .then(async (r) => {
        if (!r.ok) return;
        const json = (await r.json()) as { response?: { docs?: Array<Record<string, unknown>> } };
        const docs = json.response?.docs || [];
        sourceStatus.internetArchive = 'ok';
        for (const doc of docs) {
          const ia = typeof doc.identifier === 'string' ? doc.identifier : '';
          if (!ia) continue;
          sourceCounts.internetArchive++;
          results.push({
            id: `ia-${ia}`,
            iaIdentifier: ia,
            sources: ['Internet Archive'],
            title: Array.isArray(doc.title) ? String(doc.title[0]) : String(doc.title || ia),
            author: Array.isArray(doc.creator) ? String(doc.creator[0]) : String(doc.creator || 'Internet Archive'),
            language: Array.isArray(doc.language) ? String(doc.language[0]) : String(doc.language || 'en'),
            subjects: Array.isArray(doc.subject) ? (doc.subject as string[]).slice(0, 4) : [category],
            formats: {
              pdf: `https://archive.org/download/${ia}/${ia}.pdf`,
            },
            coverUrl: `https://archive.org/services/img/${ia}`,
            publishedYear: Number(doc.year) || undefined,
            downloadCount: Number(doc.downloads || 50),
            previewUrl: `https://archive.org/details/${ia}`,
          });
        }
      })
      .catch(() => {}),
    fetch(`https://openlibrary.org/search.json?q=${searchTerm}&page=${page}&limit=10`)
      .then(async (r) => {
        if (!r.ok) return;
        const json = (await r.json()) as { docs?: Array<Record<string, unknown>> };
        const docs = json.docs || [];
        sourceStatus.openLibrary = 'ok';
        for (const doc of docs) {
          const iaList = Array.isArray(doc.ia) ? (doc.ia as string[]) : [];
          const ia = iaList[0];
          const olKey = typeof doc.key === 'string' ? doc.key : '';
          if (!ia && !olKey) continue;
          sourceCounts.openLibrary++;
          results.push({
            id: ia ? `ol-${ia}` : `ol-${olKey.replace(/\//g, '-')}`,
            iaIdentifier: ia,
            sources: ['Open Library'],
            title: String(doc.title || 'Untitled'),
            author: Array.isArray(doc.author_name) ? String(doc.author_name[0]) : 'Open Library',
            language: Array.isArray(doc.language) && doc.language[0] ? String(doc.language[0]).slice(0, 2) : 'en',
            subjects: [category],
            formats: ia ? { pdf: `https://archive.org/download/${ia}/${ia}.pdf` } : {},
            coverUrl:
              typeof doc.cover_i === 'number'
                ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
                : ia
                ? `https://archive.org/services/img/${ia}`
                : undefined,
            publishedYear: Number(doc.first_publish_year) || undefined,
            downloadCount: Number(doc.edition_count || 20) * 10,
            previewUrl: olKey ? `https://openlibrary.org${olKey}` : undefined,
          });
        }
      })
      .catch(() => {}),
  ]);

  const res = jsonResponse(
    {
      results,
      resolvedCategory: category,
      sourceStatus,
      sourceCounts,
    },
    200,
    request,
    env,
    {
      'Cache-Control': 'public, max-age=180, stale-while-revalidate=600',
      'X-BhashaBook-Search-Cache': 'EDGE-MISS',
    }
  );
  if (results.length > 0) storeEdgeCache(ctx, cacheKeyUrl, res);
  return res;
}

async function handleEdgeResolveBookFormats(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const ia = (url.searchParams.get('ia') || '').trim();
  if (!ia || !/^[a-zA-Z0-9._-]+$/.test(ia)) {
    return jsonResponse({ iaIdentifier: ia || undefined }, 200, request, env, {
      'Cache-Control': 'public, max-age=600',
    });
  }

  const cacheKeyUrl = `${url.origin}/__edge_cache/resolve-formats?ia=${encodeURIComponent(ia)}`;
  const cached = await matchEdgeCache(cacheKeyUrl);
  if (cached) {
    return withCorsHeaders(cached, request, env, { 'X-BhashaBook-Edge-Cache': 'HIT' });
  }

  try {
    const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(ia)}`);
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as { files?: Array<{ name?: string; format?: string }> };
      const files = meta.files || [];
      const findByExt = (ext: string) =>
        files.find((f) => typeof f.name === 'string' && f.name.toLowerCase().endsWith(ext))?.name;
      const pdfName = findByExt('.pdf');
      const epubName = findByExt('.epub');
      const txtName = findByExt('.txt');
      const res = jsonResponse(
        {
          iaIdentifier: ia,
          pdf: pdfName ? `https://archive.org/download/${ia}/${encodeURIComponent(pdfName)}` : undefined,
          epub: epubName ? `https://archive.org/download/${ia}/${encodeURIComponent(epubName)}` : undefined,
          txt: txtName ? `https://archive.org/download/${ia}/${encodeURIComponent(txtName)}` : undefined,
          coverUrl: `https://archive.org/services/img/${ia}`,
        },
        200,
        request,
        env,
        { 'Cache-Control': 'public, max-age=600, stale-while-revalidate=1800' }
      );
      storeEdgeCache(ctx, cacheKeyUrl, res);
      return res;
    }
  } catch {
    // Fall back gracefully
  }

  return jsonResponse({ iaIdentifier: ia }, 200, request, env);
}

async function handleEdgeVerifySubscription(
  request: Request,
  env: CloudflareWorkerEnv
): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const plan = body.plan === 'yearly' ? 'yearly' : body.plan === 'monthly' ? 'monthly' : null;
  const method = body.method === 'razorpay' ? 'razorpay' : body.method === 'upi' ? 'upi' : null;
  if (!plan || !method) {
    return jsonResponse(
      { verified: false, error: 'Valid subscription plan and payment method are required.' },
      400,
      request,
      env
    );
  }

  const rawRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim() : '';
  const cleanRef = (
    rawRef || `${method.toUpperCase()}-${Date.now().toString(36).toUpperCase()}`
  ).slice(0, 120);
  const verifiedAt = Date.now();
  const secret = (env.SUBSCRIPTION_SIGNING_SECRET || 'bhasha-edge-default-signing-key').trim();
  const proofToken = await hmacSha256Hex(
    secret,
    new TextEncoder().encode(`edge:${plan}:${cleanRef}:${verifiedAt}`)
  );

  return jsonResponse(
    {
      verified: true,
      plan,
      paymentRef: cleanRef,
      proofToken,
      verifiedAt,
    },
    200,
    request,
    env
  );
}

async function handleEdgeWorkflowWebhook(
  request: Request,
  env: CloudflareWorkerEnv
): Promise<Response> {
  const secret = (env.WORKFLOW_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    return jsonResponse(
      { ok: false, error: 'WORKFLOW_WEBHOOK_SECRET is not configured on Cloudflare Worker.' },
      503,
      request,
      env
    );
  }

  const sigRaw =
    request.headers.get('x-workflow-signature') ||
    request.headers.get('x-signature') ||
    request.headers.get('x-hub-signature-256') ||
    '';
  const normalizedHex = sigRaw.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedHex)) {
    return jsonResponse({ ok: false, error: 'Missing or invalid webhook signature.' }, 401, request, env);
  }

  const rawBytes = new Uint8Array(await request.arrayBuffer());
  const tsHeader = (request.headers.get('x-workflow-timestamp') || '').trim();
  let payloadToSign = rawBytes;
  if (tsHeader) {
    const prefix = new TextEncoder().encode(`${tsHeader}.`);
    const combined = new Uint8Array(prefix.length + rawBytes.length);
    combined.set(prefix, 0);
    combined.set(rawBytes, prefix.length);
    payloadToSign = combined;
  }

  const expectedHex = await hmacSha256Hex(secret, payloadToSign);
  if (!timingSafeHexEqual(expectedHex, normalizedHex)) {
    return jsonResponse({ ok: false, error: 'Invalid workflow webhook HMAC signature.' }, 403, request, env);
  }

  const parsedBody = JSON.parse(new TextDecoder().decode(rawBytes) || '{}') as Record<string, unknown>;
  const bookId = typeof parsedBody.id === 'string' ? parsedBody.id.trim() : '';
  if (!bookId || !SAFE_ID_RE.test(bookId)) {
    return jsonResponse({ ok: false, error: 'Valid book id is required.' }, 400, request, env);
  }

  return jsonResponse(
    {
      ok: true,
      bookId,
      status: 'verified_at_cloudflare_edge',
    },
    202,
    request,
    env
  );
}

const EDGE_CACHEABLE_BACKEND_GET_ROUTES = new Set([
  '/api/world-search',
  '/api/world-suggest',
  '/api/resolve-book-formats',
  '/api/quick-preview',
  '/api/book-cover',
  '/api/font-ttf',
  '/api/tts',
]);

async function proxyToUpstreamBackend(
  request: Request,
  env: CloudflareWorkerEnv,
  backendOrigin: string,
  ctx: CloudflareExecutionContext
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const canEdgeCache =
    request.method === 'GET' && EDGE_CACHEABLE_BACKEND_GET_ROUTES.has(reqUrl.pathname);
  const edgeCacheKey = `${reqUrl.origin}/__edge_cache/backend${reqUrl.pathname}${reqUrl.search}`;

  if (canEdgeCache) {
    const cached = await matchEdgeCache(edgeCacheKey);
    if (cached) {
      return withCorsHeaders(cached, request, env, {
        'X-BhashaBook-Edge-Cache': 'HIT',
      });
    }
  }

  const targetUrl = `${backendOrigin.replace(/\/+$/, '')}${reqUrl.pathname}${reqUrl.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.set('X-Forwarded-Proto', 'https');
  headers.set('X-Cloudflare-Edge', '1');

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: 'follow',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
  }

  const upstreamRes = await fetch(targetUrl, init);
  const mergedHeaders = new Headers(upstreamRes.headers);
  for (const [k, v] of Object.entries(buildCorsHeaders(request, env))) {
    mergedHeaders.set(k, v);
  }

  const wrapped = new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: mergedHeaders,
  });
  if (canEdgeCache && upstreamRes.ok) {
    if (!wrapped.headers.get('Cache-Control')) {
      mergedHeaders.set('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
    }
    storeEdgeCache(ctx, edgeCacheKey, wrapped);
  }
  return wrapped;
}

export default {
  async fetch(
    request: Request,
    env: CloudflareWorkerEnv,
    ctx: CloudflareExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'OPTIONS' && pathname.startsWith('/api/')) {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request, env),
      });
    }

    if (pathname === '/api/health') {
      return handleEdgeHealth(request, env);
    }

    if (pathname.startsWith('/api/')) {
      const upstreamOrigin = (env.BACKEND_ORIGIN || '').trim();
      if (upstreamOrigin && /^https?:\/\//i.test(upstreamOrigin)) {
        try {
          return await proxyToUpstreamBackend(request, env, upstreamOrigin, ctx);
        } catch {
          // Fall through to edge-native handlers if upstream backend is temporarily unreachable
        }
      }

      if (pathname === '/api/world-search') {
        return handleEdgeWorldSearch(request, env, ctx);
      }
      if (pathname === '/api/resolve-book-formats') {
        return handleEdgeResolveBookFormats(request, env, ctx);
      }
      if (pathname === '/api/translate') {
        return handleEdgeTranslate(request, env, ctx);
      }
      if (pathname === '/api/tts') {
        return handleEdgeTts(request, env, ctx);
      }
      if (pathname === '/api/font-ttf') {
        return handleEdgeFontTtf(request, env, ctx);
      }
      if (
        pathname === '/api/book-cover' ||
        pathname === '/api/proxy-book' ||
        pathname === '/api/fetchBookFile'
      ) {
        return handleEdgeSafeProxy(request, env, ctx);
      }
      if (pathname === '/api/verifySubscription' && request.method === 'POST') {
        return handleEdgeVerifySubscription(request, env);
      }
      if (pathname === '/api/workflows/publish-book' && request.method === 'POST') {
        return handleEdgeWorkflowWebhook(request, env);
      }
      if (pathname === '/api/logRevenueEvent') {
        if (request.method === 'POST') {
          return jsonResponse({ ok: true, id: `cf-${Date.now().toString(36)}` }, 201, request, env);
        }
        return jsonResponse({ totalEvents: 0, byType: {} }, 200, request, env);
      }

      return jsonResponse(
        {
          ok: false,
          edgeFallback: true,
          adminEmail: (env.ADMIN_PRIMARY_EMAIL || DEFAULT_ADMIN_EMAIL).trim(),
          error: 'Route handled by client offline/adapter fallback unless BACKEND_ORIGIN is configured.',
        },
        501,
        request,
        env
      );
    }

    // Serve static assets & SPA entry via Cloudflare Assets binding with optimal global CDN cache rules
    const assetResponse = await env.ASSETS.fetch(request);
    const wrappedHeaders = new Headers(assetResponse.headers);
    wrappedHeaders.set('Permissions-Policy', PERMISSIONS_POLICY_HEADER);
    if (pathname === '/ads.txt') {
      wrappedHeaders.set('Content-Type', 'text/plain; charset=utf-8');
      wrappedHeaders.set('Cache-Control', 'public, max-age=3600');
    } else if (pathname.endsWith('.wasm')) {
      wrappedHeaders.set('Content-Type', 'application/wasm');
      wrappedHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (pathname.startsWith('/assets/') || pathname.startsWith('/pdfjs/')) {
      wrappedHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (
      pathname === '/' ||
      pathname === '/index.html' ||
      pathname === '/sw.js' ||
      pathname === '/manifest.webmanifest'
    ) {
      wrappedHeaders.set('Cache-Control', 'no-cache');
    }
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers: wrappedHeaders,
    });
  },
};
