'use strict';

const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const cors = require('cors');
const { initializeApp, getApps, getApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { onRequest } = require('firebase-functions/v2/https');

if (!getApps().length) {
  initializeApp();
}

const ADMIN_PRIMARY_EMAIL = 'nooralam35@gmail.com';
const FIRESTORE_DATABASE_ID =
  (process.env.FIRESTORE_DATABASE_ID || '').trim() ||
  'ai-studio-bhashalibrary-88004cd3-0b7e-40f6-a101-af3cf33f9de8';
const UPSTREAM_TIMEOUT_MS = 6000;
const MAX_FETCH_BYTES = 45 * 1024 * 1024;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE_MAX_ENTRIES = 120;

function getAppDb() {
  return getFirestore(getApp(), FIRESTORE_DATABASE_ID);
}

const searchCache = new Map();
const rateLimitStore = new Map();

function getSigningSecret() {
  const configured = (process.env.SUBSCRIPTION_SIGNING_SECRET || '').trim();
  if (configured) return configured;
  if (!getSigningSecret._ephemeral) {
    getSigningSecret._ephemeral = crypto.randomBytes(32).toString('hex');
  }
  return getSigningSecret._ephemeral;
}

// ── Strict CORS Allowlist ───────────────────────────────────────────────────

function getAllowedOrigins() {
  const origins = new Set();
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const extra = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of extra) {
    try {
      origins.add(new URL(item).origin);
    } catch {
      // ignore malformed origin
    }
  }
  return origins;
}

function isOriginAllowed(origin) {
  if (!origin) return true; // same-origin / server-to-server requests without Origin header
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (
      host.endsWith('.web.app') ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.pages.dev') ||
      host.endsWith('.workers.dev')
    ) {
      return true;
    }
    return getAllowedOrigins().has(parsed.origin);
  } catch {
    return false;
  }
}

const corsMiddleware = cors({
  origin(origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Origin not permitted by CORS policy.'));
    }
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 3600,
});

function runCors(req, res) {
  return new Promise((resolve, reject) => {
    corsMiddleware(req, res, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

// ── Rate Limiting ───────────────────────────────────────────────────────────

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function checkRateLimit(bucket, identifier, maxRequests, windowMs) {
  const key = `${bucket}:${identifier}`;
  const now = Date.now();
  const existing = rateLimitStore.get(key) || [];
  const active = existing.filter((ts) => now - ts < windowMs);
  if (active.length >= maxRequests) {
    return false;
  }
  active.push(now);
  if (rateLimitStore.size > 2000) {
    const firstKey = rateLimitStore.keys().next().value;
    if (firstKey) rateLimitStore.delete(firstKey);
  }
  rateLimitStore.set(key, active);
  return true;
}

// ── Input Validation & SSRF Prevention ──────────────────────────────────────

function validateSearchQuery(rawQuery) {
  if (rawQuery === undefined || rawQuery === null) return '';
  if (typeof rawQuery !== 'string') {
    throw new Error('Query must be a string.');
  }
  const cleaned = rawQuery.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length > 240) {
    throw new Error('Search query exceeds 240 character limit.');
  }
  return cleaned;
}

function containsUnsafeKeys(value, depth = 0) {
  if (depth > 8) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsUnsafeKeys(item, depth + 1));
  }
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || key.startsWith('$')) {
      return true;
    }
    if (containsUnsafeKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function validateJsonObject(body, maxBytes = 64 * 1024) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object.');
  }
  if (containsUnsafeKeys(body)) {
    throw new Error('Request body contains disallowed property keys.');
  }
  const serialized = JSON.stringify(body);
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    throw new Error('Request body exceeds maximum size limit.');
  }
  return body;
}

function isPrivateIpAddress(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateIpAddress(lower.slice(7));
    }
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new Error('A valid HTTP or HTTPS URL is required.');
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not allowed.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error('Private or local hostnames are forbidden.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIpAddress(hostname)) {
      throw new Error('Private IP addresses are forbidden.');
    }
    return parsed;
  }
  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length || resolved.some((entry) => isPrivateIpAddress(entry.address))) {
    throw new Error('Target host resolves to a restricted network.');
  }
  return parsed;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timerId);
  }
}

async function verifyBearerToken(req) {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (!authHeader) {
    return { present: false, uid: null, email: null, emailVerified: false };
  }
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return { present: true, uid: null, email: null, emailVerified: false, error: 'Malformed Bearer token.' };
  }
  try {
    const decoded = await getAuth().verifyIdToken(match[1].trim());
    return {
      present: true,
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return { present: true, uid: null, email: null, emailVerified: false, error: 'Invalid or expired ID token.' };
  }
}

async function isAdminUser(tokenInfo) {
  if (!tokenInfo || !tokenInfo.uid || !tokenInfo.emailVerified) return false;
  if (tokenInfo.email && tokenInfo.email.toLowerCase() === ADMIN_PRIMARY_EMAIL) {
    return true;
  }
  try {
    const adminSnap = await getAppDb().collection('admins').doc(tokenInfo.uid).get();
    return adminSnap.exists;
  } catch {
    return false;
  }
}

function sanitizeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function normalizeBookRecord(raw) {
  const pdfUrl = sanitizeHttpsUrl(raw.pdfUrl);
  const epubUrl = sanitizeHttpsUrl(raw.epubUrl);
  const textUrl = sanitizeHttpsUrl(raw.textUrl);
  if (!pdfUrl && !epubUrl && !textUrl) return null;
  const title = String(raw.title || '').trim();
  if (!title) return null;

  return {
    id: String(raw.id || `book-${crypto.randomBytes(6).toString('hex')}`),
    title: title.slice(0, 240),
    author: String(raw.author || 'Unknown Author').trim().slice(0, 180),
    language: String(raw.language || 'en').trim().slice(0, 32),
    year: typeof raw.year === 'number' && Number.isFinite(raw.year) ? raw.year : undefined,
    pages: typeof raw.pages === 'number' && Number.isFinite(raw.pages) ? raw.pages : undefined,
    coverUrl: sanitizeHttpsUrl(raw.coverUrl) || undefined,
    sourceName: String(raw.sourceName || 'Open Archive').slice(0, 64),
    category: String(raw.category || 'All Books').slice(0, 80),
    pdfUrl: pdfUrl || undefined,
    epubUrl: epubUrl || undefined,
    textUrl: textUrl || undefined,
  };
}

// ── Upstream Search Providers (6s timeout per source) ───────────────────────

async function queryGutendex(q, lang, page) {
  const sp = new URLSearchParams({ search: q, page: String(page) });
  if (lang && lang !== 'all') sp.set('languages', lang.slice(0, 5));
  const resp = await fetchWithTimeout(`https://gutendex.com/books/?${sp.toString()}`);
  if (!resp.ok) throw new Error(`Gutendex HTTP ${resp.status}`);
  const data = await resp.json();
  const rows = Array.isArray(data.results) ? data.results : [];
  return rows
    .map((b) => {
      const fmts = b.formats || {};
      return normalizeBookRecord({
        id: `gutendex-${b.id}`,
        title: b.title,
        author: Array.isArray(b.authors) && b.authors[0] ? b.authors[0].name : 'Public Domain',
        language: Array.isArray(b.languages) && b.languages[0] ? b.languages[0] : 'en',
        coverUrl: fmts['image/jpeg'],
        sourceName: 'Gutendex',
        category: 'Literature & Classics',
        epubUrl: fmts['application/epub+zip'],
        textUrl: fmts['text/plain; charset=utf-8'] || fmts['text/plain'],
      });
    })
    .filter(Boolean);
}

async function queryOpenLibrary(q, page) {
  const sp = new URLSearchParams({
    q,
    has_fulltext: 'true',
    page: String(page),
    limit: '16',
    fields: 'key,title,author_name,first_publish_year,number_of_pages_median,language,cover_i,ia',
  });
  const resp = await fetchWithTimeout(`https://openlibrary.org/search.json?${sp.toString()}`);
  if (!resp.ok) throw new Error(`OpenLibrary HTTP ${resp.status}`);
  const data = await resp.json();
  const docs = Array.isArray(data.docs) ? data.docs : [];
  return docs
    .map((d) => {
      const ia = Array.isArray(d.ia) ? d.ia.find((x) => typeof x === 'string' && x.trim()) : null;
      if (!ia) return null;
      return normalizeBookRecord({
        id: `openlib-${ia}`,
        title: d.title,
        author: Array.isArray(d.author_name) ? d.author_name.join(', ') : 'Open Library',
        language: Array.isArray(d.language) && d.language[0] ? d.language[0] : 'en',
        year: d.first_publish_year,
        pages: d.number_of_pages_median,
        coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : undefined,
        sourceName: 'Open Library',
        category: 'Open Library',
        pdfUrl: `https://archive.org/download/${encodeURIComponent(ia)}/${encodeURIComponent(ia)}.pdf`,
      });
    })
    .filter(Boolean);
}

async function queryInternetArchive(q, page) {
  const safeQ = q.replace(/["()]/g, ' ').trim();
  const sp = new URLSearchParams({
    q: `(${safeQ}) AND mediatype:(texts)`,
    rows: '16',
    page: String(page),
    output: 'json',
  });
  const resp = await fetchWithTimeout(`https://archive.org/advancedsearch.php?${sp.toString()}`);
  if (!resp.ok) throw new Error(`Archive HTTP ${resp.status}`);
  const data = await resp.json();
  const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
  return docs
    .map((d) => {
      if (!d.identifier || !d.title) return null;
      const id = String(d.identifier);
      return normalizeBookRecord({
        id: `ia-${id}`,
        title: Array.isArray(d.title) ? d.title[0] : d.title,
        author: Array.isArray(d.creator) ? d.creator[0] : d.creator || 'Internet Archive',
        language: Array.isArray(d.language) ? d.language[0] : d.language || 'en',
        year: Number(d.year) || undefined,
        coverUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        sourceName: 'Internet Archive',
        category: 'Archive Texts',
        pdfUrl: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`,
      });
    })
    .filter(Boolean);
}

async function queryArxiv(q, page) {
  const start = Math.max(0, (page - 1) * 12);
  const sp = new URLSearchParams({
    search_query: `all:${q}`,
    start: String(start),
    max_results: '12',
  });
  const resp = await fetchWithTimeout(`https://export.arxiv.org/api/query?${sp.toString()}`);
  if (!resp.ok) throw new Error(`arXiv HTTP ${resp.status}`);
  const xml = await resp.text();
  const entries = xml.split('<entry>').slice(1);
  const out = [];
  for (const chunk of entries) {
    const idMatch = chunk.match(/<id>([^<]+)<\/id>/);
    const titleMatch = chunk.match(/<title>([\s\S]*?)<\/title>/);
    const authorMatch = chunk.match(/<author>\s*<name>([^<]+)<\/name>/);
    const rawIdUrl = idMatch ? idMatch[1].trim() : '';
    const arxivId = rawIdUrl.split('/abs/')[1] || '';
    if (!arxivId || !titleMatch) continue;
    const item = normalizeBookRecord({
      id: `arxiv-${arxivId}`,
      title: titleMatch[1].replace(/\s+/g, ' ').trim(),
      author: authorMatch ? authorMatch[1].trim() : 'arXiv Preprint',
      language: 'en',
      sourceName: 'arXiv',
      category: 'Research & STEM',
      pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
    });
    if (item) out.push(item);
  }
  return out;
}

// ── 1. searchBooksProxy Cloud Function ──────────────────────────────────────

exports.searchBooksProxy = onRequest(
  { cors: false, timeoutSeconds: 15, memory: '256MiB' },
  async (req, res) => {
    try {
      await runCors(req, res);
    } catch {
      res.status(403).json({ error: 'CORS origin not permitted.' });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!checkRateLimit('searchBooksProxy', clientIp, 60, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
      return;
    }

    let q;
    try {
      q = validateSearchQuery(req.query.q);
    } catch (err) {
      res.status(400).json({ error: err.message });
      return;
    }

    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 80) : 'All Books';
    const lang = typeof req.query.lang === 'string' ? req.query.lang.trim().slice(0, 24) : 'all';
    const page = Math.max(1, Math.min(20, Math.floor(Number(req.query.page) || 1)));
    const effectiveQuery = q || (category !== 'All Books' ? category : 'literature');

    const cacheKey = `${effectiveQuery.toLowerCase()}::${category.toLowerCase()}::${lang.toLowerCase()}::p${page}`;
    const cached = searchCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
      res.json({ ...cached.payload, cached: true });
      return;
    }

    const results = await Promise.allSettled([
      queryGutendex(effectiveQuery, lang, page),
      queryOpenLibrary(effectiveQuery, page),
      queryInternetArchive(effectiveQuery, page),
      queryArxiv(effectiveQuery, page),
    ]);

    const seen = new Set();
    const books = [];
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const b of r.value) {
        const dedupKey = `${b.title.toLowerCase()}::${b.author.toLowerCase()}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          books.push(b);
        }
      }
    }

    const payload = {
      query: effectiveQuery,
      category,
      page,
      total: books.length,
      books,
      cached: false,
    };

    if (books.length > 0) {
      if (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
        const oldest = searchCache.keys().next().value;
        if (oldest) searchCache.delete(oldest);
      }
      searchCache.set(cacheKey, { ts: Date.now(), payload });
    }

    res.json(payload);
  }
);

// ── 2. fetchBookFile Cloud Function ─────────────────────────────────────────

exports.fetchBookFile = onRequest(
  { cors: false, timeoutSeconds: 30, memory: '512MiB' },
  async (req, res) => {
    try {
      await runCors(req, res);
    } catch {
      res.status(403).json({ error: 'CORS origin not permitted.' });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!checkRateLimit('fetchBookFile', clientIp, 30, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded for file downloads.' });
      return;
    }

    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    let currentUrl;
    try {
      currentUrl = await assertSafePublicUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ error: err.message });
      return;
    }

    try {
      let upstream = null;
      let target = currentUrl.toString();
      for (let hops = 0; hops < 4; hops++) {
        const resp = await fetchWithTimeout(
          target,
          {
            method: 'GET',
            redirect: 'manual',
            headers: {
              'User-Agent': 'BhashaLibraryCloudProxy/1.0',
              Accept: 'application/pdf,application/epub+zip,text/plain,*/*',
            },
          },
          UPSTREAM_TIMEOUT_MS
        );
        if (resp.status >= 300 && resp.status < 400 && resp.headers.get('location')) {
          const nextUrl = new URL(resp.headers.get('location'), target).toString();
          await assertSafePublicUrl(nextUrl);
          target = nextUrl;
          continue;
        }
        upstream = resp;
        break;
      }

      if (!upstream || !upstream.ok) {
        res.status(502).json({ error: `Upstream returned HTTP ${upstream ? upstream.status : 502}` });
        return;
      }

      const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      if (contentType.includes('text/html') && /\.(pdf|epub)(\?|$)/i.test(target)) {
        res.status(422).json({ error: 'Upstream returned HTML instead of a readable book file.' });
        return;
      }

      const contentLength = Number(upstream.headers.get('content-length') || 0);
      if (contentLength > MAX_FETCH_BYTES) {
        res.status(413).json({ error: 'Remote book exceeds maximum 45MB proxy transfer limit.' });
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > MAX_FETCH_BYTES) {
        res.status(413).json({ error: 'Remote book exceeds maximum 45MB proxy transfer limit.' });
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.status(200).send(buf);
    } catch (err) {
      const status = err && err.name === 'AbortError' ? 504 : 502;
      res.status(status).json({ error: status === 504 ? 'Book download timed out (6s limit).' : err.message });
    }
  }
);

// ── 3. verifySubscription Cloud Function ────────────────────────────────────

exports.verifySubscription = onRequest(
  { cors: false, timeoutSeconds: 15, memory: '256MiB' },
  async (req, res) => {
    try {
      await runCors(req, res);
    } catch {
      res.status(403).json({ verified: false, error: 'CORS origin not permitted.' });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ verified: false, error: 'Method not allowed.' });
      return;
    }

    const tokenInfo = await verifyBearerToken(req);
    if (!tokenInfo.present || tokenInfo.error || !tokenInfo.uid) {
      res.status(401).json({ verified: false, error: tokenInfo.error || 'Authentication required.' });
      return;
    }
    if (!tokenInfo.emailVerified) {
      res.status(403).json({ verified: false, error: 'Verified email required before activating Pro.' });
      return;
    }

    if (!checkRateLimit('verifySubscription', tokenInfo.uid, 12, 60_000)) {
      res.status(429).json({ verified: false, error: 'Rate limit exceeded for payment verification.' });
      return;
    }

    let body;
    try {
      body = validateJsonObject(req.body, 8192);
    } catch (err) {
      res.status(400).json({ verified: false, error: err.message });
      return;
    }

    const plan = body.plan === 'yearly' ? 'yearly' : body.plan === 'monthly' ? 'monthly' : null;
    const method = body.method === 'razorpay' ? 'razorpay' : body.method === 'upi' ? 'upi' : null;
    const rawRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim().slice(0, 120) : '';
    const razorpayOrderId =
      typeof body.razorpayOrderId === 'string' ? body.razorpayOrderId.trim().slice(0, 120) : '';
    const razorpaySignature =
      typeof body.razorpaySignature === 'string' ? body.razorpaySignature.trim().slice(0, 256) : '';

    if (!plan || !method) {
      res.status(400).json({ verified: false, error: 'Valid subscription plan and payment method required.' });
      return;
    }

    const cleanRef = rawRef || `${method.toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    const razorpaySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (method === 'razorpay' && razorpaySecret) {
      if (!razorpayOrderId || !razorpaySignature) {
        res.status(403).json({
          verified: false,
          error: 'Razorpay order ID and HMAC signature are required for live verification.',
        });
        return;
      }
      const expectedSig = crypto
        .createHmac('sha256', razorpaySecret)
        .update(`${razorpayOrderId}|${cleanRef}`)
        .digest('hex');
      const expectedBuf = Buffer.from(expectedSig, 'utf8');
      const actualBuf = Buffer.from(razorpaySignature, 'utf8');
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        res.status(403).json({ verified: false, error: 'Invalid Razorpay payment signature.' });
        return;
      }
    }

    const verifiedAt = Date.now();
    const proofToken = crypto
      .createHmac('sha256', getSigningSecret())
      .update(`${tokenInfo.uid}:${plan}:${cleanRef}:${verifiedAt}`)
      .digest('hex');

    try {
      const db = getAppDb();
      await db.collection('users').doc(tokenInfo.uid).set(
        {
          uid: tokenInfo.uid,
          email: (tokenInfo.email || '').slice(0, 254),
          isProUser: true,
          proPlan: plan,
          proPaymentRef: cleanRef,
          proProofToken: proofToken,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      res.status(500).json({ verified: false, error: 'Failed to persist verified subscription status.' });
      return;
    }

    res.json({
      verified: true,
      uid: tokenInfo.uid,
      plan,
      paymentRef: cleanRef,
      proofToken,
      verifiedAt,
    });
  }
);

// ── 4. logRevenueEvent Cloud Function ───────────────────────────────────────

exports.logRevenueEvent = onRequest(
  { cors: false, timeoutSeconds: 15, memory: '256MiB' },
  async (req, res) => {
    try {
      await runCors(req, res);
    } catch {
      res.status(403).json({ error: 'CORS origin not permitted.' });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }

    const tokenInfo = await verifyBearerToken(req);
    if (tokenInfo.present && tokenInfo.error) {
      res.status(401).json({ error: tokenInfo.error });
      return;
    }

    if (req.method === 'GET') {
      if (!(await isAdminUser(tokenInfo))) {
        res.status(403).json({ error: 'Admin access required.' });
        return;
      }
      const snap = await getAppDb()
        .collection('analytics_events')
        .orderBy('createdAt', 'desc')
        .limit(100)
        .get();
      res.json({
        totalEvents: snap.size,
        events: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      });
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const rateKey = tokenInfo.uid || getClientIp(req);
    if (!checkRateLimit('logRevenueEvent', rateKey, 60, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded for analytics logging.' });
      return;
    }

    let body;
    try {
      body = validateJsonObject(req.body, 8192);
    } catch (err) {
      res.status(400).json({ error: err.message });
      return;
    }

    const allowedTypes = new Set([
      'upgrade_click',
      'affiliate_click',
      'ad_impression',
      'direct_order_click',
    ]);
    const evType = typeof body.type === 'string' ? body.type.trim() : '';
    if (!allowedTypes.has(evType)) {
      res.status(400).json({ error: 'Invalid revenue event type.' });
      return;
    }

    const rawId =
      typeof body.id === 'string' && body.id.trim()
        ? body.id.trim()
        : `rev-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 128) || `rev_${Date.now()}`;

    const docPayload = {
      id: safeId,
      userId: tokenInfo.uid || 'anonymous',
      type: evType,
      createdAt: FieldValue.serverTimestamp(),
    };
    if (typeof body.platform === 'string' && body.platform.trim()) {
      docPayload.platform = body.platform.trim().slice(0, 32);
    }
    if (typeof body.bookId === 'string' && body.bookId.trim()) {
      docPayload.bookId = body.bookId.trim().slice(0, 128);
    }
    if (typeof body.bookTitle === 'string' && body.bookTitle.trim()) {
      docPayload.bookTitle = body.bookTitle.trim().slice(0, 240);
    }
    if (typeof body.source === 'string' && body.source.trim()) {
      docPayload.source = body.source.trim().slice(0, 64);
    }
    if (body.plan === 'monthly' || body.plan === 'yearly' || body.plan === 'free') {
      docPayload.plan = body.plan;
    }

    await getAppDb().collection('analytics_events').doc(safeId).set(docPayload);
    res.status(201).json({ ok: true, id: safeId, recordedAt: Date.now() });
  }
);
