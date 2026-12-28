import 'dotenv/config';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import dns from 'dns/promises';
import express from 'express';
import { getApps as getAdminApps, initializeApp as initAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import {
  aggregateBookTitleSuggestions,
  aggregateWorldBookSearch,
  defaultLibraryRegistry,
} from './src/services/libraryAdapters/aggregator.ts';
import { wikisourceAdapter } from './src/services/libraryAdapters/academicAndCuratedAdapters.ts';
import { searchGutendex } from './src/services/libraryAdapters/gutendexAdapter.ts';
import { wikimediaCommonsAdapter } from './src/services/libraryAdapters/wikimediaCommonsAdapter.ts';
import {
  fetchJsonWithTimeout,
} from './src/services/libraryAdapters/httpClient.ts';
import { transliterateTextLocally, transliterateUrduToDevanagari } from './src/services/transliterator.ts';
import {
  type AutoToneCue,
  buildVerbatimTtsStyleInstruction,
  detectAutoToneCue,
  prepareTextForTts,
} from './src/services/speechProsody.ts';
import {
  detectQueryScriptLanguage,
  findWorldLanguage,
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from './src/data/languages.ts';
import { formatCleanApiError, isTransientAiError } from './src/utils/errorFormatter.ts';
import {
  parseStrictJsonBlocks,
  parseStrictJsonObject,
  STRICT_JSON_ONLY_INSTRUCTION,
} from './src/utils/jsonExtractor.ts';
import {
  BACKSTAGE_SILENT_TRANSLATION_RULE,
  preserveAndRepairDevanagari,
  stripBackstageTranslationArtifacts,
} from './src/utils/devanagariIntegrity.ts';
import {
  cleanWhitespace,
  filterVerifiedWorkingResults,
  hasWorkingBookLink,
  normalizeAndValidateWorldBook,
  parsePublishedYear,
  sanitizeBookFormatUrl,
  sanitizeExternalHttpUrl,
} from './src/services/libraryAdapters/httpClient.ts';
import {
  autocorrectBookSearchQuery,
  classifyTitleMatch,
  cleanBookSearchInput,
  detectPartialVolumeMarker,
  expandStudentSearchQuery,
  extractNormalizedEditionKey,
  extractNormalizedVolumeKey,
  extractParentBookTitle,
  extractVolumeSortOrder,
  filterBooksStrictlyByGenre,
  formatVolumeBadgeLabel,
  getCategoryMatchKeywords,
  getCategoryUpstreamTerm,
  identifyPrimaryGenre,
  isWeakExternalPdfUrl,
  normalizeAuthorNameForMatch,
  normalizeSearchText,
  scoreWorldBookRelevance,
} from './src/services/searchRelevance.ts';
import {
  WORLD_BOOK_CATEGORIES,
  type QueryCorrectionInfo,
  type WorldBookResult,
} from './src/types.ts';
import {
  extractRemoteDocumentMetadata,
  type RemoteMetadataResult,
} from './server/pdfMetadata.ts';
import { createHttpCompressionMiddleware } from './server/httpCompression.ts';
import { fetchWithSafeRedirects } from './server/safeFetch.ts';
import { shouldApplyIslamicHindiLexicon } from './server/translationGuards.ts';
import {
  buildCloudflareWorkflowSendEventUrl,
  isValidSafeIdentifier,
  resolveCloudflareWorkflowConfig,
  validateAndNormalizeStoreBookWebhookPayload,
  verifyWorkflowHmacSignature,
  type NormalizedStoreBookWebhookRecord,
} from './server/workflowSecurity.ts';
import { isCorsOriginAllowed } from './src/services/platformConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ADMIN_PRIMARY_EMAIL = 'nooralam35@gmail.com';
const SUBSCRIPTION_SIGNING_SECRET =
  (process.env.SUBSCRIPTION_SIGNING_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

function ensureFirebaseAdminAuth(): ReturnType<typeof getAdminAuth> | null {
  try {
    if (!getAdminApps().length) {
      const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
      if (!fs.existsSync(cfgPath)) return null;
      const rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
      const pid = (rawCfg.projectId || '').trim();
      if (!pid || pid.includes('your-') || pid.includes('placeholder')) return null;
      initAdminApp({ projectId: pid });
    }
    return getAdminAuth();
  } catch {
    return null;
  }
}

async function verifyFirebaseBearerToken(authHeader?: string): Promise<{
  present: boolean;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  error?: string;
}> {
  if (!authHeader || !authHeader.trim()) {
    return { present: false, uid: null, email: null, emailVerified: false };
  }
  const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    return { present: true, uid: null, email: null, emailVerified: false, error: 'Malformed Bearer token.' };
  }
  const adminAuth = ensureFirebaseAdminAuth();
  if (!adminAuth) {
    return { present: true, uid: null, email: null, emailVerified: false, error: 'Auth verifier unavailable.' };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(match[1].trim());
    return {
      present: true,
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return { present: true, uid: null, email: null, emailVerified: false, error: 'Invalid or expired Firebase ID token.' };
  }
}

const MAX_SERVER_REVENUE_EVENTS = 1000;
const serverRevenueEvents: Array<{
  id: string;
  uid: string | null;
  type: 'upgrade_click' | 'affiliate_click' | 'ad_impression' | 'direct_order_click';
  platform?: string;
  bookId?: string;
  bookTitle?: string;
  source?: string;
  plan?: string;
  recordedAt: number;
}> = [];

const MAX_PENDING_WORKFLOW_BOOKS = 200;
const pendingPublishedWorkflowBooks = new Map<string, NormalizedStoreBookWebhookRecord>();

function isPrivateIpAddress(ip: string): boolean {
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

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error('Private or local hostnames are not permitted.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIpAddress(hostname)) {
      throw new Error('Private IP addresses are not permitted.');
    }
    return parsed;
  }

  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length || resolved.some((entry) => isPrivateIpAddress(entry.address))) {
    throw new Error('Target host resolves to a restricted network.');
  }

  return parsed;
}

interface CacheEntry<T> {
  timestamp: number;
  expiresAt?: number;
  data: T;
}

const WORLD_SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const worldSearchCache = new Map<string, CacheEntry<unknown>>();
const formattedWorldSearchCache = new Map<string, CacheEntry<unknown>>();
const worldSuggestCache = new Map<string, CacheEntry<unknown>>();
const resolveFormatCache = new Map<string, CacheEntry<unknown>>();
interface IaInspectResult {
  title?: string;
  epub?: string;
  txt?: string;
  pdf?: string;
  coverUrl?: string;
  scanPageUrls?: string[];
  isPartialVolume?: boolean;
  volumeInfo?: string;
  pageCount?: number;
  isScanned?: boolean;
  hasSearchableText?: boolean;
  ocrAvailable?: boolean;
  ocrTextUrl?: string;
}

const iaItemCache = new Map<string, CacheEntry<IaInspectResult>>();
const discoverPdfCache = new Map<string, CacheEntry<unknown>>();
const quickPreviewCache = new Map<string, CacheEntry<unknown>>();
const metadataExtractCache = new Map<string, CacheEntry<RemoteMetadataResult>>();
const ocrLayoutCache = new Map<string, CacheEntry<{ blocks: unknown[] }>>();
const globalWebSearchCache = new Map<string, CacheEntry<WorldBookResult[]>>();
const suggestionResolveCache = new Map<string, CacheEntry<WorldBookResult | null>>();
const spellCorrectionCache = new Map<string, CacheEntry<string | null>>();
const coverMissCache = new Map<string, number>();

const inFlightWorldSearch = new Map<string, Promise<unknown>>();
const inFlightIaInspect = new Map<string, Promise<IaInspectResult>>();
const inFlightResolveFormats = new Map<string, Promise<unknown>>();
const inFlightQuickPreview = new Map<string, Promise<unknown>>();
const inFlightMetadataRequests = new Map<string, Promise<RemoteMetadataResult>>();
const inFlightOcrRequests = new Map<string, Promise<{ blocks: unknown[] }>>();
const inFlightGlobalWebSearch = new Map<string, Promise<WorldBookResult[]>>();
const inFlightSuggestionResolve = new Map<string, Promise<WorldBookResult | null>>();

const PROXY_CACHE_DIR = path.join(os.tmpdir(), 'bhashabook-proxy-cache');
const PROXY_CACHE_TTL_MS = 30 * 60 * 1000;
const PROXY_CACHE_MAX_FILE_BYTES = 50 * 1024 * 1024;
const PROXY_CACHE_MAX_TOTAL_BYTES = 300 * 1024 * 1024;

interface ProxyDiskCacheEntry {
  key: string;
  filePath: string;
  size: number;
  contentType: string;
  timestamp: number;
}

const proxyDiskCache = new Map<string, ProxyDiskCacheEntry>();
let proxyDiskCacheTotalBytes = 0;

try {
  fs.mkdirSync(PROXY_CACHE_DIR, { recursive: true });
} catch {
  // Ignore cache dir creation issues; proxy works without disk cache
}

function hashProxyKey(url: string): string {
  return crypto.createHash('sha256').update(url).digest('hex');
}

function evictProxyCacheIfNeeded(incomingSize: number): void {
  const now = Date.now();
  for (const [k, entry] of proxyDiskCache.entries()) {
    if (now - entry.timestamp > PROXY_CACHE_TTL_MS) {
      proxyDiskCache.delete(k);
      proxyDiskCacheTotalBytes = Math.max(0, proxyDiskCacheTotalBytes - entry.size);
      fs.promises.unlink(entry.filePath).catch(() => {});
    }
  }
  while (
    proxyDiskCache.size > 0 &&
    proxyDiskCacheTotalBytes + incomingSize > PROXY_CACHE_MAX_TOTAL_BYTES
  ) {
    const oldestKey = proxyDiskCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = proxyDiskCache.get(oldestKey);
    proxyDiskCache.delete(oldestKey);
    if (oldest) {
      proxyDiskCacheTotalBytes = Math.max(0, proxyDiskCacheTotalBytes - oldest.size);
      fs.promises.unlink(oldest.filePath).catch(() => {});
    }
  }
}

function getCached<T>(map: Map<string, CacheEntry<unknown>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  const now = Date.now();
  if ((entry.expiresAt && now > entry.expiresAt) || now - entry.timestamp > WORLD_SEARCH_CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached<T>(
  map: Map<string, CacheEntry<unknown>>,
  key: string,
  data: T,
  ttlMs = WORLD_SEARCH_CACHE_TTL_MS
): void {
  if (map.size > 120) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  const now = Date.now();
  map.set(key, { timestamp: now, expiresAt: now + ttlMs, data });
}

function resolveListenConfig() {
  const args = process.argv.slice(2);
  let cliPort: number | undefined;
  let cliHost: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === '--port' || a === '-p') && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) cliPort = parsed;
      i++;
    } else if (a.startsWith('--port=')) {
      const parsed = Number(a.slice(7));
      if (Number.isFinite(parsed) && parsed > 0) cliPort = parsed;
    } else if (a === '--host' && args[i + 1]) {
      cliHost = args[i + 1];
      i++;
    } else if (a.startsWith('--host=')) {
      cliHost = a.slice(7);
    }
  }

  const distIndexPath = path.resolve(__dirname, 'dist', 'index.html');
  const hasDistBuild = fs.existsSync(distIndexPath);
  const explicitlyDev =
    process.env.NODE_ENV === 'development' ||
    process.env.npm_lifecycle_event === 'dev';
  const explicitlyProd =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start';
  const isProd =
    !explicitlyDev &&
    hasDistBuild &&
    (explicitlyProd || Boolean(process.env.K_SERVICE));
  const envPort = Number(process.env.PORT);
  // In development, nginx owns container PORT=8080; prefer CLI --port or 3000
  const PORT =
    cliPort ??
    (!isProd && envPort === 8080 ? 3000 : Number.isFinite(envPort) && envPort > 0 ? envPort : 3000);
  const HOST = cliHost || '0.0.0.0';
  return { PORT, HOST, isProd };
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'microphone=(self), autoplay=(self), identity-credentials-get=(self "https://accounts.google.com")'
    );
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const corsAllowlist = process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGINS || '';
    if (reqOrigin && isCorsOriginAllowed(reqOrigin, corsAllowlist)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    } else if (!corsAllowlist) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Cloudflare-Signature, Range'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-TTS-Engine, X-TTS-Model, X-BhashaBook-OCR-Cache, Content-Range, Accept-Ranges'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(createHttpCompressionMiddleware(1024));
  app.use(
    express.json({
      limit: '16mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  const { PORT, HOST, isProd } = resolveListenConfig();

  let cachedGeminiKey = '';
  let cachedGeminiClient: GoogleGenAI | null = null;
  let cachedTtsGeminiClient: GoogleGenAI | null = null;
  let cachedLiveGeminiClient: GoogleGenAI | null = null;
  const getServerGeminiClient = (): GoogleGenAI | null => {
    const key = (process.env.GEMINI_API_KEY || '').trim();
    if (!key) return null;
    if (!cachedGeminiClient || cachedGeminiKey !== key) {
      cachedGeminiKey = key;
      cachedGeminiClient = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      cachedTtsGeminiClient = new GoogleGenAI({
        apiKey: key,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      cachedLiveGeminiClient = new GoogleGenAI({
        apiKey: key,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return cachedGeminiClient;
  };
  const getServerTtsGeminiClient = (): GoogleGenAI | null => {
    getServerGeminiClient();
    return cachedTtsGeminiClient;
  };
  const getServerLiveGeminiClient = (): GoogleGenAI | null => {
    getServerGeminiClient();
    return cachedLiveGeminiClient;
  };

  const legacyPdfWorkerFile = path.join(
    __dirname,
    'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'
  );
  const modernPdfWorkerFile = path.join(__dirname, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs');
  const pdfWorkerFile = fs.existsSync(legacyPdfWorkerFile)
    ? legacyPdfWorkerFile
    : modernPdfWorkerFile;
  const pdfStandardFontsDir = path.join(__dirname, 'node_modules/pdfjs-dist/standard_fonts');
  const pdfCmapsDir = path.join(__dirname, 'node_modules/pdfjs-dist/cmaps');
  const pdfWasmDir = path.join(__dirname, 'node_modules/pdfjs-dist/wasm');
  const pdfIccsDir = path.join(__dirname, 'node_modules/pdfjs-dist/iccs');
  const corsSetHeaders = (res: express.Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
  };

  if (fs.existsSync(pdfWorkerFile)) {
    app.get('/pdfjs/pdf.worker.min.mjs', (_req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.sendFile(pdfWorkerFile);
    });
  }
  if (fs.existsSync(pdfStandardFontsDir)) {
    app.use(
      '/pdfjs/standard_fonts',
      express.static(pdfStandardFontsDir, { maxAge: '7d', setHeaders: corsSetHeaders })
    );
  }
  if (fs.existsSync(pdfCmapsDir)) {
    app.use('/pdfjs/cmaps', express.static(pdfCmapsDir, { maxAge: '7d', setHeaders: corsSetHeaders }));
  }
  if (fs.existsSync(pdfWasmDir)) {
    app.use(
      '/pdfjs/wasm',
      express.static(pdfWasmDir, {
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          res.setHeader('Access-Control-Allow-Origin', '*');
          if (filePath.endsWith('.wasm')) {
            res.setHeader('Content-Type', 'application/wasm');
          }
        },
      })
    );
  }
  if (fs.existsSync(pdfIccsDir)) {
    app.use('/pdfjs/iccs', express.static(pdfIccsDir, { maxAge: '7d', setHeaders: corsSetHeaders }));
  }

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      runtime: 'node-express',
      port: PORT,
      mode: isProd ? 'production' : 'development',
      capabilities: {
        ai: Boolean((process.env.GEMINI_API_KEY || '').trim()),
        cloudflareWorkflows: Boolean(
          (process.env.ACCOUNT_ID || '').trim() && (process.env.API_TOKEN || '').trim()
        ),
        razorpay: Boolean((process.env.RAZORPAY_KEY_SECRET || '').trim()),
      },
    });
  });

  /**
   * Server-side Pro Subscription Verification endpoint (/api/verifySubscription).
   * Validates Firebase ID token (when signed in), verifies Razorpay HMAC-SHA256 signature
   * if RAZORPAY_KEY_SECRET is configured, and returns a signed 64-hex proofToken.
   */
  app.post('/api/verifySubscription', async (req, res) => {
    const tokenInfo = await verifyFirebaseBearerToken(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    );
    if (tokenInfo.present && tokenInfo.error) {
      res.status(401).json({ verified: false, error: tokenInfo.error });
      return;
    }

    const plan = req.body?.plan === 'yearly' ? 'yearly' : req.body?.plan === 'monthly' ? 'monthly' : null;
    const method = req.body?.method === 'razorpay' ? 'razorpay' : req.body?.method === 'upi' ? 'upi' : null;
    const rawRef = typeof req.body?.paymentRef === 'string' ? req.body.paymentRef.trim() : '';
    const razorpayOrderId =
      typeof req.body?.razorpayOrderId === 'string' ? req.body.razorpayOrderId.trim() : '';
    const razorpaySignature =
      typeof req.body?.razorpaySignature === 'string' ? req.body.razorpaySignature.trim() : '';

    if (!plan || !method) {
      res.status(400).json({ verified: false, error: 'Valid subscription plan and payment method are required.' });
      return;
    }

    const cleanRef = (
      rawRef || `${method.toUpperCase()}-${Date.now().toString(36).toUpperCase()}`
    ).slice(0, 120);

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
      if (
        expectedBuf.length !== actualBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, actualBuf)
      ) {
        res.status(403).json({
          verified: false,
          error: 'Invalid Razorpay payment signature.',
        });
        return;
      }
    }

    const verifiedAt = Date.now();
    const proofToken = crypto
      .createHmac('sha256', SUBSCRIPTION_SIGNING_SECRET)
      .update(`${tokenInfo.uid || 'guest'}:${plan}:${cleanRef}:${verifiedAt}`)
      .digest('hex');

    res.json({
      verified: true,
      uid: tokenInfo.uid,
      plan,
      paymentRef: cleanRef,
      proofToken,
      verifiedAt,
    });
  });

  /**
   * Server-side Revenue & Affiliate Analytics endpoint (/api/logRevenueEvent).
   */
  app.post('/api/logRevenueEvent', async (req, res) => {
    const tokenInfo = await verifyFirebaseBearerToken(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    );
    if (tokenInfo.present && tokenInfo.error) {
      res.status(401).json({ error: tokenInfo.error });
      return;
    }

    const allowedTypes = new Set([
      'upgrade_click',
      'affiliate_click',
      'ad_impression',
      'direct_order_click',
    ]);
    const evType = typeof req.body?.type === 'string' ? req.body.type.trim() : '';
    if (!allowedTypes.has(evType)) {
      res.status(400).json({ error: 'Invalid revenue event type.' });
      return;
    }

    const cleanId = (
      typeof req.body?.id === 'string' && req.body.id.trim()
        ? req.body.id.trim()
        : `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    ).slice(0, 120);

    const record = {
      id: cleanId,
      uid: tokenInfo.uid,
      type: evType as 'upgrade_click' | 'affiliate_click' | 'ad_impression' | 'direct_order_click',
      platform: typeof req.body?.platform === 'string' ? req.body.platform.trim().slice(0, 32) : undefined,
      bookId: typeof req.body?.bookId === 'string' ? req.body.bookId.trim().slice(0, 128) : undefined,
      bookTitle: typeof req.body?.bookTitle === 'string' ? req.body.bookTitle.trim().slice(0, 240) : undefined,
      source: typeof req.body?.source === 'string' ? req.body.source.trim().slice(0, 64) : undefined,
      plan:
        req.body?.plan === 'monthly' || req.body?.plan === 'yearly' || req.body?.plan === 'free'
          ? req.body.plan
          : undefined,
      recordedAt: Date.now(),
    };

    serverRevenueEvents.unshift(record);
    if (serverRevenueEvents.length > MAX_SERVER_REVENUE_EVENTS) {
      serverRevenueEvents.length = MAX_SERVER_REVENUE_EVENTS;
    }

    res.status(201).json({ ok: true, id: record.id, recordedAt: record.recordedAt });
  });

  app.get('/api/logRevenueEvent', async (req, res) => {
    const tokenInfo = await verifyFirebaseBearerToken(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    );
    const byType: Record<string, number> = {
      upgrade_click: 0,
      affiliate_click: 0,
      ad_impression: 0,
      direct_order_click: 0,
    };
    for (const ev of serverRevenueEvents) {
      byType[ev.type] = (byType[ev.type] || 0) + 1;
    }
    const isAdmin =
      tokenInfo.emailVerified &&
      tokenInfo.email?.toLowerCase() === ADMIN_PRIMARY_EMAIL.toLowerCase();

    if (!isAdmin) {
      res.json({ totalEvents: serverRevenueEvents.length, byType });
      return;
    }

    res.json({
      totalEvents: serverRevenueEvents.length,
      byType,
      events: serverRevenueEvents.slice(0, 100),
    });
  });

  /**
   * Admin Book Workflow Approval endpoint (/api/admin/books/:instanceId/approve).
   * Verifies Firebase ID token (works on Starter Tier without IAM), enforces verified admin email,
   * and triggers Cloudflare Workflows sendEvent API (`type: 'book-approval'`).
   */
  app.post('/api/admin/books/:instanceId/approve', async (req, res) => {
    const tokenInfo = await verifyFirebaseBearerToken(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    );
    if (!tokenInfo.present || tokenInfo.error || !tokenInfo.uid) {
      res.status(401).json({
        ok: false,
        error: tokenInfo.error || 'Admin Bearer token is required.',
      });
      return;
    }

    const isAdmin =
      tokenInfo.emailVerified &&
      tokenInfo.email?.toLowerCase() === ADMIN_PRIMARY_EMAIL.toLowerCase();
    if (!isAdmin) {
      res.status(403).json({
        ok: false,
        error: 'Verified administrator access is required to approve book workflows.',
      });
      return;
    }

    const instanceId = typeof req.params.instanceId === 'string' ? req.params.instanceId.trim() : '';
    if (!isValidSafeIdentifier(instanceId)) {
      res.status(400).json({ ok: false, error: 'Invalid workflow instanceId parameter.' });
      return;
    }

    const { accountId, apiToken, workflowName } = resolveCloudflareWorkflowConfig(process.env);

    if (!accountId || !apiToken) {
      res.status(503).json({
        ok: false,
        error:
          'Cloudflare Workflows API credentials (ACCOUNT_ID / API_TOKEN) are not configured on the server.',
      });
      return;
    }

    let sendEventUrl: string;
    try {
      sendEventUrl = buildCloudflareWorkflowSendEventUrl({
        accountId,
        workflowName,
        instanceId,
        eventType: 'book-approval',
      });
    } catch {
      res.status(400).json({ ok: false, error: 'Invalid Cloudflare workflow identifier.' });
      return;
    }

    const approved = req.body?.approved !== false;
    const editedDescription =
      typeof req.body?.editedDescription === 'string'
        ? req.body.editedDescription.trim().slice(0, 1800)
        : undefined;
    const notes =
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 500) : undefined;

    try {
      const cfRes = await fetch(sendEventUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          approved,
          reviewerEmail: tokenInfo.email,
          editedDescription,
          notes,
        }),
      });
      const cfPayload = (await cfRes.json().catch(() => ({}))) as {
        success?: boolean;
        errors?: Array<{ message?: string }>;
        result?: unknown;
      };
      if (!cfRes.ok || cfPayload.success === false) {
        const cfMsg =
          cfPayload.errors?.[0]?.message || `Cloudflare sendEvent failed (${cfRes.status}).`;
        res.status(cfRes.status >= 400 ? cfRes.status : 502).json({
          ok: false,
          error: cfMsg,
        });
        return;
      }

      res.json({
        ok: true,
        instanceId,
        approved,
        reviewerEmail: tokenInfo.email,
        cloudflareResult: cfPayload.result ?? null,
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Failed to reach Cloudflare Workflows sendEvent API.',
      });
    }
  });

  /**
   * Cloudflare Workflow Publish Webhook (/api/workflows/publish-book).
   * Verifies constant-time HMAC-SHA256 signature (`x-workflow-signature`), validates payload bounds,
   * and stages approved catalog records for client-side Firebase SDK persistence (`/books_catalog/{bookId}`).
   */
  app.post('/api/workflows/publish-book', (req, res) => {
    const rawBody =
      (req as express.Request & { rawBody?: Buffer }).rawBody ??
      Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');

    const { webhookSecret } = resolveCloudflareWorkflowConfig(process.env);
    const sigHeaderRaw =
      req.headers['x-workflow-signature'] ??
      req.headers['x-signature'] ??
      req.headers['x-hub-signature-256'];

    const sigCheck = verifyWorkflowHmacSignature({
      rawBody,
      signatureHeader: typeof sigHeaderRaw === 'string' ? sigHeaderRaw : undefined,
      timestampHeader:
        typeof req.headers['x-workflow-timestamp'] === 'string'
          ? req.headers['x-workflow-timestamp']
          : undefined,
      secret: webhookSecret,
    });

    if (!sigCheck.valid) {
      res.status(sigCheck.status).json({ ok: false, error: sigCheck.error });
      return;
    }

    const parsed = validateAndNormalizeStoreBookWebhookPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }

    if (pendingPublishedWorkflowBooks.size >= MAX_PENDING_WORKFLOW_BOOKS) {
      const oldestKey = pendingPublishedWorkflowBooks.keys().next().value;
      if (oldestKey) pendingPublishedWorkflowBooks.delete(oldestKey);
    }
    pendingPublishedWorkflowBooks.set(parsed.book.id, parsed.book);

    res.status(202).json({
      ok: true,
      bookId: parsed.book.id,
      status: 'verified_pending_client_sync',
      book: parsed.book,
    });
  });

  /**
   * Admin Client SDK Sync Helpers: retrieve HMAC-verified workflow books & acknowledge after Firestore write.
   */
  app.get('/api/admin/books/pending-publish', async (req, res) => {
    const tokenInfo = await verifyFirebaseBearerToken(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    );
    if (!tokenInfo.present || tokenInfo.error || !tokenInfo.uid) {
      res.status(401).json({ ok: false, error: tokenInfo.error || 'Bearer token required.' });
      return;
    }
    const isAdmin =
      tokenInfo.emailVerified &&
      tokenInfo.email?.toLowerCase() === ADMIN_PRIMARY_EMAIL.toLowerCase();
    if (!isAdmin) {
      res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      return;
    }

    res.json({
      ok: true,
      books: Array.from(pendingPublishedWorkflowBooks.values()),
    });
  });

  app.post('/api/admin/books/:bookId/ack-published', async (req, res) => {
    const tokenInfo = await verifyFirebaseBearerToken(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    );
    if (!tokenInfo.present || tokenInfo.error || !tokenInfo.uid) {
      res.status(401).json({ ok: false, error: tokenInfo.error || 'Bearer token required.' });
      return;
    }
    const isAdmin =
      tokenInfo.emailVerified &&
      tokenInfo.email?.toLowerCase() === ADMIN_PRIMARY_EMAIL.toLowerCase();
    if (!isAdmin) {
      res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      return;
    }

    const bookId = typeof req.params.bookId === 'string' ? req.params.bookId.trim() : '';
    if (!isValidSafeIdentifier(bookId)) {
      res.status(400).json({ ok: false, error: 'Invalid bookId parameter.' });
      return;
    }

    const removed = pendingPublishedWorkflowBooks.delete(bookId);
    res.json({ ok: true, bookId, acknowledged: removed });
  });

  async function smartQuerySpellCorrectServer(
    rawQuery: string,
    signal?: AbortSignal
  ): Promise<string | null> {
    const cleanQ = cleanBookSearchInput(rawQuery);
    if (!cleanQ || cleanQ.length < 3 || /^https?:\/\//i.test(cleanQ)) return null;

    const local = autocorrectBookSearchQuery(cleanQ);
    if (local.changed) return local.corrected;

    const key = cleanQ.toLowerCase();
    const cached = getCached<string | null>(spellCorrectionCache, key);
    if (cached !== undefined && cached !== null) {
      return cached;
    }

    const ai = getServerGeminiClient();
    if (!ai || signal?.aborted) return null;

    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-helium',
          store: false,
          system_instruction:
            'You correct spelling typos, spacing, or slightly misspelled author/book names in a global library search query. Return strictly JSON {"corrected":"<corrected query>"} — or {"corrected":""} if the query is already correctly spelled or unambiguous. Keep language natural and concise.',
          input: `Book search query: "${cleanQ}"`,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
      ]);
      if (!interaction || signal?.aborted) return null;

      const outputs = interaction as unknown as {
        outputs?: Array<{ text?: string }>;
        text?: string;
      };
      const rawText =
        outputs.outputs?.map((o) => o.text || '').join('\n').trim() ||
        outputs.text ||
        '';
      const parsed = parseStrictJsonObject(rawText) as { corrected?: string } | null;
      const candidate = cleanWhitespace(parsed?.corrected || '');
      if (
        candidate &&
        candidate.length >= 3 &&
        candidate.length <= 120 &&
        candidate.toLowerCase() !== cleanQ.toLowerCase()
      ) {
        setCached(spellCorrectionCache, key, candidate);
        return candidate;
      }
      setCached(spellCorrectionCache, key, null);
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Real-time title auto-suggestion endpoint delegating to the modular library adapter aggregator.
   */
  app.get('/api/world-suggest', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim() : 'All Books';
    const lang =
      typeof req.query.lang === 'string' && req.query.lang.trim() ? req.query.lang.trim() : 'all';
    const exactQuery = req.query.exactQuery === '1' || req.query.exactQuery === 'true';
    if (query.length < 2) {
      res.json({ suggestions: [] });
      return;
    }

    const localSpell = !exactQuery
      ? autocorrectBookSearchQuery(query)
      : { corrected: query, changed: false, replacements: [] };
    const effectiveSuggestQ = localSpell.changed ? localSpell.corrected : query;

    const cacheKey = `${effectiveSuggestQ.toLowerCase()}::${rawCat.toLowerCase()}::${lang.toLowerCase()}`;
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    const cached = getCached<{ suggestions: unknown[]; correctedQuery?: string }>(worldSuggestCache, cacheKey);
    if (cached) {
      res.setHeader('X-BhashaBook-Suggest-Cache', 'HIT');
      res.json(cached);
      return;
    }
    res.setHeader('X-BhashaBook-Suggest-Cache', 'MISS');

    let suggestions = await aggregateBookTitleSuggestions(
      effectiveSuggestQ,
      rawCat,
      undefined,
      undefined,
      lang
    );
    let correctedUsed = localSpell.changed ? localSpell.corrected : undefined;

    if (suggestions.length === 0 && !exactQuery && !localSpell.changed) {
      const aiFixed = await smartQuerySpellCorrectServer(effectiveSuggestQ);
      if (aiFixed) {
        const retried = await aggregateBookTitleSuggestions(
          aiFixed,
          rawCat,
          undefined,
          undefined,
          lang
        );
        if (retried.length > 0) {
          suggestions = retried;
          correctedUsed = aiFixed;
        }
      }
    }

    const payload = {
      suggestions,
      ...(correctedUsed ? { correctedQuery: correctedUsed } : {}),
    };
    if (suggestions.length > 0) {
      setCached(worldSuggestCache, cacheKey, payload);
    }
    res.json(payload);
  });

  function hasMatchingBookInResults(
    results: WorldBookResult[],
    candTitle: string,
    candAuthor?: string,
    candId?: string,
    candIaId?: string
  ): boolean {
    if (candId && results.some((b) => b.id === candId)) {
      return true;
    }
    const normCandTitle = cleanBookSearchInput(candTitle)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[:(\[].*$/, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    if (!normCandTitle) return false;
    const candVol = extractNormalizedVolumeKey(candTitle, undefined, candIaId);
    const candSurname = (candAuthor || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .trim()
      .split(/\s+/)
      .slice(-1)[0];

    return results.some((book) => {
      const bookVol = extractNormalizedVolumeKey(book.title, book.volumeInfo, book.iaIdentifier);
      if (candVol && bookVol && candVol !== bookVol) return false;
      const normBookTitle = cleanBookSearchInput(book.title)
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[:(\[].*$/, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
      if (!normBookTitle) return false;
      const isExact = normBookTitle === normCandTitle;
      const isLongOverlap =
        Math.min(normBookTitle.length, normCandTitle.length) >= 10 &&
        (normBookTitle.includes(normCandTitle) || normCandTitle.includes(normBookTitle));
      if (!isExact && !isLongOverlap) return false;
      if (!candSurname || candSurname.length < 3 || candSurname === 'unknown' || candSurname === 'author') {
        return isExact;
      }
      const normAuth = (book.author || '').toLowerCase();
      return normAuth.includes(candSurname) || normAuth.includes('unknown') || normAuth.includes('archive');
    });
  }

  function rankServerBookResults(
    items: WorldBookResult[],
    cleanQuery: string,
    resolvedCat: string,
    lang: string
  ): WorldBookResult[] {
    const seen = new Set<string>();
    const unique: WorldBookResult[] = [];
    for (const item of items) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      const parentTitle = item.parentTitle || extractParentBookTitle(item.title);
      const authDedup = normalizeAuthorNameForMatch(item.author || '').dedupKey;
      const volOrder =
        typeof item.volumeSortOrder === 'number'
          ? item.volumeSortOrder
          : extractVolumeSortOrder(item.title, item.volumeInfo, item.iaIdentifier);
      const volInfo =
        item.volumeInfo ||
        formatVolumeBadgeLabel(undefined, item.title, item.iaIdentifier);
      const edInfo = item.edition || extractNormalizedEditionKey(item.title);
      const seriesGroupKey =
        item.seriesGroupKey ||
        `${normalizeSearchText(parentTitle) || normalizeSearchText(item.title)}::${authDedup}`;
      unique.push({
        ...item,
        parentTitle,
        seriesGroupKey,
        volumeSortOrder: volOrder,
        ...(volInfo ? { volumeInfo: volInfo } : {}),
        ...(edInfo && !item.edition ? { edition: item.edition } : {}),
      });
    }
    if (unique.length <= 1) return unique;
    if (!cleanQuery || cleanQuery.length < 2) {
      return unique.sort((a, b) => (b.downloadCount || 0) - (a.downloadCount || 0));
    }

    const scoreMap = new Map<string, number>();
    const groupMaxScore = new Map<string, number>();
    const groupMaxDl = new Map<string, number>();
    for (const entry of unique) {
      const s = scoreWorldBookRelevance(entry, cleanQuery, resolvedCat, lang);
      scoreMap.set(entry.id, s);
      const gk = entry.seriesGroupKey!;
      const prev = groupMaxScore.get(gk);
      if (prev === undefined || s > prev) groupMaxScore.set(gk, s);
      groupMaxDl.set(gk, Math.max(groupMaxDl.get(gk) || 0, entry.downloadCount || 0));
    }

    return unique.sort((a, b) => {
      const ga = a.seriesGroupKey!;
      const gb = b.seriesGroupKey!;
      if (ga !== gb) {
        const grpDiff = (groupMaxScore.get(gb) || 0) - (groupMaxScore.get(ga) || 0);
        if (grpDiff !== 0) return grpDiff;
        const dlDiff = (groupMaxDl.get(gb) || 0) - (groupMaxDl.get(ga) || 0);
        if (dlDiff !== 0) return dlDiff;
      } else {
        const ordA = a.volumeSortOrder ?? 0;
        const ordB = b.volumeSortOrder ?? 0;
        if (ordA !== ordB) return ordA - ordB;
      }
      const diff = (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0);
      if (diff !== 0) return diff;
      return (b.downloadCount || 0) - (a.downloadCount || 0);
    });
  }

  /**
   * High-speed federated world book search across modular external library adapters.
   * Exposed at both /api/world-search and /api/searchBooksProxy.
   * Uses bounded cache + single-flight request coalescing for zero redundant upstream calls.
   */
  app.get(['/api/world-search', '/api/searchBooksProxy'], async (req, res) => {
    const rawUserQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const exactQueryMode = req.query.exactQuery === '1' || req.query.exactQuery === 'true';
    const localCorrection = !exactQueryMode
      ? autocorrectBookSearchQuery(rawUserQuery)
      : { corrected: rawUserQuery, changed: false, replacements: [] };
    const query = localCorrection.changed ? localCorrection.corrected : rawUserQuery;
    const cleanQGlobal = cleanBookSearchInput(query);
    let activeCorrection: QueryCorrectionInfo | undefined = localCorrection.changed
      ? {
          originalQuery: rawUserQuery,
          correctedQuery: localCorrection.corrected,
          wasAutoCorrected: true,
          reason: 'spelling',
        }
      : undefined;

    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim() : 'All Books';
    const disableAutoGenre = req.query.autoGenre === '0' || req.query.autoGenre === 'false';
    const strictCategory = req.query.strictCategory === '1' || req.query.strictCategory === 'true';
    const resolvedCat = disableAutoGenre
      ? rawCat || 'All Books'
      : identifyPrimaryGenre(query, rawCat, WORLD_BOOK_CATEGORIES);
    const lang =
      typeof req.query.lang === 'string' && req.query.lang.trim() ? req.query.lang.trim() : 'all';
    const page = Math.max(1, Math.min(20, Math.floor(Number(req.query.page) || 1)));
    const rawSources = typeof req.query.sources === 'string' ? req.query.sources.trim() : '';
    const allAdapters = defaultLibraryRegistry.list();
    const requestedAdapterIds = rawSources
      ? new Set(
          rawSources
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      : null;
    const selectedAdapters = requestedAdapterIds
      ? allAdapters.filter((a) => requestedAdapterIds.has(a.id))
      : allAdapters;

    const wantsExplicitGlobalWeb =
      Boolean(requestedAdapterIds?.has('globalWeb')) || req.query.globalWeb === '1';
    const isSelectiveRetry = Boolean(
      requestedAdapterIds && (selectedAdapters.length > 0 || requestedAdapterIds.has('globalWeb'))
    );
    const cacheKey = `${rawUserQuery.toLowerCase()}::${resolvedCat.toLowerCase()}::${lang.toLowerCase()}::p${page}${
      exactQueryMode ? '::exact' : ''
    }`;
    const formattedCacheKey = `${cacheKey}::${strictCategory ? 's1' : 's0'}::${disableAutoGenre ? 'ag0' : 'ag1'}`;

    type SuggestPayload = {
      suggestions: Array<{
        id: string;
        title: string;
        author: string;
        category?: string;
        coverUrl?: string;
        publishedYear?: number;
        source: string;
        iaIdentifier?: string;
        formats?: WorldBookResult['formats'];
        previewUrl?: string;
        language?: string;
        pageCount?: number;
        book?: WorldBookResult;
      }>;
    };

    type WorldSearchPayload = Awaited<ReturnType<typeof aggregateWorldBookSearch>>;

    const formatStrictPayload = <
      T extends {
        results: WorldBookResult[];
        queryCorrection?: QueryCorrectionInfo;
      },
    >(
      payload: T
    ) => {
      const rankQ = payload.queryCorrection?.wasAutoCorrected
        ? cleanBookSearchInput(payload.queryCorrection.correctedQuery)
        : cleanQGlobal;
      const filteredResults =
        strictCategory && resolvedCat !== 'All Books'
          ? filterBooksStrictlyByGenre(payload.results, resolvedCat)
          : payload.results;
      return {
        ...payload,
        results: rankServerBookResults(filteredResults, rankQ, resolvedCat, lang),
        resolvedCategory: resolvedCat,
      };
    };

    const startEagerEnrichment = (signal?: AbortSignal) => {
      if (cleanQGlobal.length < 2 || page > 1 || isSelectiveRetry) {
        return null;
      }
      const suggestCacheKey = `${cleanQGlobal.toLowerCase()}::${(rawCat || 'All Books').toLowerCase()}::${lang.toLowerCase()}`;
      const cachedSuggest =
        getCached<SuggestPayload>(worldSuggestCache, suggestCacheKey) ||
        getCached<SuggestPayload>(worldSuggestCache, `${cleanQGlobal.toLowerCase()}::all books::${lang.toLowerCase()}`);

      const suggestPromise: Promise<SuggestPayload['suggestions']> = cachedSuggest?.suggestions?.length
        ? Promise.resolve(cachedSuggest.suggestions)
        : aggregateBookTitleSuggestions(query, rawCat || 'All Books', signal, undefined, lang)
            .then((items) => {
              if (items.length > 0) {
                setCached(worldSuggestCache, suggestCacheKey, { suggestions: items });
              }
              return items;
            })
            .catch(() => []);

      const globalWebPromise: Promise<WorldBookResult[]> | null =
        req.query.globalWeb !== '0'
          ? searchGlobalWebBooksAndScans(cleanQGlobal, lang, signal).catch(() => [])
          : null;

      return { suggestPromise, globalWebPromise };
    };

    const augmentWithGlobalAndSuggestions = async (
      payload: WorldSearchPayload,
      eager?: ReturnType<typeof startEagerEnrichment>,
      signal?: AbortSignal
    ): Promise<WorldSearchPayload> => {
      const cleanQ = cleanQGlobal;
      if (cleanQ.length < 2 || page > 1 || signal?.aborted) {
        return {
          ...payload,
          ...(activeCorrection ? { queryCorrection: activeCorrection } : {}),
        };
      }

      const strongMatchCount = payload.results.filter(
        (b) => classifyTitleMatch(b.title, b.author, cleanQ).score >= 50_000
      ).length;

      const tasks: Array<Promise<void>> = [];
      const extraBooks: WorldBookResult[] = [];
      let globalWebAddedCount = 0;
      let globalWebRan = false;

      // 1) Reconcile ALL top Matching Book Titles suggestions (not capped at 3) missing from All Categories
      const suggestList = eager?.suggestPromise
        ? await Promise.race([
            eager.suggestPromise,
            new Promise<SuggestPayload['suggestions']>((resolve) =>
              setTimeout(() => resolve([]), 1600)
            ),
          ])
        : [];

      if (suggestList.length > 0) {
        const missingTop = suggestList
          .filter(
            (s) =>
              !hasMatchingBookInResults(
                payload.results,
                s.title,
                s.author,
                s.id,
                s.iaIdentifier
              )
          )
          .slice(0, 16);

        for (const cand of missingTop) {
          if (cand.book) {
            const valid = normalizeAndValidateWorldBook(cand.book, resolvedCat);
            if (valid) {
              extraBooks.push(valid);
              continue;
            }
          }
          tasks.push(
            (async () => {
              try {
                const resolved = await resolveSuggestionToWorldBook(cand, resolvedCat, lang);
                if (resolved) {
                  extraBooks.push(resolved);
                }
              } catch {
                // Non-fatal suggestion resolution failure
              }
            })()
          );
        }
      }

      // 2) Merge parallel Global Web & Digital Library Scan results started at t=0
      const hasNonEnglishLangOrScript =
        (lang !== 'all' && lang !== 'en') || /[^\x00-\x7F]/.test(cleanQ);
      const shouldIncludeGlobalWeb =
        req.query.globalWeb !== '0' &&
        (wantsExplicitGlobalWeb ||
          strongMatchCount < 10 ||
          payload.results.length < 14 ||
          hasNonEnglishLangOrScript);

      if (shouldIncludeGlobalWeb && eager?.globalWebPromise) {
        globalWebRan = true;
        tasks.push(
          (async () => {
            const webBooks = await eager.globalWebPromise!;
            globalWebAddedCount = webBooks.length;
            extraBooks.push(...webBooks);
          })()
        );
      }

      if (tasks.length > 0) {
        await Promise.race([
          Promise.allSettled(tasks),
          new Promise<void>((resolve) => setTimeout(resolve, 6500)),
        ]);
      }

      const validExtras = filterVerifiedWorkingResults(extraBooks, resolvedCat);
      const mergedIds = new Set(payload.results.map((r) => r.id));
      const newOnes = validExtras.filter((b) => {
        if (mergedIds.has(b.id)) return false;
        mergedIds.add(b.id);
        return true;
      });
      let combinedResults = [...newOnes, ...payload.results];
      let rankingQ = cleanQ;

      // 3) Smart AI spell/title fallback when primary search returned sparse or 0 title matches
      const postStrongCount = combinedResults.filter(
        (b) => classifyTitleMatch(b.title, b.author, cleanQ).score >= 25_000
      ).length;
      if (
        !exactQueryMode &&
        !isSelectiveRetry &&
        !activeCorrection &&
        cleanQ.length >= 3 &&
        (combinedResults.length < 2 || postStrongCount === 0)
      ) {
        const aiCorrected = await smartQuerySpellCorrectServer(cleanQ, signal);
        if (aiCorrected && !signal?.aborted) {
          try {
            const correctedPayload = await aggregateWorldBookSearch(
              aiCorrected,
              resolvedCat,
              signal,
              selectedAdapters,
              page,
              lang,
              4500
            );
            if (correctedPayload.results.length > 0) {
              activeCorrection = {
                originalQuery: rawUserQuery,
                correctedQuery: aiCorrected,
                wasAutoCorrected: true,
                reason: 'ai-spelling',
              };
              rankingQ = cleanBookSearchInput(aiCorrected);
              for (const b of correctedPayload.results) {
                if (!mergedIds.has(b.id)) {
                  mergedIds.add(b.id);
                  combinedResults.push(b);
                }
              }
            }
          } catch {
            // Keep existing results if spell-retry fails
          }
        }
      }

      if (newOnes.length === 0 && !globalWebRan && !activeCorrection) {
        return {
          ...payload,
          results: rankServerBookResults(payload.results, rankingQ, resolvedCat, lang),
        };
      }

      const rankedAll = rankServerBookResults(combinedResults, rankingQ, resolvedCat, lang);

      return {
        ...payload,
        results: rankedAll,
        ...(activeCorrection ? { queryCorrection: activeCorrection } : {}),
        sourceCounts: {
          ...payload.sourceCounts,
          globalWeb: (payload.sourceCounts.globalWeb || 0) + globalWebAddedCount,
        },
        sourceStatus: {
          ...payload.sourceStatus,
          ...(globalWebRan ? { globalWeb: 'ok' } : {}),
        },
      };
    };

    if (!isSelectiveRetry && !wantsExplicitGlobalWeb) {
      const formattedHit = getCached<unknown>(formattedWorldSearchCache, formattedCacheKey);
      if (formattedHit) {
        res.setHeader('X-BhashaBook-Search-Cache', 'HIT');
        res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
        res.json(formattedHit);
        return;
      }
      const cached = getCached<WorldSearchPayload>(worldSearchCache, cacheKey);
      if (cached) {
        const formatted = formatStrictPayload(cached);
        setCached(formattedWorldSearchCache, formattedCacheKey, formatted);
        res.setHeader('X-BhashaBook-Search-Cache', 'HIT');
        res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
        res.json(formatted);
        return;
      }
    }

    const streamMode = req.query.stream === '1' || req.query.stream === 'true';
    const flightKey = isSelectiveRetry
      ? `${cacheKey}::retry=${Array.from(requestedAdapterIds!).sort().join(',')}`
      : cacheKey;

    if (streamMode && !isSelectiveRetry) {
      const streamAbort = new AbortController();
      req.on('close', () => streamAbort.abort());

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-BhashaBook-Search-Cache', 'STREAM');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      // Kick off suggestion reconciliation + Global Web Scan immediately in parallel with adapters
      const eager = startEagerEnrichment(streamAbort.signal);

      const basePayload = await aggregateWorldBookSearch(
        query,
        resolvedCat,
        streamAbort.signal,
        selectedAdapters,
        page,
        lang,
        undefined,
        (partial) => {
          if (streamAbort.signal.aborted || res.writableEnded) return;
          try {
            const enrichedPartial = activeCorrection
              ? { ...partial, queryCorrection: activeCorrection }
              : partial;
            res.write(`${JSON.stringify({ type: 'partial', ...formatStrictPayload(enrichedPartial) })}\n`);
          } catch {
            streamAbort.abort();
          }
        }
      );

      if (!streamAbort.signal.aborted && !res.writableEnded && basePayload.results.length > 0) {
        try {
          const enrichedBase = activeCorrection
            ? { ...basePayload, queryCorrection: activeCorrection }
            : basePayload;
          res.write(`${JSON.stringify({ type: 'partial', ...formatStrictPayload(enrichedBase) })}\n`);
        } catch {
          streamAbort.abort();
        }
      }

      const payload = streamAbort.signal.aborted
        ? basePayload
        : await augmentWithGlobalAndSuggestions(basePayload, eager, streamAbort.signal);

      if (!streamAbort.signal.aborted && !res.writableEnded) {
        const statuses = Object.values(payload.sourceStatus);
        const hasAnyError = statuses.includes('error');
        const okSourceCount = statuses.filter((s) => s === 'ok').length;
        const cacheTtl = !hasAnyError ? WORLD_SEARCH_CACHE_TTL_MS : 90 * 1000;
        const formattedPayload = formatStrictPayload(payload);
        if (payload.results.length > 0 && (!hasAnyError || okSourceCount >= 2)) {
          setCached(worldSearchCache, cacheKey, payload, cacheTtl);
          if (!wantsExplicitGlobalWeb) {
            setCached(formattedWorldSearchCache, formattedCacheKey, formattedPayload, cacheTtl);
          }
        }
        res.write(`${JSON.stringify({ type: 'done', ...formattedPayload })}\n`);
        res.end();
      }
      return;
    }

    let pending = inFlightWorldSearch.get(flightKey) as Promise<WorldSearchPayload> | undefined;
    if (!pending) {
      pending = (async (): Promise<WorldSearchPayload> => {
        try {
          const eager = startEagerEnrichment();
          const basePayload =
            wantsExplicitGlobalWeb && selectedAdapters.length === 0
              ? {
                  results: [],
                  sourceStatus: {
                    gutendex: 'ok',
                    openLibrary: 'ok',
                    internetArchive: 'ok',
                    loc: 'ok',
                    oapen: 'ok',
                    openStax: 'ok',
                    libreTexts: 'ok',
                    ncert: 'ok',
                    arxiv: 'ok',
                    ncbi: 'ok',
                    core: 'ok',
                    standardEbooks: 'ok',
                    googleBooks: 'ok',
                    wikisource: 'ok',
                    storyWeaver: 'ok',
                    wikimediaCommons: 'ok',
                    globalWeb: 'ok',
                  } as WorldSearchPayload['sourceStatus'],
                  sourceCounts: {
                    gutendex: 0,
                    openLibrary: 0,
                    internetArchive: 0,
                    loc: 0,
                    oapen: 0,
                    openStax: 0,
                    libreTexts: 0,
                    ncert: 0,
                    arxiv: 0,
                    ncbi: 0,
                    core: 0,
                    standardEbooks: 0,
                    googleBooks: 0,
                    wikisource: 0,
                    storyWeaver: 0,
                    wikimediaCommons: 0,
                    globalWeb: 0,
                  },
                }
              : await aggregateWorldBookSearch(
                  query,
                  resolvedCat,
                  undefined,
                  selectedAdapters,
                  page,
                  lang
                );
          const payload = await augmentWithGlobalAndSuggestions(basePayload, eager);
          if (isSelectiveRetry && requestedAdapterIds) {
            const filteredStatus = { ...payload.sourceStatus };
            const filteredCounts = { ...payload.sourceCounts };
            for (const key of Object.keys(filteredStatus) as Array<keyof typeof filteredStatus>) {
              if (!requestedAdapterIds.has(key)) {
                delete filteredStatus[key];
                delete filteredCounts[key];
              }
            }
            return {
              ...payload,
              sourceStatus: filteredStatus,
              sourceCounts: filteredCounts,
            };
          }
          const statuses = Object.values(payload.sourceStatus);
          const hasAnyError = statuses.includes('error');
          const okSourceCount = statuses.filter((s) => s === 'ok').length;
          if (payload.results.length > 0 && (!hasAnyError || okSourceCount >= 2)) {
            const cacheTtl = !hasAnyError ? WORLD_SEARCH_CACHE_TTL_MS : 90 * 1000;
            setCached(worldSearchCache, cacheKey, payload, cacheTtl);
          }
          return payload;
        } finally {
          inFlightWorldSearch.delete(flightKey);
        }
      })();
      inFlightWorldSearch.set(flightKey, pending);
    }

    const payload = await pending;
    const formattedPayload = formatStrictPayload(payload);
    const statuses = Object.values(payload.sourceStatus);
    const hasAnyError = statuses.includes('error');
    const okSourceCount = statuses.filter((s) => s === 'ok').length;
    if (!isSelectiveRetry && !wantsExplicitGlobalWeb && payload.results.length > 0 && (!hasAnyError || okSourceCount >= 2)) {
      const cacheTtl = !hasAnyError ? WORLD_SEARCH_CACHE_TTL_MS : 90 * 1000;
      setCached(formattedWorldSearchCache, formattedCacheKey, formattedPayload, cacheTtl);
    }
    res.setHeader('X-BhashaBook-Search-Cache', isSelectiveRetry ? 'RETRY' : 'MISS');
    res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
    res.json(formattedPayload);
  });

  /**
   * Lightweight PDF byte-range & Archive metadata page-count extractor.
   * Strictly validates external URLs via assertSafePublicUrl to prevent SSRF.
   */
  app.post('/api/extract-metadata', async (req, res) => {
    const rawPdfUrl = typeof req.body?.pdfUrl === 'string' ? req.body.pdfUrl.trim() : '';
    const rawIa = typeof req.body?.iaIdentifier === 'string' ? req.body.iaIdentifier.trim() : '';

    if (!rawPdfUrl && !rawIa) {
      res.status(400).json({ error: 'Provide either pdfUrl or iaIdentifier.' });
      return;
    }
    if (rawIa && !/^[a-zA-Z0-9._-]+$/.test(rawIa)) {
      res.status(400).json({ error: 'Invalid Internet Archive identifier format.' });
      return;
    }
    if (rawPdfUrl) {
      try {
        await assertSafePublicUrl(rawPdfUrl);
      } catch (err) {
        res.status(403).json({
          error: err instanceof Error ? err.message : 'Target URL is not permitted.',
        });
        return;
      }
    }

    const cacheKey = `${rawIa}::${rawPdfUrl}`;
    const cached = getCached<RemoteMetadataResult>(metadataExtractCache, cacheKey);
    if (cached) {
      res.setHeader('X-BhashaBook-Metadata-Cache', 'HIT');
      res.json(cached);
      return;
    }

    let pending = inFlightMetadataRequests.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const result = await extractRemoteDocumentMetadata(
            { pdfUrl: rawPdfUrl || undefined, iaIdentifier: rawIa || undefined },
            assertSafePublicUrl
          );
          if (result.pageCount && result.pageCount > 0) {
            setCached(metadataExtractCache, cacheKey, result);
          }
          return result;
        } finally {
          inFlightMetadataRequests.delete(cacheKey);
        }
      })();
      inFlightMetadataRequests.set(cacheKey, pending);
    }

    try {
      const result = await pending;
      res.setHeader('X-BhashaBook-Metadata-Cache', 'MISS');
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to extract document metadata.',
      });
    }
  });

  async function inspectInternetArchiveItem(id: string): Promise<IaInspectResult> {
    const cached = getCached<IaInspectResult>(iaItemCache, id);
    if (cached) return cached;

    const existing = inFlightIaInspect.get(id);
    if (existing) return existing;

    const pending = (async () => {
      try {
        const meta = await fetchJsonWithTimeout<{
          metadata?: {
            title?: string | string[];
            volume?: string | string[];
            'access-restricted-item'?: string;
            imagecount?: string | number;
            pages?: string | number;
            num_pages?: string | number;
          };
          files?: Array<{ name: string; format?: string; size?: string | number; private?: string | boolean }>;
        }>(`https://archive.org/metadata/${encodeURIComponent(id)}`, 3800);

        const rawItemTitle = Array.isArray(meta.metadata?.title)
          ? meta.metadata?.title[0]
          : meta.metadata?.title;
        const volMeta = detectPartialVolumeMarker(
          rawItemTitle ? String(rawItemTitle) : undefined,
          meta.metadata?.volume,
          id
        );
        const restricted =
          String(meta.metadata?.['access-restricted-item'] || '').toLowerCase() === 'true';
        const files = meta.files || [];
        const base = `https://archive.org/download/${encodeURIComponent(id)}`;

        const isPrivateFile = (f: { private?: string | boolean }) =>
          f.private === true || String(f.private || '').toLowerCase() === 'true';

        const pickBest = (predicate: (name: string, fmt: string) => boolean) => {
          const matches = files.filter((f) => {
            if (isPrivateFile(f)) return false;
            const lower = (f.name || '').toLowerCase();
            if (lower.includes('_encrypted') || lower.endsWith('.lcpdf')) return false;
            if (f.size !== undefined && Number(f.size) === 0) return false;
            return predicate(lower, (f.format || '').toLowerCase());
          });
          if (!matches.length) return undefined;
          matches.sort((a, b) => (a.name.length || 0) - (b.name.length || 0));
          return `${base}/${encodeURIComponent(matches[0].name).replace(/%2F/g, '/')}`;
        };

        const pickBestPdf = () => {
          const matches = files.filter((f) => {
            if (isPrivateFile(f)) return false;
            const lower = (f.name || '').toLowerCase();
            const fmt = (f.format || '').toLowerCase();
            if (lower.includes('_encrypted') || lower.endsWith('.lcpdf')) return false;
            if (f.size !== undefined && Number(f.size) === 0) return false;
            return (
              lower.endsWith('.pdf') ||
              fmt.includes('text pdf') ||
              fmt.includes('image container pdf') ||
              fmt === 'pdf'
            );
          });
          if (!matches.length) return undefined;

          const scorePdf = (f: { name: string; format?: string; size?: string | number }) => {
            const n = (f.name || '').toLowerCase();
            const fmt = (f.format || '').toLowerCase();
            const sz = Number(f.size || 0);
            let score = 0;
            if (!n.includes('_bw') && !fmt.includes('grayscale')) score += 1000;
            if (!/(?:sample|excerpt|preview|cover|toc|index|errata|frontmatter)/i.test(n)) {
              score += 800;
            }
            if (fmt === 'text pdf' || fmt === 'pdf' || fmt.includes('image container pdf')) {
              score += 400;
            } else if (fmt.includes('additional text pdf')) {
              score += 200;
            }
            if (Number.isFinite(sz) && sz > 0) {
              if (sz < 10_000) score -= 500;
              // Favor complete books (>250KB) over tiny supplementary PDFs; cap influence
              score += Math.min(350, Math.round(sz / (1024 * 64)));
            }
            return score;
          };

          matches.sort((a, b) => scorePdf(b) - scorePdf(a) || (a.name.length || 0) - (b.name.length || 0));
          return `${base}/${encodeURIComponent(matches[0].name).replace(/%2F/g, '/')}`;
        };

        const epub = restricted
          ? undefined
          : pickBest((n, fmt) => n.endsWith('.epub') || fmt.includes('epub'));
        const txt = restricted
          ? undefined
          : pickBest(
              (n, fmt) =>
                (n.endsWith('.txt') && !n.includes('_meta')) || fmt.includes('djvutxt') || fmt === 'text'
            );
        const pdf = restricted ? undefined : pickBestPdf();

        const metaAny = meta.metadata as Record<string, unknown> | undefined;
        const rawImgCount = Number(
          metaAny?.imagecount || metaAny?.pages || metaAny?.num_pages || 0
        );
        const exactPageCount =
          Number.isFinite(rawImgCount) && rawImgCount > 0 ? Math.round(rawImgCount) : undefined;
        const totalScanPages = exactPageCount ?? 24;

        const scanPageUrls = !restricted
          ? Array.from({ length: totalScanPages }, (_, idx) => `${base}/page/n${idx}_w900.jpg`)
          : undefined;

        const hasScanFiles = files.some((f) => {
          const fmt = (f.format || '').toLowerCase();
          return (
            fmt.includes('scandata') ||
            fmt.includes('jp2') ||
            fmt.includes('djvu') ||
            fmt.includes('image container pdf') ||
            fmt.includes('abbyy')
          );
        });
        const hasSearchableOcr = Boolean(
          !restricted &&
            (txt ||
              files.some((f) => {
                const fmt = (f.format || '').toLowerCase();
                return (
                  fmt.includes('text pdf') ||
                  fmt.includes('searchable pdf') ||
                  fmt.includes('abbyy') ||
                  fmt.includes('hocr') ||
                  fmt.includes('djvutxt')
                );
              }))
        );

        const result: IaInspectResult = {
          title: rawItemTitle ? String(rawItemTitle) : undefined,
          epub,
          txt,
          pdf,
          coverUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
          scanPageUrls,
          isPartialVolume: volMeta.isPartial || undefined,
          volumeInfo: volMeta.volumeLabel,
          pageCount: exactPageCount,
          isScanned: hasScanFiles || Boolean(exactPageCount && exactPageCount > 0),
          hasSearchableText: hasSearchableOcr,
          ocrAvailable: hasSearchableOcr,
          ocrTextUrl: txt,
        };
        setCached(iaItemCache, id, result);
        return result;
      } finally {
        inFlightIaInspect.delete(id);
      }
    })();

    inFlightIaInspect.set(id, pending);
    return pending;
  }

  async function verifyRemotePdfCandidate(rawUrl: string): Promise<boolean> {
    try {
      const { response: res } = await fetchWithSafeRedirects(
        rawUrl,
        {
          headers: {
            'User-Agent': 'BhashaBook/2.0 (+global-open-library)',
            Range: 'bytes=0-63',
          },
        },
        { validateUrl: assertSafePublicUrl, timeoutMs: 3200 }
      );
      if (!res.ok && res.status !== 206) {
        await res.body?.cancel().catch(() => {});
        return false;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        await res.body?.cancel().catch(() => {});
        return false;
      }
      if (ct.includes('application/pdf')) {
        await res.body?.cancel().catch(() => {});
        return true;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength < 5) return false;
      const head = new TextDecoder('latin1').decode(buf.slice(0, 16));
      return head.includes('%PDF-');
    } catch {
      return false;
    }
  }

  async function discoverOriginalPdfFromWebpage(rawUrl: string): Promise<{
    pdf?: string;
    epub?: string;
    txt?: string;
    iaIdentifier?: string;
    coverUrl?: string;
    title?: string;
    pageCount?: number;
    scanPageUrls?: string[];
  }> {
    const parsed = await assertSafePublicUrl(rawUrl);
    const href = parsed.toString();

    if (/\.pdf(\?|$)/i.test(parsed.pathname)) {
      return { pdf: href };
    }
    if (/\.epub(\?|$)/i.test(parsed.pathname)) {
      return { epub: href };
    }

    const iaDetailsMatch = parsed.hostname.includes('archive.org')
      ? parsed.pathname.match(/\/(?:details|download|stream)\/([a-zA-Z0-9._-]+)/)
      : null;
    if (iaDetailsMatch?.[1]) {
      const info = await inspectInternetArchiveItem(iaDetailsMatch[1]);
      return { ...info, iaIdentifier: iaDetailsMatch[1] };
    }

    // Wikimedia Commons File page -> exact upload.wikimedia.org PDF + thumbnail + page count
    if (parsed.hostname.includes('commons.wikimedia.org') && parsed.pathname.includes('/wiki/File:')) {
      try {
        const fileTitle = decodeURIComponent(parsed.pathname.slice(parsed.pathname.indexOf('/wiki/') + 6));
        const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
          fileTitle
        )}&prop=imageinfo&iiprop=url|size|mime|pagecount&iiurlwidth=400&format=json&origin=*`;
        const wmData = await fetchJsonWithTimeout<{
          query?: {
            pages?: Record<
              string,
              {
                title?: string;
                imageinfo?: Array<{
                  url?: string;
                  thumburl?: string;
                  mime?: string;
                  pagecount?: number;
                }>;
              }
            >;
          };
        }>(apiUrl, 3400);
        const wmPage = Object.values(wmData.query?.pages || {})[0];
        const info = wmPage?.imageinfo?.[0];
        if (info?.url && (info.mime === 'application/pdf' || /\.pdf(?:\?|$)/i.test(info.url))) {
          return {
            pdf: sanitizeExternalHttpUrl(info.url),
            coverUrl: sanitizeExternalHttpUrl(info.thumburl),
            title: wmPage?.title?.replace(/^File:/i, '').replace(/\.(?:pdf|djvu)$/i, '').replace(/_/g, ' '),
            pageCount:
              typeof info.pagecount === 'number' && info.pagecount > 0 ? Math.round(info.pagecount) : undefined,
          };
        }
      } catch {
        // Continue to HTML fallback
      }
    }

    const arxivMatch = parsed.hostname.includes('arxiv.org')
      ? parsed.pathname.match(/\/abs\/([^/?#]+)/)
      : null;
    if (arxivMatch?.[1]) {
      return { pdf: `https://arxiv.org/pdf/${arxivMatch[1]}.pdf` };
    }

    if (parsed.hostname.includes('openlibrary.org') && /^\/(works|books)\//.test(parsed.pathname)) {
      try {
        const jsonUrl = `https://openlibrary.org${parsed.pathname.replace(/\/$/, '')}.json`;
        const olData = await fetchJsonWithTimeout<{ ocaid?: string }>(jsonUrl, 3800);
        if (olData.ocaid && !/^bwb_/i.test(olData.ocaid)) {
          const info = await inspectInternetArchiveItem(olData.ocaid);
          if (!info.isPartialVolume && (info.pdf || info.scanPageUrls)) {
            return { ...info, iaIdentifier: olData.ocaid };
          }
        }
        if (parsed.pathname.startsWith('/works/')) {
          const eds = await fetchJsonWithTimeout<{
            entries?: Array<{ ocaid?: string; title?: string; number_of_pages?: number }>;
          }>(`https://openlibrary.org${parsed.pathname.replace(/\/$/, '')}/editions.json?limit=25`, 3800);
          const withOcaid = (eds.entries || []).filter((e) => Boolean(e.ocaid));
          withOcaid.sort((a, b) => {
            const aBwb = /^bwb_/i.test(a.ocaid || '') ? 1 : 0;
            const bBwb = /^bwb_/i.test(b.ocaid || '') ? 1 : 0;
            if (aBwb !== bBwb) return aBwb - bBwb;
            const aPart = detectPartialVolumeMarker(a.title, undefined, a.ocaid).isPartial ? 1 : 0;
            const bPart = detectPartialVolumeMarker(b.title, undefined, b.ocaid).isPartial ? 1 : 0;
            if (aPart !== bPart) return aPart - bPart;
            return (b.number_of_pages || 0) - (a.number_of_pages || 0);
          });
          for (const entry of withOcaid.slice(0, 3)) {
            const candidateId = entry.ocaid!;
            const info = await inspectInternetArchiveItem(candidateId);
            if (info.pdf || info.epub || info.txt) {
              return { ...info, iaIdentifier: candidateId };
            }
          }
        } else if (olData.ocaid) {
          const info = await inspectInternetArchiveItem(olData.ocaid);
          if (info.pdf || info.epub || info.txt) {
            return { ...info, iaIdentifier: olData.ocaid };
          }
        }
      } catch {
        // Fallback to HTML parsing below
      }
    }

    try {
      const { response: upstream, finalUrl } = await fetchWithSafeRedirects(
        href,
        {
          headers: { 'User-Agent': 'BhashaBook/2.0 (+global-open-library)' },
        },
        { validateUrl: assertSafePublicUrl, timeoutMs: 4200 }
      );
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        return {};
      }
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('pdf')) {
        await upstream.body?.cancel().catch(() => {});
        return { pdf: finalUrl || href };
      }
      if (!ct.includes('html')) {
        await upstream.body?.cancel().catch(() => {});
        return {};
      }

      const html = (await upstream.text()).slice(0, 450_000);
      const baseUri = finalUrl || href;
      const titleMatch = html.match(/<title[^>]*>([^<]{2,180})<\/title>/i);
      const pageTitle = titleMatch?.[1] ? cleanWhitespace(titleMatch[1].replace(/\s*[-|–].*$/, '')) : undefined;

      const metaPdfMatch = html.match(
        /<meta[^>]+name=["']citation_pdf_url["'][^>]+content=["']([^"']+)["']/i
      );
      if (metaPdfMatch?.[1]) {
        const candidate = sanitizeBookFormatUrl(new URL(metaPdfMatch[1], baseUri).toString(), 'pdf');
        if (candidate) return { pdf: candidate, title: pageTitle };
      }

      const iaEmbed = html.match(/archive\.org\/(?:details|download|stream)\/([a-zA-Z0-9._-]+)/i);
      if (iaEmbed?.[1]) {
        const info = await inspectInternetArchiveItem(iaEmbed[1]);
        if (info.pdf || info.epub || info.txt) {
          return { ...info, iaIdentifier: iaEmbed[1] };
        }
      }

      const rawPdfMatches = Array.from(
        html.matchAll(/(?:href|src|data)=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)
      );
      for (const m of rawPdfMatches.slice(0, 5)) {
        if (m[1] && !m[1].startsWith('javascript:')) {
          const resolved = sanitizeBookFormatUrl(new URL(m[1], baseUri).toString(), 'pdf');
          if (resolved && (await verifyRemotePdfCandidate(resolved))) {
            return { pdf: resolved, title: pageTitle };
          }
        }
      }

      // Escaped JSON PDF URLs inside scripts
      const escapedPdfMatch = html.match(/https?:\\\/\\\/[^"'\\]+\.pdf(?:\?[^"'\\]*)?/i);
      if (escapedPdfMatch?.[0]) {
        const unescaped = sanitizeBookFormatUrl(escapedPdfMatch[0].replace(/\\\//g, '/'), 'pdf');
        if (unescaped && (await verifyRemotePdfCandidate(unescaped))) {
          return { pdf: unescaped, title: pageTitle };
        }
      }

      // Direct EPUB fallback
      const epubMatches = Array.from(
        html.matchAll(/(?:href|src)=["']([^"']+\.epub(?:\?[^"']*)?)["']/gi)
      );
      for (const m of epubMatches.slice(0, 3)) {
        if (m[1] && !m[1].startsWith('javascript:')) {
          const resolved = sanitizeBookFormatUrl(new URL(m[1], baseUri).toString(), 'epub');
          if (resolved) return { epub: resolved, title: pageTitle };
        }
      }
    } catch {
      // Non-fatal webpage inspection error
    }

    return {};
  }

  /**
   * Universal Global Web & Digital Library Scan Engine.
   * Uses Gemini Search Grounding (gemini-helium + google_search tool) across every library,
   * university repository, Digital Library of India, Wikimedia Commons, HathiTrust, and open
   * web PDF archive worldwide, then verifies every candidate link before returning.
   */
  async function searchGlobalWebBooksAndScans(
    rawQuery: string,
    lang = 'all',
    signal?: AbortSignal
  ): Promise<WorldBookResult[]> {
    const cleanQ = cleanBookSearchInput(rawQuery);
    if (cleanQ.length < 2) return [];

    const normLang = (lang || 'all').trim().toLowerCase() || 'all';
    const cacheKey = `${cleanQ.toLowerCase()}::${normLang}`;
    const cached = getCached<WorldBookResult[]>(globalWebSearchCache, cacheKey);
    if (cached) return cached;

    const existingFlight = inFlightGlobalWebSearch.get(cacheKey);
    if (existingFlight) return existingFlight;

    const pending = (async (): Promise<WorldBookResult[]> => {
      try {
        interface RawWebCandidate {
          title?: string;
          author?: string;
          sourceSite?: string;
          url?: string;
          pdfUrl?: string;
          coverUrl?: string;
          year?: number | string;
          language?: string;
          description?: string;
          iaIdentifier?: string;
        }

        const candidates: RawWebCandidate[] = [];
        const directVerifiedBooks: WorldBookResult[] = [];

        const detectedScriptLang = detectQueryScriptLanguage(cleanQ);
        const effectiveLangHint =
          normLang !== 'all' && normLang !== 'auto'
            ? normalizeWorldLanguageCode(normLang)
            : detectedScriptLang || 'all';
        const langMeta =
          effectiveLangHint !== 'all' ? findWorldLanguage(effectiveLangHint) : undefined;
        const langClause = langMeta ? ` in ${langMeta.name} (${langMeta.shortLabel}) or matching language` : '';
        const wikiSubdomain = (
          effectiveLangHint !== 'all' ? effectiveLangHint : 'en'
        )
          .split('-')[0]
          .toLowerCase();

        // Run Gemini Search Grounding AND keyless worldwide library searchers in parallel
        await Promise.allSettled([
          // A) Gemini Search Grounding (global web & multilingual library locator)
          (async () => {
            const ai = getServerGeminiClient();
            if (!ai || signal?.aborted) return;
            try {
              const interaction = await Promise.race([
                ai.interactions.create({
                  model: 'gemini-helium',
                  store: false,
                  tools: [{ type: 'google_search' }],
                  system_instruction:
                    'You are a global multilingual digital librarian and original scanned book locator. Search worldwide archives in ALL languages—including Internet Archive, Digital Library of India, Rekhta, Kavita Kosh, Hindi Samay, Al-Maktaba Al-Shamela, Waqfeya, Gallica BnF, Europeana, Deutsche Digitale Bibliothek, Biblioteca Nacional, Aozora Bunko, Wikisource, Wikimedia Commons, Project Gutenberg, DOAB/OAPEN, HathiTrust, and university repositories—for original books and original scanned PDF/EPUB copies in their original language. NEVER fabricate URLs—only cite URLs found in your search results.',
                  input: `Find downloadable original books and original scanned PDF/EPUB copies in ANY language for "${cleanQ}"${langClause}. Return strict JSON with key "books": an array of up to 8 objects with fields: title, author, sourceSite, url, pdfUrl, coverUrl, year, language, description.`,
                }),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 6800)),
              ]);
              if (!interaction) return;

              const textChunks: string[] = [];
              const groundedUrls: Array<{ url: string; title?: string }> = [];
              const seenUrls = new Set<string>();
              const addGroundedUrl = (raw?: string, title?: string) => {
                const safe = sanitizeExternalHttpUrl(raw);
                if (!safe || seenUrls.has(safe)) return;
                seenUrls.add(safe);
                groundedUrls.push({ url: safe, title });
              };

              const outputs = interaction as unknown as {
                outputs?: Array<{
                  text?: string;
                  annotations?: Array<{ source?: string; url?: string; title?: string }>;
                }>;
                steps?: Array<{
                  type?: string;
                  content?: {
                    text?: string;
                    annotations?: Array<{ source?: string; url?: string; title?: string }>;
                  };
                }>;
              };

              if (Array.isArray(outputs.outputs)) {
                for (const out of outputs.outputs) {
                  if (typeof out.text === 'string') textChunks.push(out.text);
                  if (Array.isArray(out.annotations)) {
                    for (const ann of out.annotations) addGroundedUrl(ann.url || ann.source, ann.title);
                  }
                }
              }
              if (Array.isArray(outputs.steps)) {
                for (const step of outputs.steps) {
                  if (step.type === 'model_output' && step.content) {
                    if (typeof step.content.text === 'string') textChunks.push(step.content.text);
                    if (Array.isArray(step.content.annotations)) {
                      for (const ann of step.content.annotations) addGroundedUrl(ann.url || ann.source, ann.title);
                    }
                  }
                }
              }

              const parsedJson = parseStrictJsonObject<{ books?: RawWebCandidate[] }>(textChunks.join('\n'));
              if (Array.isArray(parsedJson?.books)) {
                candidates.push(...parsedJson.books.slice(0, 6));
              }
              for (const cite of groundedUrls) {
                if (!candidates.some((c) => c.url === cite.url || c.pdfUrl === cite.url)) {
                  candidates.push({ title: cite.title || cleanQ, url: cite.url });
                }
              }
            } catch {
              // Quota/transient Gemini error falls back seamlessly to keyless worldwide web/library searchers below
            }
          })(),

          // B) OpenAlex Global Institutional Repositories & University Press Open PDFs
          (async () => {
            if (signal?.aborted) return;
            try {
              const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(
                cleanQ
              )}&filter=is_oa:true&per-page=8`;
              const oaData = await fetchJsonWithTimeout<{
                results?: Array<{
                  id?: string;
                  title?: string;
                  publication_year?: number;
                  language?: string;
                  open_access?: { oa_url?: string };
                  primary_location?: { pdf_url?: string; landing_page_url?: string; source?: { display_name?: string } };
                  authorships?: Array<{ author?: { display_name?: string } }>;
                }>;
              }>(oaUrl, 3400, signal);
              for (const w of oaData.results || []) {
                const pdfCandidate = w.primary_location?.pdf_url || w.open_access?.oa_url;
                if (!w.title || (!pdfCandidate && !w.primary_location?.landing_page_url)) continue;
                candidates.push({
                  title: w.title,
                  author: w.authorships?.[0]?.author?.display_name,
                  sourceSite: w.primary_location?.source?.display_name || 'OpenAlex Global Repository',
                  pdfUrl: w.primary_location?.pdf_url,
                  url: pdfCandidate || w.primary_location?.landing_page_url,
                  year: w.publication_year,
                  language: w.language,
                });
              }
            } catch {
              // Non-fatal OpenAlex timeout
            }
          })(),

          // C) Multilingual Wikipedia External Links Crawler (native-language edition + English edition)
          (async () => {
            if (signal?.aborted) return;
            const wikiTargets: Array<{ host: string; q: string; lang: string }> = [
              { host: 'en.wikipedia.org', q: `${cleanQ} book`, lang: 'en' },
            ];
            if (wikiSubdomain && wikiSubdomain !== 'en' && /^[a-z]{2,3}$/.test(wikiSubdomain)) {
              wikiTargets.unshift({
                host: `${wikiSubdomain}.wikipedia.org`,
                q: cleanQ,
                lang: wikiSubdomain,
              });
            }
            await Promise.allSettled(
              wikiTargets.map(async (target) => {
                try {
                  const wikiUrl = `https://${target.host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
                    target.q
                  )}&gsrlimit=3&prop=extlinks&ellimit=20&format=json&origin=*`;
                  const wikiData = await fetchJsonWithTimeout<{
                    query?: {
                      pages?: Record<
                        string,
                        {
                          title?: string;
                          extlinks?: Array<{ url?: string; '*'?: string }>;
                        }
                      >;
                    };
                  }>(wikiUrl, 3000, signal);
                  for (const pg of Object.values(wikiData.query?.pages || {})) {
                    for (const ext of pg.extlinks || []) {
                      const link = ext.url || ext['*'] || '';
                      if (
                        /(?:\.pdf(?:\?|$)|archive\.org\/(?:details|download)\/|commons\.wikimedia\.org\/wiki\/File:|wikisource\.org\/wiki\/|gallica\.bnf\.fr\/ark:|rekhta\.org|gutenberg\.org|openlibrary\.org\/(?:works|books)\/)/i.test(
                          link
                        )
                      ) {
                        candidates.push({
                          title: pg.title || cleanQ,
                          sourceSite: `${target.lang.toUpperCase()} Wikipedia Book Citation`,
                          url: link,
                          language: target.lang !== 'en' ? target.lang : undefined,
                        });
                      }
                    }
                  }
                } catch {
                  // Non-fatal Wikipedia timeout
                }
              })
            );
          })(),

          // D) Broad Archive.org Original Scan Inspection (captures DLI, HathiTrust public scans, DjVu/JP2/Scandata across all languages)
          (async () => {
            if (signal?.aborted) return;
            try {
              const safeTerms = cleanQ
                .replace(/[()":^{}[\]~*?\\]/g, ' ')
                .trim()
                .split(/\s+/)
                .filter((w) => w.length > 1)
                .slice(0, 6);
              if (safeTerms.length === 0) return;
              const strictIaQ = `mediatype:(texts) AND (${safeTerms.join(' AND ')}) AND NOT access-restricted-item:true AND NOT collection:(cia_reading_room)`;
              const iaUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
                strictIaQ
              )}&fl[]=identifier,title,creator,year,downloads,language,imagecount&sort[]=downloads+desc&rows=12&page=1&output=json`;
              const iaData = await fetchJsonWithTimeout<{
                response?: {
                  docs?: Array<{
                    identifier?: string;
                    title?: string | string[];
                    creator?: string | string[];
                    year?: string | number;
                    downloads?: number;
                    language?: string | string[];
                    imagecount?: number;
                  }>;
                };
              }>(iaUrl, 3400, signal);

              let rawDocs = (iaData.response?.docs || []).filter((d) => Boolean(d.identifier));
              if (rawDocs.length < 4 && safeTerms.length >= 2) {
                try {
                  const relaxedIaQ = `mediatype:(texts) AND (${safeTerms
                    .slice(0, 4)
                    .map((t) => `title:(${t})`)
                    .join(' OR ')}) AND NOT access-restricted-item:true AND NOT collection:(cia_reading_room)`;
                  const relaxedData = await fetchJsonWithTimeout<{
                    response?: {
                      docs?: Array<{
                        identifier?: string;
                        title?: string | string[];
                        creator?: string | string[];
                        year?: string | number;
                        downloads?: number;
                        language?: string | string[];
                        imagecount?: number;
                      }>;
                    };
                  }>(
                    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
                      relaxedIaQ
                    )}&fl[]=identifier,title,creator,year,downloads,language,imagecount&sort[]=downloads+desc&rows=8&page=1&output=json`,
                    2800,
                    signal
                  );
                  const seenIds = new Set(rawDocs.map((d) => d.identifier));
                  for (const d of relaxedData.response?.docs || []) {
                    if (d.identifier && !seenIds.has(d.identifier)) {
                      seenIds.add(d.identifier);
                      rawDocs.push(d);
                    }
                  }
                } catch {
                  // Keep primary IA hits
                }
              }

              const topDocs = rawDocs.slice(0, 5);
              const inspected = await Promise.allSettled(
                topDocs.map(async (d) => {
                  const id = d.identifier!;
                  const info = await inspectInternetArchiveItem(id);
                  if (!info.pdf && !info.epub && !info.txt) return null;
                  const titleStr = cleanWhitespace(Array.isArray(d.title) ? d.title[0] : d.title) || cleanQ;
                  const authorStr = cleanWhitespace(Array.isArray(d.creator) ? d.creator[0] : d.creator) || 'Internet Archive Scan';
                  const valid = normalizeAndValidateWorldBook({
                    id: `gweb-ia-${id}`,
                    title: titleStr,
                    author: authorStr,
                    subjects: ['Original Scan', 'Global Web Scan', 'Internet Archive Scan'],
                    sources: ['Global Web Scan'],
                    formats: {
                      ...(info.pdf ? { pdf: info.pdf } : {}),
                      ...(info.epub ? { epub: info.epub } : {}),
                      ...(info.txt ? { txt: info.txt } : {}),
                    },
                    coverUrl: info.coverUrl,
                    iaIdentifier: id,
                    language: resolvePreferredBookLanguageCode(d.language, normLang, titleStr),
                    downloadCount: Number(d.downloads || 450),
                    pageCount: info.pageCount || (d.imagecount ? Number(d.imagecount) : undefined),
                    pageCountSource: info.pageCount || d.imagecount ? 'ia-imagecount' : undefined,
                    publishedYear: parsePublishedYear(d.year),
                    previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
                  });
                  return valid;
                })
              );
              for (const item of inspected) {
                if (item.status === 'fulfilled' && item.value) {
                  directVerifiedBooks.push(item.value);
                }
              }
            } catch {
              // Non-fatal Archive scan timeout
            }
          })(),

          // E) Wikimedia Commons Original Scanned PDFs + Multilingual Wikisource / Gutendex direct check
          (async () => {
            if (signal?.aborted) return;
            try {
              const ctx = {
                query: cleanQ,
                category: 'All Books',
                categoryTerm: '',
                categoryKeywords: [],
                expansion: expandStudentSearchQuery(cleanQ, 'All Books'),
                lang: normLang,
                page: 1,
                signal,
              };
              const [wmBooks, wsBooks, gtBooks] = await Promise.allSettled([
                wikimediaCommonsAdapter.search(ctx),
                wikisourceAdapter.search(ctx),
                searchGutendex(ctx, 3200),
              ]);
              for (const res of [wmBooks, wsBooks, gtBooks]) {
                if (res.status !== 'fulfilled') continue;
                for (const b of res.value.slice(0, 4)) {
                  const valid = normalizeAndValidateWorldBook(b);
                  if (valid) directVerifiedBooks.push(valid);
                }
              }
            } catch {
              // Non-fatal adapter fallback
            }
          })(),
        ]);

        const verifyCandidate = async (
          cand: RawWebCandidate,
          idx: number
        ): Promise<WorldBookResult | null> => {
          const targetUrl = sanitizeExternalHttpUrl(cand.pdfUrl) || sanitizeExternalHttpUrl(cand.url);
          if (!targetUrl) return null;

          try {
            await assertSafePublicUrl(targetUrl);
          } catch {
            return null;
          }

          let pdf = sanitizeBookFormatUrl(cand.pdfUrl, 'pdf');
          let epub = sanitizeBookFormatUrl(cand.url, 'epub');
          let txt: string | undefined;
          let iaIdentifier = cand.iaIdentifier;
          let coverUrl = sanitizeExternalHttpUrl(cand.coverUrl);
          let resolvedTitle = cleanWhitespace(cand.title) || cleanQ;
          let pageCount: number | undefined;

          if (pdf) {
            const ok = await verifyRemotePdfCandidate(pdf);
            if (!ok) pdf = undefined;
          }

          if (!pdf && !epub) {
            try {
              const discovered = await discoverOriginalPdfFromWebpage(targetUrl);
              pdf = discovered.pdf ? sanitizeBookFormatUrl(discovered.pdf, 'pdf') : undefined;
              epub = discovered.epub ? sanitizeBookFormatUrl(discovered.epub, 'epub') : undefined;
              txt = discovered.txt ? sanitizeBookFormatUrl(discovered.txt, 'txt') : undefined;
              iaIdentifier = discovered.iaIdentifier || iaIdentifier;
              coverUrl = coverUrl || discovered.coverUrl;
              if (discovered.title && resolvedTitle.length < 4) {
                resolvedTitle = discovered.title;
              }
              pageCount = discovered.pageCount;
            } catch {
              return null;
            }
          } else if (/archive\.org\/(?:details|download|stream)\/([a-zA-Z0-9._-]+)/i.test(targetUrl)) {
            const m = targetUrl.match(/archive\.org\/(?:details|download|stream)\/([a-zA-Z0-9._-]+)/i);
            if (m?.[1]) iaIdentifier = m[1];
          }

          if (!pdf && !epub && !txt) return null;

          let hostLabel = cleanWhitespace(cand.sourceSite);
          try {
            hostLabel = hostLabel || new URL(targetUrl).hostname.replace(/^www\./i, '');
          } catch {
            // Keep label
          }

          const yr =
            typeof cand.year === 'number'
              ? cand.year
              : typeof cand.year === 'string' && /\b(1[0-9]{3}|20[0-9]{2})\b/.test(cand.year)
              ? Number(cand.year.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)![1])
              : undefined;

          const candidateBook: WorldBookResult = {
            id: `gweb-${crypto.createHash('md5').update(targetUrl).digest('hex').slice(0, 12)}-${idx}`,
            title: resolvedTitle,
            author: cleanWhitespace(cand.author) || hostLabel || 'Global Web Archive',
            subjects: [
              'Original Scan',
              'Global Web Scan',
              ...(hostLabel ? [hostLabel] : []),
            ],
            sources: ['Global Web Scan'],
            formats: {
              ...(pdf ? { pdf } : {}),
              ...(epub ? { epub } : {}),
              ...(txt ? { txt } : {}),
            },
            coverUrl,
            iaIdentifier,
            language: resolvePreferredBookLanguageCode(
              cand.language,
              normLang,
              resolvedTitle,
              cand.description
            ),
            downloadCount: 320,
            pageCount,
            pageCountSource: pageCount ? 'catalog-estimate' : undefined,
            publishedYear: yr,
            previewUrl: sanitizeExternalHttpUrl(cand.url) || targetUrl,
            publisher: hostLabel || undefined,
            description: cleanWhitespace(cand.description).slice(0, 500) || undefined,
          };

          return normalizeAndValidateWorldBook(candidateBook);
        };

        // Incremental collector so slow webpage fetches never discard already-verified candidates
        const progressiveVerified: WorldBookResult[] = [];
        if (candidates.length > 0) {
          await Promise.race([
            Promise.allSettled(
              candidates.slice(0, 10).map(async (c, idx) => {
                const book = await verifyCandidate(c, idx);
                if (book) progressiveVerified.push(book);
              })
            ),
            new Promise<void>((resolve) => setTimeout(resolve, 7200)),
          ]);
        }

        const verified: WorldBookResult[] = [...directVerifiedBooks];
        const seenPdf = new Set(
          directVerifiedBooks.map((b) => b.formats.pdf || b.formats.epub || b.id)
        );
        for (const book of progressiveVerified) {
          const key = book.formats.pdf || book.formats.epub || book.id;
          if (!seenPdf.has(key)) {
            seenPdf.add(key);
            verified.push(book);
          }
        }

        const rankedVerified = rankServerBookResults(verified, cleanQ, 'All Books', normLang);
        if (rankedVerified.length > 0) {
          setCached(globalWebSearchCache, cacheKey, rankedVerified);
        }
        return rankedVerified;
      } catch {
        return [];
      } finally {
        inFlightGlobalWebSearch.delete(cacheKey);
      }
    })();

    inFlightGlobalWebSearch.set(cacheKey, pending);
    return pending;
  }

  /**
   * Resolves ANY clicked or listed "Matching Book Titles" suggestion into a verified
   * readable/downloadable original WorldBookResult so it always appears in All Categories.
   */
  async function resolveSuggestionToWorldBook(
    suggestion: {
      id: string;
      title: string;
      author: string;
      category?: string;
      coverUrl?: string;
      publishedYear?: number;
      source?: string;
      iaIdentifier?: string;
      formats?: WorldBookResult['formats'];
      previewUrl?: string;
      language?: string;
      pageCount?: number;
      book?: WorldBookResult;
    },
    category = 'All Books',
    lang = 'all'
  ): Promise<WorldBookResult | null> {
    if (!suggestion?.title) return null;

    const cacheKey = `${suggestion.id}::${suggestion.title.toLowerCase()}::${(suggestion.author || '').toLowerCase()}`;
    const cached = getCached<WorldBookResult | null>(suggestionResolveCache, cacheKey);
    if (cached !== null) return cached;

    const existing = inFlightSuggestionResolve.get(cacheKey);
    if (existing) return existing;

    const pending = (async (): Promise<WorldBookResult | null> => {
      try {
        // 1. Direct pre-populated verified book from suggestion payload
        if (suggestion.book) {
          const valid = normalizeAndValidateWorldBook(suggestion.book, category);
          if (valid && hasWorkingBookLink(valid)) {
            setCached(suggestionResolveCache, cacheKey, valid);
            return valid;
          }
        }

        // 2. Direct suggestion formats
        if (suggestion.formats && (suggestion.formats.pdf || suggestion.formats.epub || suggestion.formats.txt)) {
          const valid = normalizeAndValidateWorldBook(
            {
              id: suggestion.id || `sugg-${Date.now()}`,
              title: suggestion.title,
              author: suggestion.author || 'Unknown Author',
              subjects: [suggestion.category || 'Literature'],
              sources: [(suggestion.source as WorldBookResult['sources'][number]) || 'Open Archive'],
              formats: suggestion.formats,
              coverUrl: suggestion.coverUrl,
              iaIdentifier: suggestion.iaIdentifier,
              language: resolvePreferredBookLanguageCode(suggestion.language, lang, suggestion.title),
              downloadCount: 600,
              publishedYear: suggestion.publishedYear,
              pageCount: suggestion.pageCount,
              previewUrl: suggestion.previewUrl,
            },
            category
          );
          if (valid && hasWorkingBookLink(valid)) {
            setCached(suggestionResolveCache, cacheKey, valid);
            return valid;
          }
        }

        // 3. Direct Internet Archive inspection + previewUrl lookup in parallel
        let iaId = suggestion.iaIdentifier;
        let pdf: string | undefined;
        let epub: string | undefined;
        let txt: string | undefined;
        let coverUrl = suggestion.coverUrl;
        let pageCount = suggestion.pageCount;

        if (iaId && /^[a-zA-Z0-9._-]+$/.test(iaId)) {
          try {
            const inspected = await inspectInternetArchiveItem(iaId);
            pdf = inspected.pdf;
            epub = inspected.epub;
            txt = inspected.txt;
            coverUrl = coverUrl || inspected.coverUrl;
            pageCount = pageCount || inspected.pageCount;
          } catch {
            // Continue fallback
          }
        }

        if (!pdf && !epub && !txt && suggestion.previewUrl) {
          try {
            const web = await discoverOriginalPdfFromWebpage(suggestion.previewUrl);
            pdf = web.pdf || pdf;
            epub = web.epub || epub;
            txt = web.txt || txt;
            iaId = web.iaIdentifier || iaId;
            coverUrl = coverUrl || web.coverUrl;
            pageCount = pageCount || web.pageCount;
          } catch {
            // Continue fallback
          }
        }

        // 4. Multi-candidate Archive.org (strict -> relaxed), Wikimedia Commons, Wikisource, Gutendex
        if (!pdf && !epub && !txt) {
          const cleanTitle = cleanBookSearchInput(suggestion.title.split(/[:(\[]/)[0]);
          const safeTitle = cleanTitle.replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
          const titleTokens = safeTitle.split(/\s+/).filter((w) => w.length >= 2).slice(0, 6);
          const authorLast =
            (suggestion.author || '')
              .replace(/Open Library Author|Google Books Open|Google Books|Public Domain Author|Internet Archive/gi, '')
              .split(/[\s,]+/)
              .filter((w) => w.length > 2)
              .slice(-1)[0] || '';

          if (safeTitle) {
            const inspectFirstWorkingIaDoc = async (docs: Array<{ identifier?: string }>) => {
              for (const doc of docs.slice(0, 4)) {
                if (!doc.identifier) continue;
                try {
                  const inspected = await inspectInternetArchiveItem(doc.identifier);
                  if (inspected.pdf || inspected.epub || inspected.txt) {
                    pdf = inspected.pdf;
                    epub = inspected.epub;
                    txt = inspected.txt;
                    iaId = doc.identifier;
                    coverUrl = coverUrl || inspected.coverUrl;
                    pageCount = pageCount || inspected.pageCount;
                    return true;
                  }
                } catch {
                  // Try next IA candidate
                }
              }
              return false;
            };

            const strictIaQ = `mediatype:(texts) AND title:("${safeTitle}")${
              authorLast ? ` AND (${authorLast})` : ''
            } AND NOT access-restricted-item:true AND NOT collection:(cia_reading_room)`;
            try {
              const iaDocs = await fetchJsonWithTimeout<{
                response?: { docs?: Array<{ identifier?: string; title?: string; imagecount?: number }> };
              }>(
                `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
                  strictIaQ
                )}&fl[]=identifier,title,creator,imagecount,downloads&sort[]=downloads+desc&rows=6&page=1&output=json`,
                3200
              );
              await inspectFirstWorkingIaDoc(iaDocs.response?.docs || []);
            } catch {
              // Ignore IA strict timeout
            }

            if (!pdf && !epub && !txt && titleTokens.length >= 1) {
              const relaxedIaQ = `mediatype:(texts) AND (${titleTokens
                .map((t) => `title:(${t})`)
                .join(' AND ')}) AND NOT access-restricted-item:true AND NOT collection:(cia_reading_room)`;
              try {
                const iaRelaxed = await fetchJsonWithTimeout<{
                  response?: { docs?: Array<{ identifier?: string; title?: string }> };
                }>(
                  `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
                    relaxedIaQ
                  )}&fl[]=identifier,title,downloads&sort[]=downloads+desc&rows=6&page=1&output=json`,
                  3000
                );
                const relevantDocs = (iaRelaxed.response?.docs || []).filter(
                  (d) =>
                    d.identifier &&
                    classifyTitleMatch(d.title || '', suggestion.author, cleanTitle).score >= 10_000
                );
                await inspectFirstWorkingIaDoc(relevantDocs);
              } catch {
                // Ignore relaxed IA timeout
              }
            }
          }

          // 5. Wikimedia Commons, Wikisource, Gutendex & title-verified Global Web Scan
          if (!pdf && !epub && !txt && cleanTitle.length >= 2) {
            const ctx = {
              query: cleanTitle,
              category: category || 'All Books',
              categoryTerm: '',
              categoryKeywords: [],
              expansion: expandStudentSearchQuery(cleanTitle, 'All Books'),
              lang,
              page: 1,
            };
            const directHits: WorldBookResult[] = [];
            const [wmRes, wsRes, gtRes] = await Promise.allSettled([
              wikimediaCommonsAdapter.search(ctx),
              wikisourceAdapter.search(ctx),
              searchGutendex(ctx, 2800),
            ]);
            for (const r of [wmRes, wsRes, gtRes]) {
              if (r.status === 'fulfilled') directHits.push(...r.value);
            }
            const matchingDirect = directHits
              .map((book) => ({
                book,
                matchScore: classifyTitleMatch(book.title, book.author, cleanTitle).score,
              }))
              .filter((x) => x.matchScore >= 10_000)
              .sort((a, b) => b.matchScore - a.matchScore);

            if (matchingDirect.length > 0) {
              const bestDirect = normalizeAndValidateWorldBook(matchingDirect[0].book, category);
              if (bestDirect) {
                setCached(suggestionResolveCache, cacheKey, bestDirect);
                return bestDirect;
              }
            }

            const webHits = await searchGlobalWebBooksAndScans(
              [cleanTitle, authorLast].filter(Boolean).join(' '),
              lang
            );
            const verifiedRelevantWebHits = webHits
              .map((book) => ({
                book,
                matchScore: classifyTitleMatch(book.title, book.author, cleanTitle).score,
              }))
              .filter((x) => x.matchScore >= 10_000)
              .sort((a, b) => b.matchScore - a.matchScore);

            if (verifiedRelevantWebHits.length > 0) {
              const bestWeb = verifiedRelevantWebHits[0].book;
              setCached(suggestionResolveCache, cacheKey, bestWeb);
              return bestWeb;
            }
          }
        }

        if (!pdf && !epub && !txt) return null;

        const valid = normalizeAndValidateWorldBook(
          {
            id: suggestion.id || `resolved-${iaId || Date.now()}`,
            title: suggestion.title,
            author: suggestion.author || 'Unknown Author',
            subjects: [suggestion.category || 'Original Scan'],
            sources: iaId
              ? ['Internet Archive']
              : [(suggestion.source as WorldBookResult['sources'][number]) || 'Open Archive'],
            formats: {
              ...(pdf ? { pdf } : {}),
              ...(epub ? { epub } : {}),
              ...(txt ? { txt } : {}),
            },
            coverUrl,
            iaIdentifier: iaId,
            language: normalizeWorldLanguageCode(suggestion.language || (lang !== 'all' ? lang : 'en')) || 'en',
            downloadCount: 700,
            publishedYear: suggestion.publishedYear,
            pageCount,
            previewUrl: suggestion.previewUrl || (iaId ? `https://archive.org/details/${encodeURIComponent(iaId)}` : undefined),
          },
          category
        );
        if (valid) {
          setCached(suggestionResolveCache, cacheKey, valid);
        }
        return valid;
      } catch {
        return null;
      } finally {
        inFlightSuggestionResolve.delete(cacheKey);
      }
    })();

    inFlightSuggestionResolve.set(cacheKey, pending);
    return pending;
  }

  app.post('/api/resolve-suggestion-book', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body.title !== 'string' || !body.title.trim()) {
      res.status(400).json({ error: 'Missing suggestion title' });
      return;
    }
    const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : 'All Books';
    const lang = typeof body.lang === 'string' && body.lang.trim() ? body.lang.trim() : 'all';
    const book = await resolveSuggestionToWorldBook(
      {
        id: typeof body.id === 'string' ? body.id : `sugg-${Date.now()}`,
        title: body.title.trim(),
        author: typeof body.author === 'string' ? body.author : 'Unknown Author',
        category,
        coverUrl: typeof body.coverUrl === 'string' ? body.coverUrl : undefined,
        publishedYear: typeof body.publishedYear === 'number' ? body.publishedYear : undefined,
        source: typeof body.source === 'string' ? body.source : undefined,
        iaIdentifier: typeof body.iaIdentifier === 'string' ? body.iaIdentifier : undefined,
        formats: body.formats as WorldBookResult['formats'] | undefined,
        previewUrl: typeof body.previewUrl === 'string' ? body.previewUrl : undefined,
        language: typeof body.language === 'string' ? body.language : undefined,
        pageCount: typeof body.pageCount === 'number' ? body.pageCount : undefined,
        book: body.book as WorldBookResult | undefined,
      },
      category,
      lang
    );
    res.json({ book });
  });

  app.get('/api/global-web-search', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const lang = typeof req.query.lang === 'string' && req.query.lang.trim() ? req.query.lang.trim() : 'all';
    if (query.length < 2) {
      res.json({ results: [] });
      return;
    }
    const controller = new AbortController();
    req.on('close', () => controller.abort());
    const results = await searchGlobalWebBooksAndScans(query, lang, controller.signal);
    res.json({ results });
  });

  app.post('/api/search-by-cover', async (req, res) => {
    const ai = getServerGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Cover image book recognition requires GEMINI_API_KEY configured on the server.',
      });
      return;
    }

    const body = (req.body || {}) as {
      imageBase64?: unknown;
      mimeType?: unknown;
      lang?: unknown;
    };
    const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').trim();
    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'image/jpeg';
    const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
    const mimeType =
      rawMime === 'image/jpg'
        ? 'image/jpeg'
        : allowedMimes.has(rawMime)
        ? rawMime
        : 'image/jpeg';
    const lang = typeof body.lang === 'string' && body.lang.trim() ? body.lang.trim() : 'all';

    if (!cleanBase64 || cleanBase64.length < 64 || cleanBase64.length > 12_000_000) {
      res.status(400).json({ error: 'Please upload a valid front cover image (JPG, PNG, or WebP).' });
      return;
    }

    interface RawCoverExtract {
      [key: string]: unknown;
      title?: string;
      subtitle?: string;
      author?: string;
      volume?: string;
      publisher?: string;
      language?: string;
      isbn?: string;
      searchQueries?: string[];
      confidence?: 'high' | 'medium' | 'low';
    }

    let extracted: RawCoverExtract | null = null;
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are an expert global librarian and optical book-cover recognizer supporting ALL world languages and scripts (English, Hindi/Devanagari, Urdu, Arabic, Persian, Sanskrit, Bengali, European, CJK). Inspect the uploaded front cover photo and extract the exact book title, subtitle, author/editor, volume/part/bhag/khand/jild number if shown, publisher, language ISO-639-1 code, and ISBN if visible. Also generate 2-3 clean full-book search queries (starting with the cleanest title + volume). Never invent a title if the image is unreadable or not a book cover.',
        input: [
          { type: 'image', mime_type: mimeType, data: cleanBase64 },
          {
            type: 'text',
            text: 'Identify the exact book on this front cover image so we can match its full downloadable PDF and any released volumes.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              subtitle: { type: 'string' },
              author: { type: 'string' },
              volume: { type: 'string' },
              publisher: { type: 'string' },
              language: { type: 'string' },
              isbn: { type: 'string' },
              searchQueries: { type: 'array', items: { type: 'string' } },
              confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            },
            required: ['title', 'searchQueries', 'confidence'],
          },
        },
      });

      const textChunks: string[] = [];
      const outputs = interaction as unknown as {
        outputs?: Array<{ text?: string }>;
        steps?: Array<{ type?: string; content?: { text?: string } }>;
      };
      if (Array.isArray(outputs.outputs)) {
        for (const out of outputs.outputs) {
          if (typeof out.text === 'string') textChunks.push(out.text);
        }
      }
      if (Array.isArray(outputs.steps)) {
        for (const step of outputs.steps) {
          if (step.type === 'model_output' && typeof step.content?.text === 'string') {
            textChunks.push(step.content.text);
          }
        }
      }
      extracted = parseStrictJsonObject<RawCoverExtract>(textChunks.join('\n'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '');
      const isQuota =
        msg.includes('429') ||
        /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
      const transient = isTransientAiError(err);
      res.status(isQuota ? 429 : transient ? 503 : 502).json({
        error: isQuota
          ? 'Cover image AI quota is temporarily reached. Please retry in a moment or type the book title manually.'
          : formatCleanApiError(err, 'ocr'),
        retryable: isQuota || transient,
      });
      return;
    }

    const cleanTitle = (extracted?.title || '').trim();
    if (!cleanTitle) {
      res.status(400).json({
        error:
          'Could not detect a clear book title on that cover photo. Please crop tightly around the title and try again.',
      });
      return;
    }

    const cleanAuthor = (extracted?.author || '').trim();
    const cleanVol = (extracted?.volume || '').trim();
    const searchQuery = [cleanTitle, cleanVol].filter(Boolean).join(' ').trim();
    const fullWithAuthor = [cleanTitle, cleanVol, cleanAuthor].filter(Boolean).join(' ').trim();
    const targetLang =
      lang !== 'all'
        ? lang
        : (extracted?.language || '').trim().toLowerCase() || 'all';

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const searches: Array<Promise<{ results: WorldBookResult[]; sourceCounts?: Record<string, number> }>> = [
        aggregateWorldBookSearch(searchQuery, 'All Books', controller.signal, undefined, 1, targetLang),
      ];
      if (cleanVol && cleanTitle.toLowerCase() !== searchQuery.toLowerCase()) {
        searches.push(
          aggregateWorldBookSearch(cleanTitle, 'All Books', controller.signal, undefined, 1, targetLang)
        );
      }
      const webScanPromise = searchGlobalWebBooksAndScans(
        fullWithAuthor || searchQuery,
        targetLang,
        controller.signal
      );

      const [settledAgg, settledWeb] = await Promise.all([
        Promise.allSettled(searches),
        Promise.allSettled([webScanPromise]),
      ]);

      const combined: WorldBookResult[] = [];
      let mergedCounts: Record<string, number> = {};
      for (const r of settledAgg) {
        if (r.status === 'fulfilled') {
          combined.push(...r.value.results);
          for (const [k, v] of Object.entries(r.value.sourceCounts || {})) {
            mergedCounts[k] = Math.max(mergedCounts[k] || 0, v || 0);
          }
        }
      }
      if (settledWeb[0]?.status === 'fulfilled') {
        combined.push(...settledWeb[0].value);
        mergedCounts.globalWeb = settledWeb[0].value.length;
      }

      const normCoverAuthor = cleanAuthor.toLowerCase();
      const verified = filterVerifiedWorkingResults(combined, 'All Books').sort((a, b) => {
        const scoreItem = (book: WorldBookResult) => {
          let s = classifyTitleMatch(book.title, book.author, searchQuery).score;
          if (normCoverAuthor && (book.author || '').toLowerCase().includes(normCoverAuthor.split(/\s+/).slice(-1)[0] || '')) {
            s += 25_000;
          }
          if (book.formats?.pdf) s += 8_000;
          if (cleanVol && (book.volumeInfo || book.title).toLowerCase().includes(cleanVol.toLowerCase())) {
            s += 18_000;
          }
          return s;
        };
        return scoreItem(b) - scoreItem(a);
      });

      res.json({
        extracted: {
          title: cleanTitle,
          subtitle: extracted?.subtitle?.trim() || undefined,
          author: cleanAuthor || undefined,
          volume: cleanVol || undefined,
          publisher: extracted?.publisher?.trim() || undefined,
          language: extracted?.language?.trim() || undefined,
          isbn: extracted?.isbn?.trim() || undefined,
          searchQueries: Array.isArray(extracted?.searchQueries) && extracted.searchQueries.length > 0
            ? extracted.searchQueries
            : [searchQuery, cleanTitle],
          confidence: extracted?.confidence || 'medium',
        },
        searchQuery,
        results: verified,
        sourceCounts: mergedCounts,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to search libraries for recognized book cover.',
      });
    }
  });

  /**
   * Resolves exact verified EPUB, TXT, and PDF filenames inside an Internet Archive item
   * so 1-click full-book downloads never hit 404 on differently-named archive files.
   */
  app.get('/api/resolve-ia', async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
      res.status(400).json({ error: 'Invalid Internet Archive identifier' });
      return;
    }

    try {
      const resolved = await inspectInternetArchiveItem(id);
      res.json(resolved);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to inspect archive metadata',
      });
    }
  });

  app.get('/api/discover-pdf', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }
    const cached = getCached(discoverPdfCache, rawUrl);
    if (cached) {
      res.json(cached);
      return;
    }
    try {
      const discovered = await discoverOriginalPdfFromWebpage(rawUrl);
      setCached(discoverPdfCache, rawUrl, discovered);
      res.json(discovered);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to inspect website URL',
      });
    }
  });

  /**
   * Universal fast Scan Copy & Save File format resolver for ANY book returned by search.
   * Uses cached Internet Archive item metadata, skips duplicate previewUrl inspections,
   * and executes fallback lookups concurrently within a tight latency budget.
   */
  app.get('/api/resolve-book-formats', async (req, res) => {
    const ia = typeof req.query.ia === 'string' ? req.query.ia.trim() : '';
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const author = typeof req.query.author === 'string' ? req.query.author.trim() : '';
    const volume = typeof req.query.volume === 'string' ? req.query.volume.trim() : '';
    const previewUrl = typeof req.query.previewUrl === 'string' ? req.query.previewUrl.trim() : '';
    const fastMode = req.query.mode === 'fast';

    const baseKey = `${ia}::${title.toLowerCase()}::${author.toLowerCase()}::${volume.toLowerCase()}::${previewUrl}`;
    const cacheKey = `${baseKey}::${fastMode ? 'fast' : 'full'}`;
    const cachedFull = getCached(resolveFormatCache, `${baseKey}::full`);
    const cached = cachedFull || getCached(resolveFormatCache, cacheKey);
    res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
    if (cached) {
      res.setHeader('X-BhashaBook-Format-Cache', 'HIT');
      res.json(cached);
      return;
    }

    let pending = inFlightResolveFormats.get(cacheKey) || inFlightResolveFormats.get(`${baseKey}::full`);
    if (!pending) {
      pending = (async () => {
        try {
          let pdf: string | undefined;
          let epub: string | undefined;
          let txt: string | undefined;
          let coverUrl: string | undefined;
          let iaIdentifier = ia || undefined;
          let scanPageUrls: string[] | undefined;

          // 1. Direct Internet Archive inspection (cached & coalesced)
          let directWasWeakOrPartial = false;
          const requestedSpecificVolume = Boolean(
            volume || detectPartialVolumeMarker(title, volume, undefined, title).volumeLabel
          );
          if (ia && /^[a-zA-Z0-9._-]+$/.test(ia)) {
            try {
              const direct = await inspectInternetArchiveItem(ia);
              pdf = direct.pdf;
              epub = direct.epub;
              txt = direct.txt;
              coverUrl = direct.coverUrl;
              scanPageUrls = direct.scanPageUrls;
              directWasWeakOrPartial = requestedSpecificVolume
                ? false
                : Boolean(
                    direct.isPartialVolume ||
                    /^bwb_/i.test(ia) ||
                    detectPartialVolumeMarker(direct.title || title, direct.volumeInfo, ia, volume || title).isPartial
                  );
            } catch {
              // Fall through to concurrent cross-archive fallback
            }
          }

          // Fast mode short-circuit: any verified complete readable edition (PDF/EPUB/TXT) is immediately ready
          const hasFastReadable = Boolean(pdf || epub || txt);
          const needsFallbackSearch =
            (!pdf || directWasWeakOrPartial) && (!fastMode || !hasFastReadable || directWasWeakOrPartial);

          if (needsFallbackSearch) {
            const fallbackTasks: Array<Promise<void>> = [];

            // Avoid re-fetching archive.org/details/<ia> when we already inspected that exact IA item
            const previewIsSameIa = Boolean(
              ia &&
              previewUrl &&
              previewUrl.includes('archive.org/') &&
              previewUrl.includes(encodeURIComponent(ia))
            );

            if (previewUrl && !previewIsSameIa) {
              fallbackTasks.push(
                (async () => {
                  try {
                    const fromWeb = await discoverOriginalPdfFromWebpage(previewUrl);
                    const allowUpgradeFromWeb =
                      directWasWeakOrPartial &&
                      fromWeb.iaIdentifier &&
                      !/^bwb_/i.test(fromWeb.iaIdentifier) &&
                      fromWeb.pdf;
                    pdf = allowUpgradeFromWeb ? fromWeb.pdf : pdf || fromWeb.pdf;
                    epub = epub || fromWeb.epub;
                    txt = txt || fromWeb.txt;
                    iaIdentifier = allowUpgradeFromWeb
                      ? fromWeb.iaIdentifier
                      : iaIdentifier || fromWeb.iaIdentifier;
                    scanPageUrls = allowUpgradeFromWeb
                      ? fromWeb.scanPageUrls || scanPageUrls
                      : scanPageUrls || fromWeb.scanPageUrls;
                  } catch {
                    // Ignore webpage discovery failure
                  }
                })()
              );
            }

            if (title) {
              const cleanTitle = title.split(/[:(\[]/)[0].replace(/["']/g, '').trim();
              const authorWord =
                author
                  .replace(/Open Library Author|Google Books Open|Public Domain Author|Internet Archive/gi, '')
                  .split(/[\s,]+/)
                  .filter((w) => w.length > 2)
                  .slice(-1)[0] || '';
              const searchStr = [cleanTitle, authorWord].filter(Boolean).join(' ').trim();

              if (cleanTitle) {
                const safeTitle = cleanTitle
                  .replace(/[()":^{}[\]~*?\\]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                const safeAuthor = authorWord
                  .replace(/[()":^{}[\]~*?\\]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                const titleClause = safeTitle.includes(' ')
                  ? `title:("${safeTitle}")`
                  : `title:(${safeTitle})`;
                const authorClause = safeAuthor ? ` AND (${safeAuthor})` : '';
                const pdfSearchClause = `mediatype:(texts) AND ${titleClause}${authorClause} AND NOT access-restricted-item:true AND (format:(PDF) OR format:("Text PDF") OR format:("Image Container PDF") OR format:("Additional Text PDF"))`;
                const pdfSearchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
                  pdfSearchClause
                )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=volume&fl[]=imagecount&fl[]=downloads&sort[]=downloads+desc&rows=40&page=1&output=json`;

                const normalizeWords = (s: string) =>
                  s
                    .toLowerCase()
                    .replace(/^(the|a|an)\s+/i, '')
                    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
                    .trim()
                    .split(/\s+/)
                    .filter((w) => w.length > 1);
                const expectedWords = normalizeWords(cleanTitle);
                const normalizedCleanTitle = normalizeWords(cleanTitle).join(' ');
                const derivativePenaltyRe =
                  /\b(study guide|companion|epigraphs|mirrors|fantasies|notes|criticism|commentary|essays? on|guide to|adaptation|summary|cliffs?notes)\b/i;
                const queryWantsDerivative = derivativePenaltyRe.test(title);
                const titleMatchesCandidate = (candTitle?: string) => {
                  if (!candTitle || expectedWords.length === 0) return false;
                  if (!queryWantsDerivative && derivativePenaltyRe.test(candTitle)) return false;
                  const candSet = new Set(normalizeWords(candTitle));
                  const matched = expectedWords.filter((w) => candSet.has(w)).length;
                  return expectedWords.length <= 2
                    ? matched === expectedWords.length
                    : matched / expectedWords.length >= 0.75;
                };

                fallbackTasks.push(
                  (async () => {
                    try {
                      const iaPdfDocs = await fetchJsonWithTimeout<{
                        response?: {
                          docs?: Array<{
                            identifier?: string;
                            title?: string;
                            creator?: string | string[];
                            volume?: string | string[] | number;
                            imagecount?: number;
                            downloads?: number;
                          }>;
                        };
                      }>(pdfSearchUrl, 3200);
                      const scoredCandidates = (iaPdfDocs.response?.docs || [])
                        .filter(
                          (
                            d
                          ): d is {
                            identifier: string;
                            title?: string;
                            creator?: string | string[];
                            volume?: string | string[] | number;
                            imagecount?: number;
                            downloads?: number;
                          } =>
                            Boolean(d.identifier) &&
                            d.identifier !== ia &&
                            (!d.title || titleMatchesCandidate(d.title))
                        )
                        .map((d) => {
                          const partial = detectPartialVolumeMarker(
                            d.title,
                            d.volume,
                            d.identifier,
                            title
                          ).isPartial;
                          const isBwb = /^bwb_/i.test(d.identifier);
                          const pages = Number(d.imagecount || 0);
                          const dl = Number(d.downloads || 0);
                          const candBaseTitle = normalizeWords((d.title || '').split(/[:(\[]/)[0]).join(' ');
                          const exactTitleBonus =
                            normalizedCleanTitle && candBaseTitle === normalizedCleanTitle ? 35_000 : 0;
                          const creatorText = (
                            Array.isArray(d.creator) ? d.creator.join(' ') : d.creator || ''
                          ).toLowerCase();
                          const authorBonus =
                            authorWord && creatorText.includes(authorWord.toLowerCase()) ? 25_000 : 0;
                          const pageScore = pages > 0 ? Math.min(12_000, pages * 12) : 4_000;
                          const score =
                            (partial ? -120_000 : 100_000) +
                            (isBwb ? -25_000 : 20_000) +
                            exactTitleBonus +
                            authorBonus +
                            pageScore +
                            Math.min(500, Math.round(Math.log10(1 + Math.max(0, dl)) * 80));
                          return { id: d.identifier, score, partial };
                        })
                        .sort((a, b) => b.score - a.score);

                      const candidates = scoredCandidates.map((c) => c.id).slice(0, 3);
                      if (candidates.length > 0) {
                        const inspectedAll = await Promise.allSettled(
                          candidates.map((id) => inspectInternetArchiveItem(id))
                        );

                        let bestReplacement: { id: string; info: IaInspectResult } | null = null;
                        for (let i = 0; i < inspectedAll.length; i++) {
                          const resItem = inspectedAll[i];
                          if (
                            resItem.status === 'fulfilled' &&
                            resItem.value.pdf &&
                            !isWeakExternalPdfUrl(resItem.value.pdf) &&
                            titleMatchesCandidate(resItem.value.title)
                          ) {
                            const candPartial = Boolean(resItem.value.isPartialVolume);
                            if (!candPartial && !/^bwb_/i.test(candidates[i])) {
                              bestReplacement = { id: candidates[i], info: resItem.value };
                              break;
                            }
                            if (!bestReplacement) {
                              bestReplacement = { id: candidates[i], info: resItem.value };
                            }
                          }
                        }

                        if (bestReplacement) {
                          const shouldUpgradeExisting =
                            !pdf ||
                            isWeakExternalPdfUrl(pdf) ||
                            (directWasWeakOrPartial && !bestReplacement.info.isPartialVolume);
                          if (shouldUpgradeExisting) {
                            pdf = bestReplacement.info.pdf;
                            epub = bestReplacement.info.epub || epub;
                            txt = bestReplacement.info.txt || txt;
                            coverUrl = bestReplacement.info.coverUrl || coverUrl;
                            scanPageUrls = bestReplacement.info.scanPageUrls || scanPageUrls;
                            iaIdentifier = bestReplacement.id;
                            directWasWeakOrPartial = Boolean(bestReplacement.info.isPartialVolume);
                          }
                        }
                      }
                    } catch {
                      // Non-fatal IA search timeout
                    }
                  })()
                );

                fallbackTasks.push(
                  (async () => {
                    try {
                      const gutenRes = await searchGutendex(
                        {
                          query: searchStr,
                          category: 'All Books',
                          categoryTerm: '',
                          categoryKeywords: [],
                        },
                        2400
                      );
                      if (gutenRes.length > 0) {
                        const topG = gutenRes[0];
                        pdf = pdf || topG.formats.pdf;
                        epub = epub || topG.formats.epub;
                        txt = txt || topG.formats.txt;
                        coverUrl = coverUrl || topG.coverUrl;
                      }
                    } catch {
                      // Non-fatal Gutendex timeout
                    }
                  })()
                );
              }
            }

            if (fallbackTasks.length > 0) {
              // Run fallback webpage, IA search, and Gutendex lookups concurrently
              const fallbackCeilingMs = fastMode ? 3200 : 5000;
              await Promise.race([
                Promise.allSettled(fallbackTasks),
                new Promise<void>((resolve) => setTimeout(resolve, fallbackCeilingMs)),
              ]);
            }
          }

          const result = {
            pdf,
            epub,
            txt,
            iaIdentifier,
            coverUrl,
            scanPageUrls,
          };
          if (pdf || epub || txt || (scanPageUrls && scanPageUrls.length > 0)) {
            setCached(resolveFormatCache, cacheKey, result);
            if (!needsFallbackSearch) {
              setCached(resolveFormatCache, `${baseKey}::full`, result);
            }
          }
          return result;
        } finally {
          inFlightResolveFormats.delete(cacheKey);
        }
      })();
      inFlightResolveFormats.set(cacheKey, pending);
    }

    const result = await pending;
    res.setHeader('X-BhashaBook-Format-Cache', 'MISS');
    res.json(result);
  });

  const stripHtmlTags = (input: string): string =>
    input
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();

  async function fetchInitialTextSnippet(rawUrl: string, maxBytes = 24000): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5200);
    try {
      const { response: upstream } = await fetchWithSafeRedirects(
        rawUrl,
        {
          headers: {
            'User-Agent': 'BhashaBook/2.0 (+global-open-library)',
            Range: `bytes=0-${maxBytes - 1}`,
          },
        },
        {
          validateUrl: assertSafePublicUrl,
          timeoutMs: 5200,
          signal: controller.signal,
        }
      );
      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel().catch(() => {});
        return '';
      }
      if (!upstream.body) {
        return (await upstream.text()).slice(0, maxBytes);
      }
      const reader = upstream.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const take = value.slice(0, maxBytes - total);
        chunks.push(take);
        total += take.byteLength;
        if (total >= maxBytes) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      return new TextDecoder('utf-8', { fatal: false }).decode(merged);
    } catch {
      return '';
    } finally {
      clearTimeout(timer);
    }
  }

  function extractTocFromSnippet(
    raw: string
  ): Array<{ title: string; page?: number }> {
    if (!raw || !raw.trim()) return [];
    const lines = raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const toc: Array<{ title: string; page?: number }> = [];
    const seen = new Set<string>();
    const headingRe =
      /^(?:CHAPTER\s+[IVXLCDM0-9]+(?:\s*[:.\-–—]\s*.*)?|Chapter\s+[IVXLCDM0-9]+(?:\s*[:.\-–—]\s*.*)?|PART\s+[IVXLCDM0-9]+(?:\s*[:.\-–—]\s*.*)?|BOOK\s+[IVXLCDM0-9]+(?:\s*[:.\-–—]\s*.*)?|ACT\s+[IVXLCDM]+|PROLOGUE|INTRODUCTION|PREFACE|CONTENTS|अध्याय\s*[\d०-९]+.*|باب\s*[\d۰-۹]+.*)$/i;
    const romanTitleRe = /^[IVXLCDM]{1,6}\.\s+[A-Z][\w\s,'’\-–—]{2,60}$/;

    for (let i = 0; i < lines.length && toc.length < 14; i++) {
      const line = lines[i];
      if (line.length < 4 || line.length > 90) continue;
      if (headingRe.test(line) || romanTitleRe.test(line)) {
        const normalized = line.replace(/\s+/g, ' ').trim();
        const key = normalized.toLowerCase();
        if (seen.has(key) || key === 'contents' || key === 'table of contents') continue;
        seen.add(key);
        const pageMatch = normalized.match(/\s+(\d{1,4})$/);
        const cleanedTitle = pageMatch
          ? normalized.slice(0, normalized.length - pageMatch[0].length).trim()
          : normalized;
        toc.push({
          title: cleanedTitle || normalized,
          page: pageMatch ? Number(pageMatch[1]) : undefined,
        });
      }
    }
    return toc;
  }

  function splitSnippetIntoInitialPages(
    raw: string
  ): Array<{ pageNumber: number; label: string; text: string }> {
    if (!raw || !raw.trim()) return [];
    let normalizedInput = raw.trim();

    if (normalizedInput.startsWith('{') && normalizedInput.includes('"extract"')) {
      try {
        const parsedJson = JSON.parse(normalizedInput) as {
          query?: { pages?: Record<string, { title?: string; extract?: string }> };
        };
        const pagesObj = parsedJson.query?.pages;
        if (pagesObj) {
          const first = Object.values(pagesObj).find((p) => p?.extract);
          if (first?.extract) {
            normalizedInput = first.extract;
          }
        }
      } catch {
        // Incomplete JSON slice from byte-range fetch; fall back to extract field regex
        const extMatch = normalizedInput.match(/"extract"\s*:\s*"([\s\S]+)/);
        if (extMatch?.[1]) {
          normalizedInput = extMatch[1]
            .replace(/\\n/g, '\n')
            .replace(/\\"/g, '"')
            .replace(/"\s*}\s*}\s*}\s*$/, '');
        }
      }
    } else if (/^<(?:pmc-articleset|\?xml|article)/i.test(normalizedInput)) {
      const pMatches = Array.from(
        normalizedInput.matchAll(/<(p|article-title|title)(?:\s+[^>]*)?>([\s\S]*?)<\/\1>/gi)
      )
        .map((m) => stripHtmlTags(m[2]))
        .filter((t) => t.length > 20);
      if (pMatches.length > 0) {
        normalizedInput = pMatches.join('\n\n');
      }
    }

    let clean = normalizedInput.replace(/\r\n/g, '\n').replace(/\u000c/g, '\n\n');
    const gutenStart = clean.search(/\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i);
    if (gutenStart !== -1) {
      const afterMarker = clean.indexOf('\n', gutenStart);
      if (afterMarker !== -1) {
        clean = clean.slice(afterMarker + 1);
      }
    }
    clean = clean
      .replace(/^\s*(?:Title|Author|Release Date|Language|Credits|Produced by):.*$/gim, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!clean) return [];

    const paragraphs = clean
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter((p) => p.length > 20);

    const pages: Array<{ pageNumber: number; label: string; text: string }> = [];
    let buffer = '';
    const PAGE_TARGET = 760;

    for (const para of paragraphs) {
      if (pages.length >= 5) break;
      const candidate = buffer ? `${buffer}\n\n${para}` : para;
      if (buffer && candidate.length > PAGE_TARGET) {
        pages.push({
          pageNumber: pages.length + 1,
          label: `Opening Page ${pages.length + 1}`,
          text: buffer,
        });
        buffer = para.slice(0, PAGE_TARGET + 200);
      } else {
        buffer = candidate;
      }
    }
    if (buffer && pages.length < 5) {
      pages.push({
        pageNumber: pages.length + 1,
        label: `Opening Page ${pages.length + 1}`,
        text: buffer,
      });
    }
    if (pages.length === 0 && clean.length > 40) {
      pages.push({
        pageNumber: 1,
        label: 'Opening Page 1',
        text: clean.slice(0, 900),
      });
    }
    return pages;
  }

  /**
   * Fast metadata + summary + author bio + initial pages preview WITHOUT downloading full PDF.
   */
  app.get('/api/quick-preview', async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : 'Untitled Book';
    const author = typeof req.query.author === 'string' ? req.query.author.trim() : 'Unknown Author';
    const ia = typeof req.query.ia === 'string' ? req.query.ia.trim() : '';
    const previewUrl = typeof req.query.previewUrl === 'string' ? req.query.previewUrl.trim() : '';
    const pdfUrlHint = typeof req.query.pdf === 'string' ? req.query.pdf.trim() : '';
    const epubUrlHint = typeof req.query.epub === 'string' ? req.query.epub.trim() : '';
    const txtUrl = typeof req.query.txt === 'string' ? req.query.txt.trim() : '';
    const language = typeof req.query.language === 'string' ? req.query.language.trim() : 'en';
    const yearStr = typeof req.query.year === 'string' ? req.query.year.trim() : '';
    const pagesStr = typeof req.query.pages === 'string' ? req.query.pages.trim() : '';
    const subjectsRaw = typeof req.query.subjects === 'string' ? req.query.subjects.trim() : '';
    const hintDesc = typeof req.query.description === 'string' ? req.query.description.trim() : '';
    const hintAuthorDetails =
      typeof req.query.authorDetails === 'string' ? req.query.authorDetails.trim() : '';
    const hintPublisher = typeof req.query.publisher === 'string' ? req.query.publisher.trim() : '';

    const cacheKey = `${id}::${ia}::${previewUrl}::${pdfUrlHint}::${txtUrl}::${title.toLowerCase()}`;
    const cached = getCached(quickPreviewCache, cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
      res.setHeader('X-BhashaBook-Preview-Cache', 'HIT');
      res.json(cached);
      return;
    }

    let pending = inFlightQuickPreview.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          let summary = hintDesc ? stripHtmlTags(hintDesc) : '';
          let authorName = author;
          let authorDetails = hintAuthorDetails;
          let authorLifespan = '';
          let publisher = hintPublisher;
          let publishedYear = yearStr ? Number(yearStr) || undefined : undefined;
          let pageCount = pagesStr ? Number(pagesStr) || undefined : undefined;
          let subjects = subjectsRaw
            ? subjectsRaw.split('||').map((s) => s.trim()).filter(Boolean)
            : [];
          let resolvedPdfUrl = pdfUrlHint;
          let resolvedEpubUrl = epubUrlHint;
          const candidateTxtUrls: string[] = [];
          const pushTxtCandidate = (u?: string) => {
            if (u && !candidateTxtUrls.includes(u)) {
              candidateTxtUrls.push(u);
            }
          };

          let resolvedIa = ia && /^[a-zA-Z0-9._-]+$/.test(ia) ? ia : '';
          if (!resolvedIa && previewUrl) {
            const iaMatch = previewUrl.match(/archive\.org\/details\/([a-zA-Z0-9._-]+)/i);
            if (iaMatch && iaMatch[1]) {
              resolvedIa = iaMatch[1];
            }
          }

          const initialPageImages: string[] = [];
          let initialPageExcerpts: Array<{ pageNumber: number; label: string; text: string }> = [];
          const tableOfContents: Array<{ title: string; page?: number }> = [];
          const tocSeen = new Set<string>();
          const addTocEntry = (entryTitle: string, page?: number) => {
            const cleaned = stripHtmlTags(entryTitle || '').replace(/\s+/g, ' ').trim();
            if (!cleaned || cleaned.length > 120) return;
            const key = cleaned.toLowerCase();
            if (tocSeen.has(key)) return;
            tocSeen.add(key);
            tableOfContents.push({
              title: cleaned,
              page: page && Number.isFinite(page) && page > 0 ? Math.round(page) : undefined,
            });
          };

          const primaryTasks: Array<Promise<void>> = [];

          // 1. Open Library work/edition, table of contents, ocaid & author details
          if (previewUrl && /openlibrary\.org\/(?:works|books)\//i.test(previewUrl)) {
            primaryTasks.push(
              (async () => {
                try {
                  const u = new URL(previewUrl);
                  const olPath = u.pathname.replace(/\/$/, '');
                  const isWork = olPath.startsWith('/works/');
                  const olJson = await fetchJsonWithTimeout<{
                    description?: string | { value?: string };
                    first_publish_date?: string;
                    subjects?: string[];
                    ocaid?: string;
                    number_of_pages?: number;
                    publishers?: string[];
                    excerpts?: Array<{ excerpt?: string; pages?: string }>;
                    table_of_contents?: Array<{ title?: string; label?: string; pagenum?: string }>;
                    authors?: Array<{ author?: { key?: string }; key?: string }>;
                  }>(`https://openlibrary.org${olPath}.json`, 4800);

                  if (!resolvedIa && olJson.ocaid && /^[a-zA-Z0-9._-]+$/.test(olJson.ocaid)) {
                    resolvedIa = olJson.ocaid;
                  }
                  if (!pageCount && olJson.number_of_pages) pageCount = olJson.number_of_pages;
                  if (!publisher && olJson.publishers?.[0]) publisher = olJson.publishers[0];
                  if (!summary && olJson.description) {
                    const rawDesc =
                      typeof olJson.description === 'string'
                        ? olJson.description
                        : olJson.description.value || '';
                    if (rawDesc) summary = stripHtmlTags(rawDesc);
                  }
                  if (subjects.length === 0 && Array.isArray(olJson.subjects)) {
                    subjects = olJson.subjects.slice(0, 6);
                  }
                  if (Array.isArray(olJson.table_of_contents)) {
                    for (const row of olJson.table_of_contents.slice(0, 14)) {
                      const label = [row.label, row.title].filter(Boolean).join(': ').trim();
                      const pg = row.pagenum ? Number(String(row.pagenum).replace(/[^\d]/g, '')) : undefined;
                      if (label) addTocEntry(label, pg);
                    }
                  }
                  const subTasks: Array<Promise<void>> = [];
                  if (isWork && (tableOfContents.length === 0 || !resolvedIa || !pageCount)) {
                    subTasks.push(
                      (async () => {
                        try {
                          const edRes = await fetchJsonWithTimeout<{
                            entries?: Array<{
                              number_of_pages?: number;
                              publishers?: string[];
                              ocaid?: string;
                              table_of_contents?: Array<{ title?: string; label?: string; pagenum?: string }>;
                            }>;
                          }>(`https://openlibrary.org${olPath}/editions.json?limit=5`, 3400);
                          for (const ed of edRes.entries || []) {
                            if (!resolvedIa && ed.ocaid && /^[a-zA-Z0-9._-]+$/.test(ed.ocaid)) {
                              resolvedIa = ed.ocaid;
                            }
                            if (!pageCount && ed.number_of_pages) pageCount = ed.number_of_pages;
                            if (!publisher && ed.publishers?.[0]) publisher = ed.publishers[0];
                            if (Array.isArray(ed.table_of_contents) && tableOfContents.length === 0) {
                              for (const row of ed.table_of_contents.slice(0, 14)) {
                                const label = [row.label, row.title].filter(Boolean).join(': ').trim();
                                const pg = row.pagenum
                                  ? Number(String(row.pagenum).replace(/[^\d]/g, ''))
                                  : undefined;
                                if (label) addTocEntry(label, pg);
                              }
                            }
                          }
                        } catch {
                          // Non-fatal edition lookup
                        }
                      })()
                    );
                  }
                  const firstAuthorKey = olJson.authors?.[0]?.author?.key || olJson.authors?.[0]?.key;
                  if (firstAuthorKey && /^\/authors\/OL[A-Z0-9]+$/.test(firstAuthorKey)) {
                    subTasks.push(
                      (async () => {
                        try {
                          const authorJson = await fetchJsonWithTimeout<{
                            personal_name?: string;
                            name?: string;
                            birth_date?: string;
                            death_date?: string;
                            bio?: string | { value?: string };
                          }>(`https://openlibrary.org${firstAuthorKey}.json`, 3600);
                          if (authorJson.personal_name || authorJson.name) {
                            authorName = authorJson.personal_name || authorJson.name || authorName;
                          }
                          if (authorJson.birth_date || authorJson.death_date) {
                            authorLifespan = `${authorJson.birth_date || '?'} – ${authorJson.death_date || ''}`.trim();
                          }
                          const rawBio =
                            typeof authorJson.bio === 'string'
                              ? authorJson.bio
                              : authorJson.bio?.value || '';
                          if (rawBio) {
                            authorDetails = stripHtmlTags(rawBio).slice(0, 460);
                          }
                        } catch {
                          // Non-fatal
                        }
                      })()
                    );
                  }
                  await Promise.allSettled(subTasks);
                } catch {
                  // Non-fatal
                }
              })()
            );
          }

          // 2. Gutendex metadata + deterministic Gutenberg plain-text fallbacks
          if (id.startsWith('gutendex-')) {
            const gId = id.replace('gutendex-', '');
            if (/^\d+$/.test(gId)) {
              primaryTasks.push(
                (async () => {
                  try {
                    const gBook = await fetchJsonWithTimeout<{
                      summaries?: string[];
                      authors?: Array<{ name?: string; birth_year?: number | null; death_year?: number | null }>;
                      subjects?: string[];
                      bookshelves?: string[];
                      formats?: Record<string, string>;
                    }>(`https://gutendex.com/books/${gId}`, 5200);
                    if (!summary && gBook.summaries?.[0]) {
                      summary = stripHtmlTags(gBook.summaries[0]);
                    }
                    if (subjects.length === 0 && Array.isArray(gBook.subjects)) {
                      subjects = gBook.subjects.slice(0, 6);
                    }
                    const a = gBook.authors?.[0];
                    if (a) {
                      if (a.name) authorName = a.name;
                      if (a.birth_year || a.death_year) {
                        authorLifespan = `${a.birth_year ?? '?'} – ${a.death_year ?? ''}`.trim();
                      }
                    }
                    if (gBook.formats) {
                      const gTxt =
                        gBook.formats['text/plain; charset=utf-8'] ||
                        gBook.formats['text/plain; charset=us-ascii'] ||
                        gBook.formats['text/plain'] ||
                        '';
                      if (gTxt) pushTxtCandidate(gTxt);
                      if (!resolvedEpubUrl && gBook.formats['application/epub+zip']) {
                        resolvedEpubUrl = gBook.formats['application/epub+zip'];
                      }
                    }
                  } catch {
                    // Non-fatal Gutendex API timeout — Gutenberg mirror fallback handles text below
                  }
                  pushTxtCandidate(`https://www.gutenberg.org/cache/epub/${gId}/pg${gId}.txt`);
                  pushTxtCandidate(`https://www.gutenberg.org/files/${gId}/${gId}-0.txt`);
                  pushTxtCandidate(`https://www.gutenberg.org/files/${gId}/${gId}.txt`);
                })()
              );
            }
          }

          // 3. Google Books volume details
          if (id.startsWith('gb-')) {
            const volId = id.replace('gb-', '');
            if (/^[a-zA-Z0-9_-]+$/.test(volId)) {
              primaryTasks.push(
                (async () => {
                  try {
                    const vol = await fetchJsonWithTimeout<{
                      volumeInfo?: {
                        description?: string;
                        authors?: string[];
                        publisher?: string;
                        publishedDate?: string;
                        pageCount?: number;
                        categories?: string[];
                      };
                      searchInfo?: { textSnippet?: string };
                    }>(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(volId)}`, 5200);
                    const vi = vol.volumeInfo;
                    if (vi) {
                      if (!summary && vi.description) summary = stripHtmlTags(vi.description);
                      if (!publisher && vi.publisher) publisher = vi.publisher;
                      if (!pageCount && vi.pageCount) pageCount = vi.pageCount;
                      if (vi.authors?.length) authorName = vi.authors.join(', ');
                      if (subjects.length === 0 && vi.categories?.length) {
                        subjects = vi.categories.slice(0, 6);
                      }
                    }
                    const snippet = vol.searchInfo?.textSnippet
                      ? stripHtmlTags(vol.searchInfo.textSnippet)
                      : '';
                    if (snippet && initialPageExcerpts.length === 0) {
                      initialPageExcerpts = [
                        {
                          pageNumber: 1,
                          label: 'Opening Excerpt',
                          text: snippet,
                        },
                      ];
                    }
                  } catch {
                    // Non-fatal
                  }
                })()
              );
            }
          }

          // 4. Wikisource sections + opening excerpt preview
          if (previewUrl && /\.wikisource\.org\/wiki\//i.test(previewUrl)) {
            primaryTasks.push(
              (async () => {
                try {
                  const u = new URL(previewUrl);
                  const wikiTitle = decodeURIComponent(u.pathname.replace(/^\/wiki\//, ''));
                  if (wikiTitle) {
                    const apiUrl = `${u.origin}/w/api.php?action=parse&page=${encodeURIComponent(
                      wikiTitle
                    )}&prop=sections|text&format=json&origin=*`;
                    const parsedWiki = await fetchJsonWithTimeout<{
                      parse?: {
                        sections?: Array<{ line?: string; index?: string; level?: string }>;
                        text?: { '*'?: string };
                      };
                    }>(apiUrl, 5200);
                    const secs = parsedWiki.parse?.sections || [];
                    for (const s of secs.slice(0, 14)) {
                      if (s.line) addTocEntry(s.line);
                    }
                    const htmlText = parsedWiki.parse?.text?.['*'] || '';
                    if (htmlText && initialPageExcerpts.length === 0) {
                      const plain = stripHtmlTags(
                        htmlText.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
                      );
                      const wikiPages = splitSnippetIntoInitialPages(plain);
                      if (wikiPages.length > 0) {
                        initialPageExcerpts = wikiPages;
                      }
                    }
                  }
                } catch {
                  // Non-fatal
                }
              })()
            );
          }

          await Promise.allSettled(primaryTasks);

          // 5. Internet Archive verified inspection + metadata + initial scan page thumbnails
          if (resolvedIa) {
            try {
              const [inspectRes, metaRes] = await Promise.allSettled([
                inspectInternetArchiveItem(resolvedIa),
                fetchJsonWithTimeout<{
                  metadata?: {
                    description?: string | string[];
                    creator?: string | string[];
                    publisher?: string | string[];
                    date?: string | string[];
                    imagecount?: string | number;
                    pages?: string | number;
                    'access-restricted-item'?: string;
                  };
                  files?: Array<{ name: string; format?: string }>;
                }>(`https://archive.org/metadata/${encodeURIComponent(resolvedIa)}`, 5500),
              ]);

              if (inspectRes.status === 'fulfilled') {
                const info = inspectRes.value;
                if (info.pdf) resolvedPdfUrl = info.pdf;
                if (info.epub) resolvedEpubUrl = info.epub;
                if (info.txt) pushTxtCandidate(info.txt);
                if (info.pageCount && (!pageCount || info.pageCount > 0)) {
                  pageCount = info.pageCount;
                }
              }

              let restricted = false;
              let hasScanArchiveFiles = false;
              if (metaRes.status === 'fulfilled') {
                const meta = metaRes.value;
                const m = meta.metadata;
                if (m) {
                  const rawDesc = Array.isArray(m.description) ? m.description[0] : m.description;
                  if (!summary && rawDesc) summary = stripHtmlTags(rawDesc);
                  const rawPub = Array.isArray(m.publisher) ? m.publisher[0] : m.publisher;
                  if (!publisher && rawPub) publisher = rawPub;
                  const rawYear = Array.isArray(m.date) ? m.date[0] : m.date;
                  if (!publishedYear && rawYear) {
                    const yr = Number(String(rawYear).slice(0, 4));
                    if (!Number.isNaN(yr) && yr > 0) publishedYear = yr;
                  }
                  const imgCount = Number(m.imagecount || m.pages || 0);
                  if (!pageCount && Number.isFinite(imgCount) && imgCount > 0) {
                    pageCount = Math.round(imgCount);
                  }
                  restricted =
                    String(m['access-restricted-item'] || '').toLowerCase() === 'true';
                }
                if (Array.isArray(meta.files)) {
                  hasScanArchiveFiles = meta.files.some((f) => {
                    const fmt = (f.format || '').toLowerCase();
                    const nm = (f.name || '').toLowerCase();
                    return (
                      fmt.includes('jp2') ||
                      fmt.includes('scandata') ||
                      fmt.includes('djvu') ||
                      fmt.includes('image container pdf') ||
                      nm.endsWith('_jp2.zip') ||
                      nm.endsWith('_scandata.xml')
                    );
                  });
                }
              }

              if (!restricted) {
                const count =
                  typeof pageCount === 'number' && Number.isFinite(pageCount) && pageCount > 0
                    ? Math.min(5, Math.round(pageCount))
                    : 5;
                let hasPageImages = hasScanArchiveFiles;
                if (!hasPageImages) {
                  const probeUrl = `https://archive.org/download/${encodeURIComponent(resolvedIa)}/page/n0_w600.jpg`;
                  try {
                    const { response: probeRes } = await fetchWithSafeRedirects(
                      probeUrl,
                      {
                        method: 'GET',
                        headers: {
                          'User-Agent': 'BhashaBook/2.0 (+global-open-library)',
                          Range: 'bytes=0-63',
                        },
                      },
                      { validateUrl: assertSafePublicUrl, timeoutMs: 4200 }
                    );
                    if (
                      (probeRes.ok || probeRes.status === 206) &&
                      (probeRes.headers.get('content-type') || '').startsWith('image/')
                    ) {
                      hasPageImages = true;
                    }
                    await probeRes.body?.cancel().catch(() => {});
                  } catch {
                    // Fallback to PDF range rendering on client if scan image probe unavailable
                  }
                }
                if (hasPageImages) {
                  for (let i = 0; i < count; i++) {
                    const imgUrl = `https://archive.org/download/${encodeURIComponent(resolvedIa)}/page/n${i}_w600.jpg`;
                    initialPageImages.push(`/api/proxy-book?url=${encodeURIComponent(imgUrl)}`);
                  }
                }
              }
            } catch {
              // Non-fatal
            }
          }

          if (txtUrl) {
            pushTxtCandidate(txtUrl);
          }

          let verifiedTxtUrl = '';
          for (const candidateTxt of candidateTxtUrls) {
            if (initialPageExcerpts.length > 0) break;
            const rawSnippet = await fetchInitialTextSnippet(candidateTxt, 28000);
            if (rawSnippet) {
              const parsedPages = splitSnippetIntoInitialPages(rawSnippet);
              if (parsedPages.length > 0) {
                initialPageExcerpts = parsedPages;
                verifiedTxtUrl = candidateTxt;
                if (tableOfContents.length === 0) {
                  for (const tocItem of extractTocFromSnippet(rawSnippet)) {
                    addTocEntry(tocItem.title, tocItem.page);
                  }
                }
                break;
              }
            }
          }

          const finalTxtUrl = verifiedTxtUrl || candidateTxtUrls[0] || undefined;

          if (!summary) {
            const subjPart = subjects.length > 0 ? ` covering ${subjects.slice(0, 3).join(', ')}` : '';
            const yearPart = publishedYear ? ` (published ${publishedYear})` : '';
            const pagesPart = pageCount ? ` spanning approximately ${pageCount} pages` : '';
            summary = `“${title}” by ${authorName}${yearPart} is an archival edition${pagesPart}${subjPart}. Preview the available details and opening pages below before initiating a full scan.`;
          }

          if (!authorDetails) {
            const lifePart = authorLifespan ? `Active / Lifespan: ${authorLifespan}. ` : '';
            const subjPart =
              subjects.length > 0 ? `Known for works in ${subjects.slice(0, 3).join(', ')}. ` : '';
            const pubPart = publisher ? `Edition published by ${publisher}.` : '';
            authorDetails =
              `${lifePart}${subjPart}${pubPart}`.trim() ||
              `Cataloged work attributed to ${authorName}.`;
          }

          const resolvedFormats =
            resolvedPdfUrl || resolvedEpubUrl || finalTxtUrl
              ? {
                  pdf: resolvedPdfUrl || undefined,
                  epub: resolvedEpubUrl || undefined,
                  txt: finalTxtUrl,
                }
              : undefined;

          const previewPayload = {
            summary: summary.slice(0, 1400),
            authorName,
            authorDetails,
            authorLifespan: authorLifespan || undefined,
            publisher: publisher || undefined,
            publishedYear,
            pageCount,
            language,
            subjects: subjects.slice(0, 6),
            tableOfContents: tableOfContents.slice(0, 14),
            initialPageImages,
            initialPageExcerpts,
            iaIdentifier: resolvedIa || undefined,
            resolvedFormats,
          };

          const hasSubstantivePreview =
            initialPageImages.length > 0 ||
            initialPageExcerpts.length > 0 ||
            tableOfContents.length > 0 ||
            Boolean(resolvedFormats?.pdf || resolvedFormats?.epub || resolvedFormats?.txt);
          if (hasSubstantivePreview) {
            setCached(quickPreviewCache, cacheKey, previewPayload);
          }
          return previewPayload;
        } finally {
          inFlightQuickPreview.delete(cacheKey);
        }
      })();
      inFlightQuickPreview.set(cacheKey, pending);
    }

    const previewPayload = await pending;
    res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
    res.setHeader('X-BhashaBook-Preview-Cache', 'MISS');
    res.json(previewPayload);
  });

  /**
   * Smart Book Cover endpoint:
   * - Fetches covers server-side (bypassing browser CORS/ISP/rate-limit drops),
   * - Forces Open Library `default=false` so missing covers aren't 1x1 transparent GIFs,
   * - Rejects tiny (<800 byte) blank IA/OL placeholders and falls back cleanly to Archive page-0/page-1 scans,
   * - Disk-caches verified cover images for instant rendering across World Books & Quick View.
   */
  app.get('/api/book-cover', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const ia = typeof req.query.ia === 'string' ? req.query.ia.trim() : '';
    const safeIa = ia && /^[a-zA-Z0-9._-]+$/.test(ia) ? ia : '';
    const rawIsbn = typeof req.query.isbn === 'string' ? req.query.isbn.replace(/[^0-9Xx]/g, '').trim() : '';
    const safeIsbn = rawIsbn.length === 10 || rawIsbn.length === 13 ? rawIsbn.toUpperCase() : '';
    const cleanTitle = typeof req.query.title === 'string' ? req.query.title.replace(/\s+/g, ' ').trim().slice(0, 140) : '';
    const cleanAuthor = typeof req.query.author === 'string' ? req.query.author.replace(/\s+/g, ' ').trim().slice(0, 80) : '';

    const candidates: string[] = [];
    const seen = new Set<string>();
    const pushCandidate = (u: string) => {
      if (!u || seen.has(u)) return;
      seen.add(u);
      candidates.push(u);
    };

    if (rawUrl) {
      try {
        const parsed = await assertSafePublicUrl(rawUrl);
        if (parsed.hostname === 'covers.openlibrary.org' && !parsed.searchParams.has('default')) {
          parsed.searchParams.set('default', 'false');
        }
        pushCandidate(parsed.toString());
      } catch {
        // Ignore invalid primary URL if ISBN / Archive / metadata fallback exists
      }
    }

    if (safeIsbn) {
      pushCandidate(`https://covers.openlibrary.org/b/isbn/${encodeURIComponent(safeIsbn)}-L.jpg?default=false`);
      pushCandidate(`https://covers.openlibrary.org/b/isbn/${encodeURIComponent(safeIsbn)}-M.jpg?default=false`);
    }

    if (safeIa) {
      pushCandidate(`https://archive.org/services/img/${encodeURIComponent(safeIa)}`);
      pushCandidate(`https://archive.org/download/${encodeURIComponent(safeIa)}/page/n0_w400.jpg`);
      pushCandidate(`https://archive.org/download/${encodeURIComponent(safeIa)}/page/n1_w400.jpg`);
    }

    if (candidates.length === 0 && !safeIsbn && !cleanTitle) {
      res.status(404).end();
      return;
    }

    const coverKey = hashProxyKey(
      `cover::${candidates.join('|')}::isbn=${safeIsbn}::title=${cleanTitle.toLowerCase()}::author=${cleanAuthor.toLowerCase()}`
    );
    const missAt = coverMissCache.get(coverKey);
    if (missAt && Date.now() - missAt < 120_000) {
      res.status(404).end();
      return;
    }

    const cachedEntry = proxyDiskCache.get(coverKey);
    if (cachedEntry && Date.now() - cachedEntry.timestamp <= PROXY_CACHE_TTL_MS) {
      try {
        const stat = await fs.promises.stat(cachedEntry.filePath);
        if (stat.isFile() && stat.size >= 800) {
          proxyDiskCache.delete(coverKey);
          proxyDiskCache.set(coverKey, cachedEntry);
          res.setHeader('Content-Type', cachedEntry.contentType);
          res.setHeader('Content-Length', String(stat.size));
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.setHeader('X-BhashaBook-Cover-Cache', 'HIT');
          const readStream = fs.createReadStream(cachedEntry.filePath);
          readStream.on('error', () => {
            if (!res.headersSent) res.status(502).end();
            else res.destroy();
          });
          req.on('close', () => readStream.destroy());
          readStream.pipe(res);
          return;
        }
      } catch {
        proxyDiskCache.delete(coverKey);
      }
    }

    const tryDownloadValidImage = async (
      candidateUrl: string,
      timeoutMs = 5000
    ): Promise<{ buffer: Buffer; contentType: string } | null> => {
      try {
        const { response: upstream } = await fetchWithSafeRedirects(
          candidateUrl,
          {
            headers: {
              'User-Agent': 'BhashaBook/2.0 (+book-cover)',
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            },
          },
          { validateUrl: assertSafePublicUrl, timeoutMs }
        );
        if (!upstream.ok || upstream.status === 204) {
          await upstream.body?.cancel().catch(() => {});
          return null;
        }
        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (!contentType.startsWith('image/')) {
          await upstream.body?.cancel().catch(() => {});
          return null;
        }

        const arrayBuf = await upstream.arrayBuffer();
        if (arrayBuf.byteLength < 800 || arrayBuf.byteLength > 8 * 1024 * 1024) {
          // Reject 1x1 transparent GIFs (43B) and blank IA placeholder thumbs (350B)
          return null;
        }
        return { buffer: Buffer.from(arrayBuf), contentType };
      } catch {
        return null;
      }
    };

    const sendAndDiskCacheCover = (buffer: Buffer, contentType: string) => {
      const finalPath = path.join(PROXY_CACHE_DIR, `${coverKey}.img`);
      evictProxyCacheIfNeeded(buffer.byteLength);
      fs.promises
        .writeFile(finalPath, buffer)
        .then(() => {
          proxyDiskCache.delete(coverKey);
          proxyDiskCache.set(coverKey, {
            key: coverKey,
            filePath: finalPath,
            size: buffer.byteLength,
            contentType,
            timestamp: Date.now(),
          });
          proxyDiskCacheTotalBytes += buffer.byteLength;
        })
        .catch(() => {});

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-BhashaBook-Cover-Cache', 'MISS');
      res.send(buffer);
    };

    for (const candidateUrl of candidates) {
      const img = await tryDownloadValidImage(candidateUrl, 5000);
      if (img) {
        sendAndDiskCacheCover(img.buffer, img.contentType);
        return;
      }
    }

    // Dynamic fallback lookup when static URLs miss and ISBN or Title/Author metadata is available
    if (safeIsbn || cleanTitle) {
      const dynamicUrls: string[] = [];
      const addDynamic = (u?: string | null) => {
        if (!u) return;
        const normalized = u.replace(/^http:\/\//i, 'https://');
        if (!seen.has(normalized)) {
          seen.add(normalized);
          dynamicUrls.push(normalized);
        }
      };

      const searchQuery = [cleanTitle, cleanAuthor].filter(Boolean).join(' ').trim();
      await Promise.allSettled([
        (async () => {
          const olQuery = safeIsbn ? `isbn:${safeIsbn}` : searchQuery;
          if (!olQuery) return;
          const olRes = await fetch(
            `https://openlibrary.org/search.json?q=${encodeURIComponent(olQuery)}&limit=5`,
            {
              signal: AbortSignal.timeout(4500),
              headers: { 'User-Agent': 'BhashaBook/2.0 (+book-cover-lookup)' },
            }
          );
          if (!olRes.ok) return;
          const olJson = (await olRes.json()) as {
            docs?: Array<{ cover_i?: number; isbn?: string[] }>;
          };
          for (const doc of olJson.docs || []) {
            if (typeof doc.cover_i === 'number' && doc.cover_i > 0) {
              addDynamic(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`);
            }
            if (Array.isArray(doc.isbn) && doc.isbn[0]) {
              addDynamic(
                `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(doc.isbn[0])}-L.jpg?default=false`
              );
            }
          }
        })(),
        (async () => {
          const gbQuery = safeIsbn ? `isbn:${safeIsbn}` : searchQuery;
          if (!gbQuery) return;
          const gbRes = await fetch(
            `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(gbQuery)}&maxResults=4`,
            {
              signal: AbortSignal.timeout(4500),
              headers: { 'User-Agent': 'BhashaBook/2.0 (+book-cover-lookup)' },
            }
          );
          if (!gbRes.ok) return;
          const gbJson = (await gbRes.json()) as {
            items?: Array<{
              volumeInfo?: {
                imageLinks?: {
                  large?: string;
                  medium?: string;
                  thumbnail?: string;
                  smallThumbnail?: string;
                };
              };
            }>;
          };
          for (const item of gbJson.items || []) {
            const links = item?.volumeInfo?.imageLinks;
            if (!links) continue;
            addDynamic(links.large || links.medium || links.thumbnail || links.smallThumbnail);
          }
        })(),
        (async () => {
          if (!searchQuery) return;
          const iaRes = await fetch(
            `https://archive.org/advancedsearch.php?q=${encodeURIComponent(searchQuery)}+AND+mediatype%3Atexts&fl%5B%5D=identifier&rows=3&output=json`,
            {
              signal: AbortSignal.timeout(4500),
              headers: { 'User-Agent': 'BhashaBook/2.0 (+book-cover-lookup)' },
            }
          );
          if (!iaRes.ok) return;
          const iaJson = (await iaRes.json()) as {
            response?: { docs?: Array<{ identifier?: string }> };
          };
          for (const doc of iaJson.response?.docs || []) {
            if (doc.identifier && /^[a-zA-Z0-9._-]+$/.test(doc.identifier)) {
              addDynamic(`https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`);
            }
          }
        })(),
      ]);

      for (const dynUrl of dynamicUrls.slice(0, 6)) {
        const img = await tryDownloadValidImage(dynUrl, 4500);
        if (img) {
          sendAndDiskCacheCover(img.buffer, img.contentType);
          return;
        }
      }
    }

    coverMissCache.set(coverKey, Date.now());
    if (coverMissCache.size > 500) {
      const oldest = coverMissCache.keys().next().value;
      if (oldest) coverMissCache.delete(oldest);
    }
    res.status(404).end();
  });

  /**
   * High-speed streaming public book proxy (unlimited file size) exposed at both /api/proxy-book and /api/fetchBookFile:
   * - Direct chunked piping + backpressure (zero full-file RAM buffering for huge files)
   * - Optional attachment Content-Disposition streaming via ?download=1&filename=...
   * - Server-side disk cache for files <= 50MB
   * - Strict DNS SSRF protection, 0-byte & HTML rejection, and activity-aware idle timeout
   */
  app.get(['/api/proxy-book', '/api/fetchBookFile'], async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const expectPdf =
      req.query.expect === 'pdf' || /\.pdf(\?|$)/i.test(rawUrl);
    const wantsAttachment =
      req.query.download === '1' || req.query.download === 'true';
    const rawDownloadName =
      typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }

    let parsed: URL;
    try {
      parsed = await assertSafePublicUrl(rawUrl);
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'URL not permitted' });
      return;
    }

    const fallbackBaseName = (() => {
      try {
        const lastSeg = decodeURIComponent(parsed.pathname.split('/').pop() || '');
        return lastSeg || (expectPdf ? 'book.pdf' : 'book-download');
      } catch {
        return expectPdf ? 'book.pdf' : 'book-download';
      }
    })();
    const safeDownloadName =
      (rawDownloadName || fallbackBaseName)
        .replace(/[<>:"/\\|?*\r\n\u0000-\u001f]+/g, '-')
        .replace(/\s+/g, ' ')
        .trim() || (expectPdf ? 'book.pdf' : 'book-download');
    const asciiFallbackName =
      safeDownloadName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '') ||
      (expectPdf ? 'book.pdf' : 'book-download');
    const applyDownloadHeaders = () => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (wantsAttachment) {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${asciiFallbackName}"; filename*=UTF-8''${encodeURIComponent(
            safeDownloadName
          )}`
        );
      }
    };

    const cacheKey = hashProxyKey(parsed.toString());
    const cachedEntry = proxyDiskCache.get(cacheKey);
    if (cachedEntry && Date.now() - cachedEntry.timestamp <= PROXY_CACHE_TTL_MS) {
      try {
        const stat = await fs.promises.stat(cachedEntry.filePath);
        if (stat.isFile() && stat.size > 0) {
          // Refresh LRU order
          proxyDiskCache.delete(cacheKey);
          proxyDiskCache.set(cacheKey, cachedEntry);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Type', cachedEntry.contentType);
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.setHeader('X-BhashaBook-Cache', 'HIT');
          applyDownloadHeaders();

          const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
          const rangeMatch = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
          if (rangeMatch) {
            const start = Math.max(0, Number(rangeMatch[1]));
            const requestedEnd = rangeMatch[2] ? Number(rangeMatch[2]) : stat.size - 1;
            const end = Math.min(stat.size - 1, Math.max(start, requestedEnd));
            if (start < stat.size && start <= end) {
              res.status(206);
              res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
              res.setHeader('Content-Length', String(end - start + 1));
              const sliceStream = fs.createReadStream(cachedEntry.filePath, { start, end });
              sliceStream.on('error', () => {
                if (!res.headersSent) res.status(502).end();
                else res.destroy();
              });
              req.on('close', () => sliceStream.destroy());
              sliceStream.pipe(res);
              return;
            }
          }

          res.setHeader('Content-Length', String(stat.size));
          const readStream = fs.createReadStream(cachedEntry.filePath);
          readStream.on('error', () => {
            if (!res.headersSent) res.status(502).end();
            else res.destroy();
          });
          req.on('close', () => readStream.destroy());
          readStream.pipe(res);
          return;
        }
      } catch {
        proxyDiskCache.delete(cacheKey);
      }
    }

    const controller = new AbortController();
    let idleTimeout: ReturnType<typeof setTimeout> | null = null;
    const armIdleTimeout = (ms = 90000) => {
      if (idleTimeout) clearTimeout(idleTimeout);
      idleTimeout = setTimeout(() => controller.abort(), ms);
    };
    armIdleTimeout(45000);

    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const tmpPartPath = path.join(
      PROXY_CACHE_DIR,
      `${cacheKey}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.part`
    );
    let cacheWriteStream: fs.WriteStream | null = null;
    let cacheAborted = false;

    const cleanupTempFile = () => {
      if (cacheWriteStream) {
        try {
          cacheWriteStream.destroy();
        } catch {
          // ignore
        }
        cacheWriteStream = null;
      }
      fs.promises.unlink(tmpPartPath).catch(() => {});
    };

    try {
      const incomingRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      const validRangeHeader = /^bytes=\d+-\d*$/.test(incomingRange) ? incomingRange : '';
      const isOffsetRange = validRangeHeader ? !validRangeHeader.startsWith('bytes=0-') : false;

      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'BhashaBook/2.0 (+public-domain-reader)',
      };
      if (validRangeHeader) {
        upstreamHeaders.Range = validRangeHeader;
      }

      const fetchedInitial = await fetchWithSafeRedirects(
        parsed.toString(),
        { headers: upstreamHeaders },
        {
          validateUrl: assertSafePublicUrl,
          timeoutMs: 0,
          signal: controller.signal,
        }
      );
      let upstream = fetchedInitial.response;
      let resolvedUpstreamUrl = fetchedInitial.finalUrl;

      if (!upstream.ok || upstream.status === 204) {
        await upstream.body?.cancel().catch(() => {});
        const msg =
          upstream.status === 401
            ? 'Source requires authorization (HTTP 401) — this edition may be borrow-only or restricted.'
            : upstream.status === 403
            ? 'Access restricted by source archive (HTTP 403).'
            : upstream.status === 404
            ? 'Book file not found at source archive (HTTP 404).'
            : `Upstream HTTP ${upstream.status}`;
        res.status(upstream.status === 204 ? 502 : upstream.status).json({
          error: msg,
        });
        return;
      }

      // Standard Ebooks serves an XHTML redirect page with a short-lived ?download-token=... before the EPUB ZIP
      const initialCt = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        parsed.hostname.endsWith('standardebooks.org') &&
        /\.epub$/i.test(parsed.pathname) &&
        (initialCt.includes('html') || initialCt.includes('xml'))
      ) {
        const interstitial = (await upstream.text()).slice(0, 64_000);
        const tokenMatch =
          interstitial.match(/http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"'\s>]+)/i) ||
          interstitial.match(/href=["']([^"']+\?download-token=[^"']+)["']/i);
        if (tokenMatch?.[1]) {
          const tokenUrl = new URL(tokenMatch[1], resolvedUpstreamUrl || parsed.toString()).toString();
          const fetchedToken = await fetchWithSafeRedirects(
            tokenUrl,
            { headers: upstreamHeaders },
            {
              validateUrl: assertSafePublicUrl,
              timeoutMs: 0,
              signal: controller.signal,
            }
          );
          upstream = fetchedToken.response;
          resolvedUpstreamUrl = fetchedToken.finalUrl;
          if (!upstream.ok || upstream.status === 204) {
            await upstream.body?.cancel().catch(() => {});
            res.status(upstream.status === 204 ? 502 : upstream.status).json({
              error: `Upstream HTTP ${upstream.status}`,
            });
            return;
          }
        }
      }

      const isPartial206 = upstream.status === 206;
      const upstreamContentRange = upstream.headers.get('content-range');
      const upstreamAcceptRanges = upstream.headers.get('accept-ranges');
      const contentLengthHeader = upstream.headers.get('content-length');
      const contentLength = contentLengthHeader !== null ? Number(contentLengthHeader) : -1;
      if (contentLength === 0) {
        res.status(502).json({ error: 'Upstream returned an empty (0-byte) file.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      if (expectPdf && contentType.toLowerCase().includes('text/html')) {
        res.status(502).json({ error: 'Upstream returned an HTML page instead of a PDF file.' });
        return;
      }

      if (!upstream.body) {
        res.status(502).json({ error: 'Empty upstream body' });
        return;
      }

      const shouldCacheOnDisk =
        !isPartial206 &&
        !validRangeHeader &&
        (contentLength <= 0 || contentLength <= PROXY_CACHE_MAX_FILE_BYTES);
      if (shouldCacheOnDisk) {
        try {
          cacheWriteStream = fs.createWriteStream(tmpPartPath);
          cacheWriteStream.on('error', () => {
            cacheAborted = true;
            cleanupTempFile();
          });
        } catch {
          cacheWriteStream = null;
        }
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as Parameters<typeof Readable.fromWeb>[0]
      );

      let headersWritten = false;
      let bytesSent = 0;

      const writeResponseHeaders = () => {
        if (headersWritten) return;
        headersWritten = true;
        if (isPartial206) {
          res.status(206);
        }
        if (upstreamContentRange) {
          res.setHeader('Content-Range', upstreamContentRange);
        }
        if (upstreamAcceptRanges || isPartial206) {
          res.setHeader('Accept-Ranges', upstreamAcceptRanges || 'bytes');
        }
        res.setHeader('Content-Type', contentType);
        if (contentLength > 0) {
          res.setHeader('Content-Length', String(contentLength));
        }
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('X-BhashaBook-Cache', isPartial206 ? 'RANGE' : 'MISS');
        applyDownloadHeaders();
      };

      nodeStream.on('data', (chunk: Buffer) => {
        armIdleTimeout(90000);
        if (!headersWritten) {
          if (expectPdf && !isOffsetRange) {
            const head = chunk.subarray(0, 256).toString('latin1').trimStart();
            if (/^(?:<!doctype|<html|<head|<script)/i.test(head)) {
              nodeStream.destroy();
              cleanupTempFile();
              res.status(502).json({
                error: 'Upstream served HTML instead of PDF binary content.',
              });
              return;
            }
          }
          writeResponseHeaders();
        }
        bytesSent += chunk.byteLength;
        if (cacheWriteStream && !cacheAborted) {
          if (bytesSent > PROXY_CACHE_MAX_FILE_BYTES) {
            cacheAborted = true;
            cleanupTempFile();
          } else {
            cacheWriteStream.write(chunk);
          }
        }
        if (!res.write(chunk)) {
          nodeStream.pause();
          res.once('drain', () => nodeStream.resume());
        }
      });

      nodeStream.on('end', () => {
        if (!headersWritten && bytesSent === 0) {
          cleanupTempFile();
          res.status(502).json({ error: 'Upstream returned 0 bytes.' });
          return;
        }
        if (contentLength > 0 && bytesSent < contentLength) {
          cleanupTempFile();
          res.destroy();
          return;
        }

        if (cacheWriteStream && !cacheAborted && bytesSent > 0) {
          const finalPath = path.join(PROXY_CACHE_DIR, `${cacheKey}.bin`);
          const writer = cacheWriteStream;
          cacheWriteStream = null;
          writer.end(() => {
            evictProxyCacheIfNeeded(bytesSent);
            fs.promises
              .rename(tmpPartPath, finalPath)
              .then(() => {
                proxyDiskCache.delete(cacheKey);
                proxyDiskCache.set(cacheKey, {
                  key: cacheKey,
                  filePath: finalPath,
                  size: bytesSent,
                  contentType,
                  timestamp: Date.now(),
                });
                proxyDiskCacheTotalBytes += bytesSent;
              })
              .catch(() => {
                fs.promises.unlink(tmpPartPath).catch(() => {});
              });
          });
        } else {
          cleanupTempFile();
        }
        res.end();
      });

      nodeStream.on('error', () => {
        cleanupTempFile();
        if (!headersWritten && !res.headersSent) {
          res.status(502).json({ error: 'Stream interrupted while fetching file.' });
        } else {
          res.destroy();
        }
      });
    } catch (err) {
      cleanupTempFile();
      const message = err instanceof Error ? err.message : 'Proxy fetch failed';
      if (!res.headersSent) {
        res.status(502).json({ error: message });
      }
    } finally {
      if (idleTimeout) clearTimeout(idleTimeout);
    }
  });

  const GEMINI_ONLY_INDIAN_LANGS = new Set(['ks', 'sat', 'brx', 'tcy', 'mag', 'hne', 'lus']);
  const TARGET_LANGUAGE_LABELS: Record<string, string> = {
    hi: 'Hindi (हिन्दी, Devanagari script)',
    ur: 'Urdu (اردو, Nastaliq/Arabic script)',
    en: 'English',
    ar: 'Arabic (العربية)',
    bn: 'Bengali (বাংলা)',
    ta: 'Tamil (தமிழ்)',
    te: 'Telugu (తెలుగు)',
    mr: 'Marathi (मराठी, Devanagari script)',
    gu: 'Gujarati (ગુજરાતી)',
    pa: 'Punjabi (ਪੰਜਾਬੀ, Gurmukhi script)',
    kn: 'Kannada (ಕನ್ನಡ)',
    ml: 'Malayalam (മലയാളം)',
    or: 'Odia (ଓଡ଼ିଆ)',
    as: 'Assamese (অসমীয়া)',
    ne: 'Nepali (नेपाली, Devanagari script)',
    sa: 'Sanskrit (संस्कृतम्, Devanagari script)',
    sd: 'Sindhi (سنڌي)',
    ks: 'Kashmiri (کٲشُر, standard Perso-Arabic script ONLY — never use Gurmukhi, Punjabi, or Devanagari characters)',
    bho: 'Bhojpuri (भोजपुरी, Devanagari script)',
    mai: 'Maithili (मैथिली, Devanagari script)',
    doi: 'Dogri (डोगरी, Devanagari script)',
    kok: 'Konkani (कोंकणी, Devanagari script)',
    'mni-Mtei': 'Manipuri / Meitei (ꯃꯩꯇꯩꯂꯣꯟ)',
    sat: 'Santali (ᱥᱟᱱᱛᱟᱲᱤ / संताली)',
    brx: 'Bodo (बर’ / बोडो, Devanagari script)',
    tcy: 'Tulu (ತುಳು)',
    mag: 'Magahi (मगही, Devanagari script)',
    hne: 'Chhattisgarhi (छत्तीसगढ़ी, Devanagari script)',
    lus: 'Mizo (Mizo ṭawng)',
  };

  const normalizeServerLangForGtx = (rawLang: string, fallback = 'en'): string => {
    const trimmed = (rawLang || '').trim();
    if (!trimmed) return fallback;
    const lower = trimmed.toLowerCase();
    if (lower === 'auto') return 'auto';
    if (/^zh[-_]?(tw|hk|hant)/i.test(trimmed)) return 'zh-TW';
    if (/^zh(?:[-_](cn|sg|hans))?$/i.test(trimmed)) return 'zh-CN';
    if (lower === 'mni' || lower === 'mni-mtei') return 'mni-Mtei';
    const base = trimmed.split(/[-_]/)[0].toLowerCase();
    return base || fallback;
  };

  const detectServerArabicScriptLang = (text: string): 'ar' | 'ur' | 'fa' | null => {
    const clean = (text || '').slice(0, 3000);
    const arabicScript = (clean.match(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
    const nonWs = Math.max(1, clean.replace(/\s+/g, '').length);
    if (arabicScript / nonWs <= 0.15) return null;
    const urduMarkers = (
      clean.match(/[\u0679\u0688\u0691\u06BA\u06C1\u06D2\u06BE\u06AF\u0686\u067E\u0698]/g) || []
    ).length;
    const urduWords = (
      clean.match(/(?:^|\s)(?:کے|کی|کا|کو|میں|ہے|ہیں|نہیں|اور|سے|پر)(?=\s|$)/g) || []
    ).length;
    if (urduMarkers >= 2 || urduWords >= 2) return 'ur';
    const persianMarkers = (
      clean.match(/(?:^|\s)(?:است|در|را|به|از|این|می‌|شد|با)(?=\s|$)/g) || []
    ).length;
    if (persianMarkers >= 2) return 'fa';
    return 'ar';
  };

  const detectServerAnyScriptLang = (text: string): string | null => {
    const arabicRes = detectServerArabicScriptLang(text);
    if (arabicRes) return arabicRes;
    const clean = (text || '').slice(0, 3000);
    const nonWs = Math.max(1, clean.replace(/\s+/g, '').length);
    const count = (re: RegExp) => (clean.match(re) || []).length;
    if (count(/[\u0900-\u097F]/g) / nonWs > 0.15) return 'hi';
    if (count(/[\u0980-\u09FF]/g) / nonWs > 0.15) return 'bn';
    if (count(/[\u0B80-\u0BFF]/g) / nonWs > 0.15) return 'ta';
    if (count(/[\u0C00-\u0C7F]/g) / nonWs > 0.15) return 'te';
    if (count(/[\u0A80-\u0AFF]/g) / nonWs > 0.15) return 'gu';
    if (count(/[\u0A00-\u0A7F]/g) / nonWs > 0.15) return 'pa';
    if (count(/[\u0C80-\u0CFF]/g) / nonWs > 0.15) return 'kn';
    if (count(/[\u0D00-\u0D7F]/g) / nonWs > 0.15) return 'ml';
    if (count(/[\u0B00-\u0B7F]/g) / nonWs > 0.15) return 'or';
    if (count(/[\u0D80-\u0DFF]/g) / nonWs > 0.15) return 'si';
    if (count(/[\u0400-\u04FF]/g) / nonWs > 0.15) return 'ru';
    if (count(/[\u0370-\u03FF]/g) / nonWs > 0.15) return 'el';
    if (count(/[\u0590-\u05FF]/g) / nonWs > 0.15) return 'he';
    if (count(/[\u3040-\u30FF]/g) / nonWs > 0.1) return 'ja';
    if (count(/[\uAC00-\uD7AF\u1100-\u11FF]/g) / nonWs > 0.15) return 'ko';
    if (count(/[\u4E00-\u9FFF]/g) / nonWs > 0.15) return 'zh-CN';
    if (count(/[\u0E00-\u0E7F]/g) / nonWs > 0.15) return 'th';
    if (count(/[\u10A0-\u10FF]/g) / nonWs > 0.15) return 'ka';
    if (count(/[\u0530-\u058F]/g) / nonWs > 0.15) return 'hy';
    if (count(/[\u1200-\u137F]/g) / nonWs > 0.15) return 'am';
    return null;
  };

  const waitTransientBackoff = (ms: number): Promise<void> =>
    ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

  const resolveServerTargetLabel = (langCode: string): string => {
    const clean = (langCode || '').trim();
    if (!clean) return 'Hindi';
    if (TARGET_LANGUAGE_LABELS[clean]) return TARGET_LANGUAGE_LABELS[clean];
    const base = normalizeServerLangForGtx(clean, clean);
    if (TARGET_LANGUAGE_LABELS[base]) return TARGET_LANGUAGE_LABELS[base];
    const normWorld = normalizeWorldLanguageCode(clean);
    const meta = findWorldLanguage(clean);
    if (meta && (meta.code.toLowerCase() === clean.toLowerCase() || meta.code.toLowerCase() === normWorld.toLowerCase())) {
      return meta.label || meta.name;
    }
    try {
      const display = new Intl.DisplayNames(['en'], { type: 'language' }).of(clean);
      if (display && display !== clean) return `${display} (${clean})`;
    } catch {
      // ignore Intl.DisplayNames errors on uncommon codes
    }
    return clean;
  };

  const parseOcrJsonBlocks = (rawText: string): unknown[] => parseStrictJsonBlocks(rawText);

  const stripOuterTranslationWrappers = (text: string): string =>
    stripBackstageTranslationArtifacts(text);

  const ISLAMIC_HINDI_LEXICON_RULE = [
    'Strictly employ authentic Islamic theological Hindi terminology in standard Devanagari script, reflecting traditional Islamic discourse, dignity, and respect while avoiding Sanskritized or culturally mismatched religious vocabulary:',
    '- Always use "अल्लाह" for الله (never ईश्वर, भगवान, परमात्मा, परमेश्वर, or प्रभु), "रब" or "परवरदिगार" for رب, and "सारे जहाँ के रब" for رب العالمين.',
    '- Always use "दुआ" for دعاء (never प्रार्थना, वंदना, or अर्चना), "नमाज़" for صلاة (never पूजा or अर्चना), "इबादत" for عبادة (never आराधना or भक्ति), "गुनाह" for ذنب/إثم (never पाप), "मग़फ़िरत" or "बख़्शिश" for مغفرة, "तौबा" for توبة, "सवाब" or "अज्र" for ثواب/أجر, "जन्नत" for جنة (never स्वर्ग), "जहन्नम" for جهنم (never नर्क/नरक/पाताल), "आख़िरत" for آخرة, "क़यामत" for قيامة (never प्रलय), "फ़रिश्ते" / "फ़रिश्ता" for ملائكة (never देवता/देवदूत), "रोज़ा" for صيام/صوم (never व्रत/उपवास), "ज़कात" / "सदक़ा" for زكاة/صدقة (never दान/भिक्षा), "हज" for حج, "आयत" for آية, "वही" for وحي, "ईमान" for إيمان, "मोमिन" for مؤمن (never भक्त/श्रद्धालु), "तक़वा" for تقوى, "हिदायत" for هداية, "अज़ाब" for عذاب, "रहमत" for رحمة, "बरकत" for بركة, "नेमत" for نعمة, "शैतान" / "इब्लीस" for شيطان/إبليس.',
    '- Translate scholarly titles accurately ("मुहद्दिस" for المحدث — never अद्यतन, "अल्लामा" for العلامة, "आभार एवं सराहना" or "शुक्रिया और क़द्रदानी" for شكر وتقدير).',
    '- Use "नबी" and "रसूल" for prophets/messengers (never भविष्यवक्ता/ईश्वरदूत) and "सहाबा" / "सहाबी" for companions (صحابہ) instead of शिष्य/अनुयायी/साथियों.',
    '- Include appropriate traditional Islamic honorifics and respectful phrasing whenever prophets, angels, or companions are mentioned or referred to: "सल्लल्लाहु अलैहि वसल्लम" for Prophet Muhammad ﷺ (صلى الله عليه وسلم), "अलैहिस्सलाम" for other prophets and angels (عليه السلام), "रज़ियल्लाहु अन्हु / अन्हा / अन्हुम" for companions (رضي الله عنه/عنها/عنهم), and respectful discourse verbs such as "फ़रमाया", "इर्शाद फ़रमाया", "अता फ़रमाया", "नाज़िल फ़रमाया", and "हुक्म दिया".',
  ].join(' ');

  const enforceIslamicHindiLexiconFallback = (
    text: string,
    slCode: string,
    tlCode: string,
    sourceText = ''
  ): string => {
    if (tlCode !== 'hi' || !shouldApplyIslamicHindiLexicon(slCode, sourceText)) return text;
    return text
      .replace(/ﷺ/g, ' सल्लल्लाहु अलैहि वसल्लम')
      .replace(/हमारे भगवान/g, 'हमारे रब')
      .replace(/हे भगवान|हे ईश्वर|हे प्रभु/g, 'या अल्लाह')
      .replace(
        /दुनिया\s+के\s+(?:अल्लाह|भगवान|ईश्वर|रब|स्वामी)|जगत\s+के\s+(?:स्वामी|ईश्वर|अल्लाह|रब)/g,
        'सारे जहाँ के रब'
      )
      .replace(
        /(?:अल्लाह|ईश्वर|भगवान)\s+(?:की\s+)?शांति\s+(?:और\s+आशीर्वाद\s+)?उन\s+पर\s+हो/g,
        'सल्लल्लाहु अलैहि वसल्लम'
      )
      .replace(/उन\s+पर\s+शांति\s+हो/g, 'अलैहिस्सलाम')
      .replace(/(?:अल्लाह|ईश्वर|भगवान)\s+उनसे\s+प्रसन्न\s+हो/g, 'रज़ियल्लाहु अन्हु')
      .replace(/(?<![\u0900-\u097F])(भगवान|ईश्वर|परमात्मा|परमेश्वर)(?![\u0900-\u097F])/g, 'अल्लाह')
      .replace(/(?<![\u0900-\u097F])प्रभु(?![\u0900-\u097F])/g, 'रब')
      .replace(/अद्यतन\s+शेख/g, 'मुहद्दिस शेख')
      .replace(/प्रार्थनाएँ/g, 'दुआएँ')
      .replace(/प्रार्थनाओं/g, 'दुआओं')
      .replace(/प्रार्थनाओ/g, 'दुआओ')
      .replace(/(?<![\u0900-\u097F])प्रार्थना(?![\u0900-\u097F])/g, 'दुआ')
      .replace(/आशीर्वादों/g, 'बरकतों')
      .replace(/आशीर्वाद\s+और\s+आशीर्वाद/g, 'रहमत और बरकत')
      .replace(/(?<![\u0900-\u097F])आशीर्वाद(?![\u0900-\u097F])/g, 'बरकत')
      .replace(/परिवार\s+और\s+साथियों/g, 'आल और सहाबा')
      .replace(/(मुहम्मद|नबी|रसूल)([^।.\n]{0,45})साथियों/g, '$1$2सहाबा')
      .replace(/शांति\s+प्रदान\s+करें/g, 'सलामती अता फ़रमाएँ')
      .replace(/अल्लाह\s+की\s+स्तुति\s+(?:करो|हो)/g, 'तमाम तारीफ़ें अल्लाह के लिए हैं')
      .replace(/(?<![\u0900-\u097F])स्तुति(?![\u0900-\u097F])/g, 'तारीफ़')
      .replace(/(?<![\u0900-\u097F])(पूजा|अर्चना|आराधना)(?![\u0900-\u097F])/g, 'इबादत')
      .replace(/(?<![\u0900-\u097F])स्वर्ग(?![\u0900-\u097F])/g, 'जन्नत')
      .replace(/(?<![\u0900-\u097F])(नर्क|नरक)(?![\u0900-\u097F])/g, 'जहन्नम')
      .replace(/(?<![\u0900-\u097F])पापों(?![\u0900-\u097F])/g, 'गुनाहों')
      .replace(/(?<![\u0900-\u097F])पाप(?![\u0900-\u097F])/g, 'गुनाह')
      .replace(/देवदूतों|देवताओं/g, 'फ़रिश्तों')
      .replace(/देवदूत/g, 'फ़रिश्ता')
      .replace(/(?<![\u0900-\u097F])(भविष्यवक्ता|ईश्वरदूत)(?![\u0900-\u097F])/g, 'नबी')
      .replace(/(?<![\u0900-\u097F])उपवासों(?![\u0900-\u097F])/g, 'रोज़ों')
      .replace(/(?<![\u0900-\u097F])उपवास(?![\u0900-\u097F])/g, 'रोज़ा')
      .replace(/श्रद्धालुओं|भक्तों/g, 'मोमिनों')
      .replace(/(?<![\u0900-\u097F])(श्रद्धालु|भक्त)(?![\u0900-\u097F])/g, 'मोमिन')
      .replace(/(?<![\u0900-\u097F])प्रलय(?![\u0900-\u097F])/g, 'क़यामत');
  };

  const serverTranslateCache = new Map<string, unknown>();
  const inFlightTranslateRequests = new Map<
    string,
    Promise<{ status: number; payload?: unknown; error?: string }>
  >();

  const fetchGtxFromHost = async (
    baseUrl: string,
    q: string,
    timeoutMs: number
  ): Promise<{ ok: boolean; status: number; data?: unknown }> => {
    const hostCtrl = new AbortController();
    const hostTimer = setTimeout(() => hostCtrl.abort(), timeoutMs);
    try {
      let upstream: Response;
      if (q.length > 450) {
        const form = new URLSearchParams({ q });
        upstream = await fetch(baseUrl, {
          method: 'POST',
          signal: hostCtrl.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0',
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: form.toString(),
        });
      } else {
        upstream = await fetch(`${baseUrl}&q=${encodeURIComponent(q)}`, {
          signal: hostCtrl.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
      }
      if (!upstream.ok) {
        return { ok: false, status: upstream.status };
      }
      const data = await upstream.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        return { ok: true, status: upstream.status, data };
      }
      return { ok: false, status: 502 };
    } catch {
      return { ok: false, status: 502 };
    } finally {
      clearTimeout(hostTimer);
    }
  };

  const fetchGtxRace = async (
    gtxHosts: string[],
    q: string,
    timeoutMs = 4200
  ): Promise<{ data?: unknown; status: number }> => {
    let lastStatus = 502;
    try {
      const winner = await Promise.any(
        gtxHosts.map(async (baseUrl) => {
          const result = await fetchGtxFromHost(baseUrl, q, timeoutMs);
          lastStatus = result.status;
          if (!result.ok || !result.data) {
            throw new Error(`GTX_${result.status}`);
          }
          return result.data;
        })
      );
      return { data: winner, status: 200 };
    } catch {
      return { status: lastStatus };
    }
  };

  const cleanServerParagraphText = (raw: string): string => {
    let out = preserveAndRepairDevanagari((raw || '').replace(/\r\n?/g, '\n'));
    out = out.replace(/([A-Za-z\u00C0-\u024F]{2,})-\s*\n+\s*([a-z\u00C0-\u024F]{2,})/g, '$1$2');
    out = out
      .replace(/\s*\n+\s*/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/^[=:;>\\~|<*^`\s]*[=:;>\\~|<*^`]\s+(?=[\p{L}0-9"'])/u, '')
      .replace(/\s+([,.;:!?।॥])/g, '$1')
      .trim();
    return preserveAndRepairDevanagari(out);
  };

  const looksSuspiciousServerTranslation = (
    srcText: string,
    outText: string,
    tlCode: string,
    mode: string
  ): boolean => {
    if (mode === 'transliterate') return false;
    const out = cleanServerParagraphText(outText);
    const src = cleanServerParagraphText(srcText);
    if (!out) return true;
    const tlBase = (tlCode || 'hi').split('-')[0].toLowerCase();
    const nonLatinTargets = new Set([
      'hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne', 'brx',
      'ur', 'ar', 'fa', 'ps', 'sd', 'ks', 'ug', 'ckb',
      'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'as', 'si',
      'ru', 'uk', 'bg', 'sr', 'el', 'he', 'ja', 'ko', 'zh', 'th',
    ]);
    if (nonLatinTargets.has(tlBase)) {
      const srcLetters = (src.match(/\p{L}/gu) || []).length;
      const outLetters = (out.match(/\p{L}/gu) || []).length;
      const outLatin = (out.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
      if (srcLetters >= 12 && out === src) return true;
      if (outLetters >= 16 && outLatin / outLetters > 0.45) return true;
    }
    if (['hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne'].includes(tlBase)) {
      const devaWords = out.match(/[\u0900-\u097F]+/g) || [];
      if (devaWords.some((w) => w.length >= 20)) return true;
      if (devaWords.length >= 3) {
        const chandraCount = devaWords.filter((w) => /[\u0949\u0945\u090D\u0911]/.test(w)).length;
        if (chandraCount >= 3 && chandraCount / devaWords.length >= 0.42) return true;
      }
    }
    return false;
  };

  const handleTranslateRequest = async (
    rawSl: string,
    rawTl: string,
    rawQ: string,
    rawMode: string,
    res: express.Response,
    simple = false,
    preferGemini = false
  ) => {
    const normalizedSl = normalizeServerLangForGtx(rawSl, 'auto');
    const inferredScriptLang = detectServerAnyScriptLang(rawQ);
    const sl =
      inferredScriptLang &&
      (normalizedSl === 'auto' ||
        normalizedSl === 'en' ||
        (['hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok'].includes(normalizedSl) &&
          inferredScriptLang !== 'hi'))
        ? inferredScriptLang
        : normalizedSl;
    const tl = normalizeServerLangForGtx(rawTl === 'auto' ? 'hi' : rawTl, 'hi');
    const mode =
      rawMode === 'literal' ||
      rawMode === 'tutor' ||
      rawMode === 'literary' ||
      rawMode === 'transliterate'
        ? rawMode
        : 'free';
    const isTransliterate = mode === 'transliterate';
    const isLiterary = mode === 'literary';
    const effectiveSimple = isLiterary ? false : simple;
    const q = rawQ;

    if (!q || q.length > 5000) {
      res.status(400).json({ error: 'Invalid query text' });
      return;
    }

    const cacheKey = `v2::${sl}::${tl}::${mode}::${effectiveSimple ? '1' : '0'}::${preferGemini ? 'g1' : 'g0'}::${q}`;
    const cached = serverTranslateCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    let pending = inFlightTranslateRequests.get(cacheKey);
    if (!pending) {
      pending = (async (): Promise<{ status: number; payload?: unknown; error?: string }> => {
        const gtxHosts = [
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t`,
          `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t`,
        ];

        let lastStatus = 502;
        const containsArabicScript = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(q);
        const isIndianGeminiOnly =
          GEMINI_ONLY_INDIAN_LANGS.has(tl.toLowerCase()) ||
          GEMINI_ONLY_INDIAN_LANGS.has(sl.toLowerCase());
        const preferGeminiDirect =
          preferGemini ||
          effectiveSimple ||
          isTransliterate ||
          isLiterary ||
          mode === 'literal' ||
          mode === 'tutor' ||
          isIndianGeminiOnly ||
          (tl === 'hi' && q.trim().length >= 55) ||
          (tl === 'hi' && (sl === 'ar' || containsArabicScript));

        const cacheSave = (payload: unknown) => {
          if (serverTranslateCache.size >= 2500) {
            const oldest = serverTranslateCache.keys().next().value;
            if (oldest) serverTranslateCache.delete(oldest);
          }
          serverTranslateCache.set(cacheKey, payload);
          return { status: 200, payload };
        };

        try {
          if (!preferGeminiDirect) {
            const raced = await fetchGtxRace(gtxHosts, q, 4200);
            lastStatus = raced.status;
            if (raced.data && Array.isArray(raced.data) && Array.isArray(raced.data[0])) {
              raced.data[0] = (raced.data[0] as Array<[string, ...unknown[]]>).map((seg) =>
                typeof seg?.[0] === 'string'
                  ? [preserveAndRepairDevanagari(seg[0]), ...seg.slice(1)]
                  : seg
              );
              const gtxJoined = (raced.data[0] as Array<[string, ...unknown[]]>)
                .map((seg) => (typeof seg?.[0] === 'string' ? seg[0] : ''))
                .join('')
                .trim();
              if (!looksSuspiciousServerTranslation(q, gtxJoined, tl, mode)) {
                return cacheSave(raced.data);
              }
            }
          }

          // Direct Server Gemini translation / phonetic transliteration
          const ai = getServerGeminiClient();
          if (ai) {
            const isHindiTarget = tl === 'hi';
            const applyIslamicLexicon = isHindiTarget && shouldApplyIslamicHindiLexicon(sl, q);
            const islamicLexiconClause = applyIslamicLexicon ? ` ${ISLAMIC_HINDI_LEXICON_RULE}` : '';
            const isStrictLiteral = mode === 'literal';
            const targetDesc = resolveServerTargetLabel(tl);
            const simpleRule = effectiveSimple
              ? 'Write in exceptionally clear, simple, everyday plain words with short natural sentences so both children and elderly readers understand immediately. Avoid rare literary words, archaic jargon, or tangled clauses.'
              : '';

            const systemInstruction = isTransliterate
              ? [
                  'You are a precision universal phonetic script transliteration engine supporting all world languages and scripts.',
                  isHindiTarget
                    ? 'Auto-detect the source language and script (Arabic, Urdu, Persian, English/Latin, Bengali, Tamil, Telugu, Gujarati, Punjabi, Kannada, Malayalam, Odia, Russian/Cyrillic, Chinese, Japanese, Korean, French, Spanish, German, etc.) and phonetically transliterate EVERY word sound-for-sound verbatim into Devanagari script — do NOT translate meaning or replace original vocabulary with synonyms.'
                    : `Auto-detect the source language and script and phonetically transliterate the text verbatim into the script of ${targetDesc} without translating meaning.`,
                  'When the source uses Arabic/Urdu/Persian script into Devanagari: use proper nukta consonants (क़, ख़, ग़, ज़, ड़, ढ़, फ़), Arabic sun-letter assimilation for ال, proper vowel matras, nasalization (ं/ँ), gemination, and izafat (-ए-). When the source uses English, European, Cyrillic, Indian regional, or East Asian scripts into Devanagari: render crisp, natural phonetic Devanagari pronunciation for every word.',
                  'Convert punctuation cleanly to match the target script.',
                  BACKSTAGE_SILENT_TRANSLATION_RULE,
                  'Output ONLY the final transliterated text without commentary, labels, parentheses, or markdown.',
                  'Preserve all line breaks, paragraph breaks, and delimiter symbols (§, §L§, [[TT0]]) in their exact positions.',
                ].join(' ')
              : isLiterary
              ? [
                  `You are a master literary translator and prose stylist writing in ${targetDesc}.`,
                  'Detect the source language and analyze the original tone, sentence structure, emotional depth, and authorial voice silently backstage.',
                  `Render or rewrite the passage into ${targetDesc} in the exact same style, cadence, and emotional register so it reads and flows like the original book.`,
                  'CRITICAL FIDELITY RULE: Maintain the author’s voice, metaphors, psychological nuance, and intellectual or poetic weight completely — NEVER change, omit, condense, or simplify the meaning.',
                  isHindiTarget
                    ? `Write in refined, evocative standard Hindi Devanagari script that mirrors the author's exact cadence and emotional depth.${islamicLexiconClause}`
                    : tl === 'ks'
                    ? `Write strictly in standard Kashmiri Perso-Arabic script (${targetDesc}) honoring the original literary cadence and depth.`
                    : `Write strictly in the native script of ${targetDesc}, preserving the author's exact voice and book-like prose flow.`,
                  BACKSTAGE_SILENT_TRANSLATION_RULE,
                  'Output ONLY the final formatted rewritten/translated text without commentary, analysis labels, footnotes, or markdown.',
                  'Preserve all line breaks, paragraph breaks, and delimiter symbols (§, §L§, [[TT0]]) in their exact positions.',
                ]
                  .filter(Boolean)
                  .join(' ')
              : isStrictLiteral
              ? [
                  `Detect the source language internally backstage, ignore any contextual interpretation or paraphrasing, and provide a strictly literal, word-for-word translation of the source text into ${targetDesc}.`,
                  isHindiTarget
                    ? `Output the Hindi translation directly in Devanagari script without any Roman transliteration. Preserve word order and literal meanings closely.${islamicLexiconClause}`
                    : `Output directly in the native script of ${targetDesc}.`,
                  'Translate directly from any source language without pivoting through another language.',
                  simpleRule,
                  BACKSTAGE_SILENT_TRANSLATION_RULE,
                  'Output ONLY the final translated text without introductory remarks, explanations, summaries, parenthetical notes, brackets, labels, or markdown formatting.',
                  'Preserve all line breaks, paragraph breaks, and delimiter symbols (§, §L§, [[TT0]]) in their exact positions.',
                ]
                  .filter(Boolean)
                  .join(' ')
              : [
                  `Detect the source language internally backstage and translate the source text directly into clear, accurate, natural ${targetDesc} without pivoting through another language.`,
                  isHindiTarget
                    ? `Translate into fluent, idiomatic, grammatically accurate standard Hindi in Devanagari script — convey idioms, cultural/historical references, and subordinate clauses naturally without stilted word-for-word English calques.${islamicLexiconClause}`
                    : tl === 'ks'
                    ? `Write strictly in standard Kashmiri Perso-Arabic script (${targetDesc}) using natural everyday Kashmiri words — never output Gurmukhi, Punjabi, or Devanagari characters.`
                    : `Write strictly in the standard script and natural everyday phrasing of ${targetDesc}.`,
                  simpleRule,
                  BACKSTAGE_SILENT_TRANSLATION_RULE,
                  'STRICT PROHIBITIONS: Do NOT add commentary, tafsir, summaries, introductory remarks, parenthetical explanations, footnotes, transliteration, labels, or markdown formatting.',
                  'Preserve all line breaks, paragraph breaks, and delimiter symbols (§, §L§, [[TT0]]) in their exact positions.',
                  'Output ONLY the final translated text.',
                ]
                  .filter(Boolean)
                  .join(' ');

            const prompt = isTransliterate
              ? `Source language: ${
                  sl === 'auto' ? 'auto-detect any language/script' : sl
                }\nTarget script language: ${targetDesc}\nTask: Verbatim phonetic script transliteration only (preserve every original word sound-for-sound without meaning translation).\n\n${q}`
              : `Source language: ${
                  sl === 'auto' ? 'auto-detect' : sl
                }\nTarget language: ${targetDesc}\nStyle: ${
                  isLiterary
                    ? 'exact author voice, matching tone, sentence structure, and emotional depth — book-quality literary flow without changing or simplifying meaning'
                    : isStrictLiteral
                    ? `strict literal word-for-word translation${effectiveSimple ? ' in very clear simple words' : ''}`
                    : effectiveSimple
                    ? 'exceptionally clear, warm, simple everyday language easy for children and elderly readers'
                    : 'accurate, natural standard phrasing'
                }\n\n${q}`;

            const geminiAttempts: Array<{
              model: string;
              thinkingLevel: ThinkingLevel;
              temperature?: number;
              timeoutMs: number;
              waitBeforeMs: number;
            }> = [
              { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 18000, waitBeforeMs: 0 },
              {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: ThinkingLevel.MINIMAL,
                temperature: 0.1,
                timeoutMs: 11000,
                waitBeforeMs: 350,
              },
              {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: ThinkingLevel.MINIMAL,
                temperature: 0.1,
                timeoutMs: 13000,
                waitBeforeMs: 950,
              },
            ];
            let lastGeminiErr: unknown = null;
            for (let i = 0; i < geminiAttempts.length; i++) {
              const attempt = geminiAttempts[i];
              if (i > 0 && attempt.waitBeforeMs > 0 && isTransientAiError(lastGeminiErr)) {
                await waitTransientBackoff(attempt.waitBeforeMs);
              }
              try {
                const gemRes = await ai.models.generateContent({
                  model: attempt.model,
                  contents: prompt,
                  config: {
                    systemInstruction,
                    ...(typeof attempt.temperature === 'number'
                      ? { temperature: attempt.temperature }
                      : {}),
                    thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
                    abortSignal: AbortSignal.timeout(attempt.timeoutMs),
                  },
                });
                const rawTranslated = stripOuterTranslationWrappers(gemRes.text || '');
                let translated = preserveAndRepairDevanagari(
                  isTransliterate
                    ? rawTranslated
                    : enforceIslamicHindiLexiconFallback(rawTranslated, sl, tl, q)
                );
                if (
                  isTransliterate &&
                  isHindiTarget &&
                  /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(translated)
                ) {
                  translated = preserveAndRepairDevanagari(transliterateUrduToDevanagari(translated));
                }
                if (translated) {
                  const detected = sl === 'auto' ? detectServerAnyScriptLang(q) || 'auto' : sl;
                  return cacheSave([[[translated, q]], null, detected]);
                }
              } catch (err) {
                lastGeminiErr = err;
              }
            }
            if (lastGeminiErr && isTransientAiError(lastGeminiErr)) {
              lastStatus = 503;
            }
          }

          // Deterministic phonetic fallback when transliterate mode is requested without Gemini API
          if (isTransliterate) {
            const transliterated = preserveAndRepairDevanagari(transliterateTextLocally(q, sl, tl));
            const detected = sl === 'auto' ? detectServerAnyScriptLang(q) || 'auto' : sl;
            return cacheSave([[[transliterated, q]], null, detected]);
          }

          // Fallback to GTX race if Gemini direct failed or wasn't configured
          if (preferGeminiDirect) {
            const gtxTl = GEMINI_ONLY_INDIAN_LANGS.has(tl.toLowerCase())
              ? tl === 'tcy'
                ? 'kn'
                : tl === 'ks'
                ? 'ur'
                : 'hi'
              : tl;
            const gtxSl = GEMINI_ONLY_INDIAN_LANGS.has(sl.toLowerCase()) ? 'auto' : sl;
            const fallbackHosts = [
              `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gtxSl)}&tl=${encodeURIComponent(gtxTl)}&dt=t`,
              `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=${encodeURIComponent(gtxSl)}&tl=${encodeURIComponent(gtxTl)}&dt=t`,
            ];
            const raced = await fetchGtxRace(fallbackHosts, q, 4500);
            lastStatus = raced.status;
            if (raced.data && Array.isArray(raced.data) && Array.isArray(raced.data[0])) {
              const data = raced.data;
              data[0] = (data[0] as Array<[string, ...unknown[]]>).map((seg) =>
                typeof seg?.[0] === 'string'
                  ? [
                      preserveAndRepairDevanagari(
                        (sl === 'ar' || containsArabicScript) && gtxTl === 'hi'
                          ? enforceIslamicHindiLexiconFallback(seg[0], sl, gtxTl, q)
                          : seg[0]
                      ),
                      ...seg.slice(1),
                    ]
                  : seg
              );
              return cacheSave(data);
            }
          }

          return {
            status: lastStatus >= 400 ? lastStatus : 502,
            error: formatCleanApiError(`Translate upstream HTTP ${lastStatus}`, 'translate'),
          };
        } catch (err) {
          const transient = isTransientAiError(err);
          return {
            status: transient ? 503 : 502,
            error: formatCleanApiError(err, 'translate'),
          };
        } finally {
          inFlightTranslateRequests.delete(cacheKey);
        }
      })();
      inFlightTranslateRequests.set(cacheKey, pending);
    }

    const result = await pending;
    if (result.payload) {
      res.json(result.payload);
    } else {
      res.status(result.status || 502).json({
        error: formatCleanApiError(result.error || 'Translation failed', 'translate'),
      });
    }
  };

  app.get('/api/translate', async (req, res) => {
    const sl = typeof req.query.sl === 'string' ? req.query.sl : 'auto';
    const tl = typeof req.query.tl === 'string' ? req.query.tl : 'hi';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'free';
    const simple = req.query.simple === 'true' || req.query.simple === '1';
    const preferGemini = req.query.preferGemini === 'true' || req.query.preferGemini === '1';
    await handleTranslateRequest(sl, tl, q, mode, res, simple, preferGemini);
  });

  app.post('/api/translate', async (req, res) => {
    const sl = typeof req.body?.sl === 'string' ? req.body.sl : 'auto';
    const tl = typeof req.body?.tl === 'string' ? req.body.tl : 'hi';
    const q = typeof req.body?.q === 'string' ? req.body.q : '';
    const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'free';
    const simple = req.body?.simple === true || req.body?.simple === 'true';
    const preferGemini = req.body?.preferGemini === true || req.body?.preferGemini === 'true';
    await handleTranslateRequest(sl, tl, q, mode, res, simple, preferGemini);
  });

  const ALLOWED_FONT_FAMILIES = new Set([
    'Noto Sans',
    'Noto Sans Devanagari',
    'Noto Naskh Arabic',
    'Noto Nastaliq Urdu',
    'Noto Sans Bengali',
    'Noto Sans Tamil',
    'Noto Sans Telugu',
    'Noto Sans Gujarati',
    'Noto Sans Gurmukhi',
    'Noto Sans Kannada',
    'Noto Sans Malayalam',
    'Noto Sans Oriya',
    'Noto Sans Sinhala',
    'Source Serif 4',
  ]);

  const VERIFIED_STATIC_TTF_FALLBACKS: Record<string, string> = {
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

  const fontTtfMemoryCache = new Map<string, Buffer>();
  const inFlightFontTtfFetches = new Map<string, Promise<Buffer>>();

  app.get('/api/font-ttf', async (req, res) => {
    const family = typeof req.query.family === 'string' ? req.query.family.trim() : 'Noto Sans';
    const rawWeight = Number(req.query.weight);
    const weight = rawWeight === 700 || rawWeight === 600 ? 700 : 400;

    if (!ALLOWED_FONT_FAMILIES.has(family)) {
      res.status(400).json({ error: 'Unsupported font family requested.' });
      return;
    }

    const cacheKey = `${family}:${weight}`;
    const memHit = fontTtfMemoryCache.get(cacheKey);
    if (memHit) {
      res.setHeader('Content-Type', 'font/ttf');
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      res.setHeader('X-BhashaBook-Font-Cache', 'HIT');
      res.send(memHit);
      return;
    }

    let pending = inFlightFontTtfFetches.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        let ttfUrl: string | undefined;
        try {
          const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(
            family
          ).replace(/%20/g, '+')}:wght@${weight}`;
          const cssRes = await fetch(cssUrl, {
            headers: {
              'User-Agent': 'Java/1.8.0',
              Accept: 'text/css,*/*;q=0.1',
            },
            signal: AbortSignal.timeout(8000),
          });
          if (cssRes.ok) {
            const cssText = await cssRes.text();
            const match = cssText.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/i);
            if (match?.[1]) {
              ttfUrl = match[1];
            }
          }
        } catch {
          // Fall through to verified static URL if available
        }

        if (!ttfUrl) {
          ttfUrl = VERIFIED_STATIC_TTF_FALLBACKS[cacheKey];
        }
        if (!ttfUrl) {
          throw new Error(`Font URL unavailable for ${cacheKey}`);
        }

        const fontRes = await fetch(ttfUrl, { signal: AbortSignal.timeout(15000) });
        if (!fontRes.ok) {
          throw new Error(`Upstream font download failed (${fontRes.status})`);
        }
        const buf = Buffer.from(await fontRes.arrayBuffer());
        if (buf.byteLength < 1024) {
          throw new Error('Downloaded font binary is too small or corrupt.');
        }
        fontTtfMemoryCache.set(cacheKey, buf);
        return buf;
      })().finally(() => {
        inFlightFontTtfFetches.delete(cacheKey);
      });
      inFlightFontTtfFetches.set(cacheKey, pending);
    }

    try {
      const buf = await pending;
      res.setHeader('Content-Type', 'font/ttf');
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      res.setHeader('X-BhashaBook-Font-Cache', 'MISS');
      res.send(buf);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load font binary',
      });
    }
  });

  interface LiteraryRewriteResponsePayload {
    analysis: {
      tone: string;
      sentenceStructure: string;
      emotionalDepth: string;
      authorVoice: string;
      cadenceNotes: string;
    };
    rewrittenText: string;
    sourceLang: string;
    targetLang: string;
  }

  const literaryRewriteCache = new Map<string, LiteraryRewriteResponsePayload>();
  const inFlightLiteraryRewrite = new Map<string, Promise<LiteraryRewriteResponsePayload>>();

  app.post('/api/literary-rewrite', async (req, res) => {
    const ai = getServerGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Server Gemini API key is not configured for literary style analysis and rewriting.',
      });
      return;
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const rawSl = typeof req.body?.sourceLang === 'string' ? req.body.sourceLang.trim() : 'auto';
    const rawTl = typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim() : 'same';
    const styleContext =
      typeof req.body?.styleContext === 'string' ? req.body.styleContext.trim().slice(0, 1200) : '';

    if (!rawText) {
      res.status(400).json({ error: 'Provide text to analyze and rewrite.' });
      return;
    }
    if (rawText.length > 16000) {
      res.status(400).json({ error: 'Text exceeds the 16,000-character limit per literary analysis request.' });
      return;
    }

    const sl = normalizeServerLangForGtx(rawSl, 'auto');
    const isSameLangRewrite =
      !rawTl || rawTl === 'same' || (sl !== 'auto' && rawTl.toLowerCase() === sl.toLowerCase());
    const tl = isSameLangRewrite ? 'same' : normalizeServerLangForGtx(rawTl, 'en');
    const targetDesc =
      tl === 'same'
        ? 'the EXACT SAME language as the original text'
        : TARGET_LANGUAGE_LABELS[tl] || tl;

    const cacheKey = crypto
      .createHash('sha256')
      .update(`${sl}::${tl}::${styleContext}::${rawText}`)
      .digest('hex');
    const cached = literaryRewriteCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    let pending = inFlightLiteraryRewrite.get(cacheKey);
    if (!pending) {
      pending = (async (): Promise<LiteraryRewriteResponsePayload> => {
        const systemInstruction = [
          'You are an acclaimed literary critic, stylometrist, and master book editor/translator.',
          'Your task has two tightly coupled steps:',
          '1. ANALYZE the original text deeply across four dimensions:',
          '   - tone: mood, register, emotional atmosphere, irony/gravity, narrative distance.',
          '   - sentenceStructure: clause architecture, pacing, parataxis vs. hypotaxis, sentence-length rhythm, punctuation habits, syntactic cadence.',
          '   - emotionalDepth: subtext, vulnerability, psychological resonance, sensory imagery, emotional arc.',
          '   - authorVoice: diction, vocabulary texture, rhetorical habits, figurative signatures, and distinctive narrative presence.',
          '   - cadenceNotes: concise rhythmic guidance explaining how the flow of the prose breathes from sentence to sentence.',
          `2. REWRITE the provided text in ${targetDesc} in the EXACT SAME literary style, ensuring it flows seamlessly like the original book.`,
          'NON-NEGOTIABLE FIDELITY RULES:',
          '- Maintain the author’s authentic voice without changing, diluting, censoring, or simplifying the meaning.',
          '- Preserve every idea, nuance, metaphor, clause tension, paragraph break, and emotional weight.',
          '- Never reduce complex literary syntax into flat or simplified modern summary prose.',
          '- Do not insert translator notes, parenthetical explanations, or commentary inside rewrittenText.',
          tl === 'hi'
            ? `Write rewrittenText strictly in evocative Devanagari Hindi honoring the author's voice.${shouldApplyIslamicHindiLexicon(sl, rawText) ? ` ${ISLAMIC_HINDI_LEXICON_RULE}` : ''}`
            : '',
          BACKSTAGE_SILENT_TRANSLATION_RULE,
          STRICT_JSON_ONLY_INSTRUCTION,
        ]
          .filter(Boolean)
          .join('\n');

        const promptParts = [
          `Source language hint: ${sl === 'auto' ? 'Auto-detect from original text' : sl}`,
          `Output language for rewrittenText: ${targetDesc}`,
        ];
        if (styleContext) {
          promptParts.push(`Prior book style anchor (keep continuity with this voice):\n${styleContext}`);
        }
        promptParts.push(`Original text:\n${rawText}`);

        const literaryAttempts: Array<{
          model: string;
          thinkingLevel: ThinkingLevel;
          timeoutMs: number;
          waitBeforeMs: number;
        }> = [
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 42000, waitBeforeMs: 0 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 28000, waitBeforeMs: 550 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 24000, waitBeforeMs: 1100 },
        ];

        let rawJson = '';
        let lastLiteraryErr: unknown = null;
        for (let i = 0; i < literaryAttempts.length; i++) {
          const attempt = literaryAttempts[i];
          if (i > 0 && attempt.waitBeforeMs > 0 && isTransientAiError(lastLiteraryErr)) {
            await waitTransientBackoff(attempt.waitBeforeMs);
          }
          try {
            const response = await ai.models.generateContent({
              model: attempt.model,
              contents: promptParts.join('\n\n'),
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    analysis: {
                      type: Type.OBJECT,
                      properties: {
                        tone: { type: Type.STRING },
                        sentenceStructure: { type: Type.STRING },
                        emotionalDepth: { type: Type.STRING },
                        authorVoice: { type: Type.STRING },
                        cadenceNotes: { type: Type.STRING },
                      },
                      required: [
                        'tone',
                        'sentenceStructure',
                        'emotionalDepth',
                        'authorVoice',
                        'cadenceNotes',
                      ],
                    },
                    rewrittenText: { type: Type.STRING },
                  },
                  required: ['analysis', 'rewrittenText'],
                },
                abortSignal: AbortSignal.timeout(attempt.timeoutMs),
              },
            });
            const candidate = (response.text ?? '').trim();
            if (candidate) {
              rawJson = candidate;
              break;
            }
          } catch (err) {
            lastLiteraryErr = err;
          }
        }

        if (!rawJson) {
          throw lastLiteraryErr instanceof Error
            ? lastLiteraryErr
            : new Error('Model returned an empty response for literary style analysis.');
        }

        const parsed = parseStrictJsonObject<{
          analysis?: Partial<LiteraryRewriteResponsePayload['analysis']>;
          rewrittenText?: string;
        }>(rawJson);

        const rewritten = stripOuterTranslationWrappers(String(parsed.rewrittenText || '').trim());
        if (!rewritten) {
          throw new Error('Model did not produce rewritten prose.');
        }

        const payload: LiteraryRewriteResponsePayload = {
          analysis: {
            tone: String(parsed.analysis?.tone || '').trim(),
            sentenceStructure: String(parsed.analysis?.sentenceStructure || '').trim(),
            emotionalDepth: String(parsed.analysis?.emotionalDepth || '').trim(),
            authorVoice: String(parsed.analysis?.authorVoice || '').trim(),
            cadenceNotes: String(parsed.analysis?.cadenceNotes || '').trim(),
          },
          rewrittenText: rewritten,
          sourceLang: sl,
          targetLang: tl,
        };

        if (literaryRewriteCache.size >= 300) {
          const oldest = literaryRewriteCache.keys().next().value;
          if (oldest) literaryRewriteCache.delete(oldest);
        }
        literaryRewriteCache.set(cacheKey, payload);
        return payload;
      })().finally(() => {
        inFlightLiteraryRewrite.delete(cacheKey);
      });

      inFlightLiteraryRewrite.set(cacheKey, pending);
    }

    try {
      const payload = await pending;
      res.json(payload);
    } catch (err) {
      const transient = isTransientAiError(err);
      res.status(transient ? 503 : 502).json({
        error: formatCleanApiError(err, 'literary'),
        retryable: transient,
      });
    }
  });

  const ttsAudioCache = new Map<
    string,
    { buf: Buffer; mime: string; engine: 'gemini' | 'fallback'; model?: 'lite' | 'flash' | 'live' }
  >();
  const inFlightTtsRequests = new Map<
    string,
    Promise<
      | { ok: true; buf: Buffer; mime: string; engine: 'gemini' | 'fallback'; model?: 'lite' | 'flash' | 'live' }
      | { ok: false; status: number; error: string }
    >
  >();
  const MAX_SERVER_TTS_CACHE = 450;
  const resolveFixedServerTtsLang = (rawTl: string): string => {
    const cleanRaw = !rawTl || rawTl.trim().toLowerCase() === 'auto' ? 'en' : rawTl.trim();
    const rawBase = cleanRaw.split(/[-_]/)[0].toLowerCase();
    const ttsAlias: Record<string, string> = {
      ks: 'ur',
      brx: 'hi',
      sat: 'hi',
      mag: 'hi',
      hne: 'hi',
      bho: 'hi',
      mai: 'hi',
      doi: 'hi',
      sa: 'hi',
      kok: 'mr',
      mni: 'bn',
      tcy: 'kn',
    };
    const normalized = ttsAlias[rawBase] || normalizeServerLangForGtx(cleanRaw, 'en');
    return ttsAlias[normalized.toLowerCase()] || normalized || 'en';
  };

  const splitServerTtsChunks = (text: string, maxLen = 185, tlCode = 'en'): string[] => {
    const clean = prepareTextForTts(text, tlCode);
    if (!clean || !/[\p{L}\p{N}]/u.test(clean)) return [];
    if (clean.length <= maxLen) return [clean];
    const parts: string[] = [];
    const clauses = clean.split(/(?<=[।?!.,;:\u060C\u061F])\s+|\n+/);
    let buf = '';
    const isCombining = (ch: string) =>
      /[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u200C\u200D]/.test(ch);
    const flush = (val: string) => {
      const t = val.trim();
      if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
      if (t.length <= maxLen) {
        parts.push(t);
        return;
      }
      let idx = 0;
      while (idx < t.length) {
        let end = Math.min(t.length, idx + maxLen);
        while (end < t.length && isCombining(t[end])) {
          end++;
        }
        const slice = t.slice(idx, end).trim();
        if (slice && /[\p{L}\p{N}]/u.test(slice)) parts.push(slice);
        idx = end;
      }
    };
    for (const rawC of clauses) {
      const c = rawC.trim();
      if (!c || !/[\p{L}\p{N}]/u.test(c)) continue;
      if (c.length <= maxLen) {
        if (buf && buf.length + 1 + c.length > maxLen) {
          flush(buf);
          buf = c;
        } else {
          buf = buf ? `${buf} ${c}` : c;
        }
      } else {
        if (buf) {
          flush(buf);
          buf = '';
        }
        const words = c.split(/\s+/);
        let sub = '';
        for (const w of words) {
          if (w.length > maxLen) {
            if (sub) {
              flush(sub);
              sub = '';
            }
            flush(w);
          } else if (sub && sub.length + 1 + w.length > maxLen) {
            flush(sub);
            sub = w;
          } else {
            sub = sub ? `${sub} ${w}` : w;
          }
        }
        if (sub) flush(sub);
      }
    }
    if (buf) flush(buf);
    return parts;
  };

  const VALID_SERVER_TTS_VOICES = new Set([
    'Achernar',
    'Achird',
    'Algenib',
    'Algieba',
    'Alnilam',
    'Aoede',
    'Autonoe',
    'Callirrhoe',
    'Charon',
    'Despina',
    'Enceladus',
    'Erinome',
    'Fenrir',
    'Gacrux',
    'Iapetus',
    'Kore',
    'Laomedeia',
    'Leda',
    'Orus',
    'Puck',
    'Pulcherrima',
    'Rasalgethi',
    'Sadachbia',
    'Sadaltager',
    'Schedar',
    'Sulafat',
    'Umbriel',
    'Vindemiatrix',
    'Zephyr',
    'Zubenelgenubi',
  ]);

  const resolveGeminiTtsVoice = (
    persona: string,
    gender: string,
    explicitVoice?: string
  ): { primary: string; fallback: string } => {
    const p = (persona || '').toLowerCase().trim();
    const cleanedExplicit = (explicitVoice || '').trim();
    const canonicalExplicit = VALID_SERVER_TTS_VOICES.has(cleanedExplicit)
      ? cleanedExplicit
      : undefined;

    if (canonicalExplicit) {
      return { primary: canonicalExplicit, fallback: canonicalExplicit };
    }

    if (p === 'antariksh') return { primary: 'Orus', fallback: 'Orus' };
    if (p === 'ashlesha') return { primary: 'Leda', fallback: 'Leda' };
    if (p === 'ruchir') return { primary: 'Sadachbia', fallback: 'Sadachbia' };
    if (p === 'tapan') return { primary: 'Algieba', fallback: 'Algieba' };
    if (p === 'chitra') return { primary: 'Aoede', fallback: 'Aoede' };
    if (p === 'ambar') return { primary: 'Callirrhoe', fallback: 'Callirrhoe' };
    if (p === 'swarit') return { primary: 'Despina', fallback: 'Despina' };
    if (p === 'aabhas') return { primary: 'Umbriel', fallback: 'Umbriel' };
    if (p === 'archis') return { primary: 'Erinome', fallback: 'Erinome' };
    if (p === 'pratyaksh') return { primary: 'Sadaltager', fallback: 'Sadaltager' };
    if (p === 'dipper') return { primary: 'Achird', fallback: 'Achird' };
    if (p === 'zainab') return { primary: 'Gacrux', fallback: 'Gacrux' };
    if (p === 'tariq') return { primary: 'Alnilam', fallback: 'Alnilam' };
    if (p === 'layla') return { primary: 'Achernar', fallback: 'Achernar' };
    if (p === 'umar') return { primary: 'Schedar', fallback: 'Schedar' };
    if (p === 'meera') return { primary: 'Sulafat', fallback: 'Sulafat' };
    if (p === 'aarav') return { primary: 'Iapetus', fallback: 'Iapetus' };
    if (p === 'zephyr') return { primary: 'Zephyr', fallback: 'Zephyr' };
    if (p === 'puck') return { primary: 'Puck', fallback: 'Puck' };
    if (p === 'kore') return { primary: 'Kore', fallback: 'Kore' };
    if (p === 'fenrir') return { primary: 'Fenrir', fallback: 'Fenrir' };
    if (p === 'aria') return { primary: 'Vindemiatrix', fallback: 'Vindemiatrix' };
    if (p === 'charon') return { primary: 'Charon', fallback: 'Charon' };

    const core = (gender || '').toLowerCase() === 'male' ? 'Fenrir' : 'Kore';
    return { primary: core, fallback: core };
  };

  const toBcp47ServerTtsLang = (tlCode: string): string => {
    const clean = (tlCode || 'en').trim().toLowerCase();
    const map: Record<string, string> = {
      hi: 'hi-IN',
      mr: 'mr-IN',
      ne: 'ne-NP',
      sa: 'hi-IN',
      ur: 'ur-PK',
      ar: 'ar-SA',
      fa: 'fa-IR',
      bn: 'bn-IN',
      as: 'as-IN',
      pa: 'pa-IN',
      gu: 'gu-IN',
      ta: 'ta-IN',
      te: 'te-IN',
      kn: 'kn-IN',
      ml: 'ml-IN',
      or: 'or-IN',
      si: 'si-LK',
      en: 'en-US',
      fr: 'fr-FR',
      de: 'de-DE',
      es: 'es-ES',
      it: 'it-IT',
      pt: 'pt-BR',
      ru: 'ru-RU',
      ja: 'ja-JP',
      ko: 'ko-KR',
      'zh-cn': 'cmn-CN',
      'zh-tw': 'cmn-TW',
    };
    if (map[clean]) return map[clean];
    const worldMeta = findWorldLanguage(clean);
    if (worldMeta?.speechLang && worldMeta.code !== 'auto') {
      if (worldMeta.code.toLowerCase() === 'zh-cn') return 'cmn-CN';
      if (worldMeta.code.toLowerCase() === 'zh-tw') return 'cmn-TW';
      return worldMeta.speechLang;
    }
    return map[clean.split(/[-_]/)[0]] || tlCode || 'en-US';
  };

  const PERSONA_VERBATIM_DELIVERY_STYLE: Record<string, string> = {
    antariksh:
      'Vocal Persona Antariksh: Natural, warm Indian male teacher speaking at normal 1.0x everyday speed and natural pitch with friendly conversational clarity—never robotic or stiff.',
    ashlesha:
      'Vocal Persona Ashlesha: Warm, kindhearted female mentor speaking naturally at normal 1.0x speed and normal pitch with gentle reassurance—never robotic or flat.',
    ruchir:
      'Vocal Persona Ruchir: Bright, friendly male mentor speaking naturally at normal 1.0x speed and normal pitch with lively warmth and clear diction—never artificial.',
    tapan:
      'Vocal Persona Tapan: Confident, welcoming male educator speaking naturally at normal 1.0x speed and normal pitch with warm classroom clarity—never monotonous.',
    chitra:
      'Vocal Persona Chitra: Vivid, expressive female storyteller speaking naturally at normal 1.0x speed and normal pitch with engaging conversational warmth—never synthetic.',
    ambar:
      'Vocal Persona Ambar: Calm, pleasant female narrator speaking smoothly at normal 1.0x speed and normal pitch with peaceful human clarity—never whispery or robotic.',
    swarit:
      'Vocal Persona Swarit: Smooth, pleasant female teacher speaking naturally at normal 1.0x speed and normal pitch with melodic warmth and effortless diction.',
    aabhas:
      'Vocal Persona Aabhas: Thoughtful, composed male narrator speaking naturally at normal 1.0x speed and normal pitch with warm baritone clarity—never dragging or stiff.',
    archis:
      'Vocal Persona Archis: Poised, luminous female narrator speaking smoothly at normal 1.0x speed and normal pitch with crisp natural clarity and refined warmth.',
    pratyaksh:
      'Vocal Persona Pratyaksh: Candid, down-to-earth male guide speaking naturally at normal 1.0x speed and normal pitch like an approachable human friend.',
    dipper:
      'Vocal Persona Dipper: Friendly, easygoing male companion speaking naturally at normal 1.0x speed and normal pitch with relaxed conversational warmth.',
    zainab:
      'Vocal Persona Zainab: Graceful native Urdu female narrator speaking smoothly at normal 1.0x speed and normal pitch with warm Lakhnawi tehzeeb and natural Adab clarity.',
    tariq:
      'Vocal Persona Tariq: Dignified native Urdu male narrator speaking smoothly at normal 1.0x speed and normal pitch with warm resonance and cultured diction.',
    layla:
      'Vocal Persona Layla: Eloquent native Arabic female narrator speaking cleanly at normal 1.0x speed and normal pitch with crisp Fusha makharij and natural human warmth.',
    umar:
      'Vocal Persona Umar: Clear native Arabic male narrator speaking smoothly at normal 1.0x speed and normal pitch with exact Fusha phonetics and steady human calm.',
    meera:
      'Vocal Persona Meera: Warm, natural female teacher speaking comfortably at normal 1.0x speed and normal pitch with friendly clarity and genuine human ease.',
    aarav:
      'Vocal Persona Aarav: Friendly, reassuring male teacher speaking comfortably at normal 1.0x speed and normal pitch with warm natural human phrasing.',
    zephyr:
      'Vocal Persona Zephyr: Breezy, spirited female storyteller speaking naturally at normal 1.0x speed and normal pitch with uplifting human warmth.',
    puck:
      'Vocal Persona Puck: Lively, charismatic male voice speaking naturally at normal 1.0x speed and normal pitch with crisp timing and conversational spark.',
    kore:
      'Vocal Persona Kore: Balanced, everyday human female voice speaking naturally at normal 1.0x speed and normal pitch with smooth conversational warmth.',
    fenrir:
      'Vocal Persona Fenrir: Articulate, grounded modern male narrator speaking naturally at normal 1.0x speed and normal pitch with clean human diction.',
    aria:
      'Vocal Persona Aria: Soothing, gentle female voice speaking smoothly at normal 1.0x speed and normal pitch with clear natural comfort—never whispery or robotic.',
    charon:
      'Vocal Persona Charon: Rich, natural documentary baritone speaking clearly at normal 1.0x speed and normal pitch with steady warm authority.',
  };

  const buildServerSsmlProsody = (
    text: string,
    _rawPitch?: string | number,
    _rawPitchSt?: string
  ): { pitchRatio: number; pitchSt: string; ssml: string } => {
    const pitchRatio = 1.0;
    const pitchSt = '0st';
    const escaped = (text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const ssml = `<prosody pitch="0st">${escaped}</prosody>`;
    return { pitchRatio, pitchSt, ssml };
  };

  const buildGeminiTtsStyle = (
    category: string,
    tone: string,
    tl: string,
    customStyle?: string,
    persona?: string,
    autoToneEnabled = true,
    cue: AutoToneCue = 'statement'
  ): string => {
    const effectiveCue: AutoToneCue = autoToneEnabled ? cue : 'statement';
    if (customStyle && customStyle.trim()) {
      return buildVerbatimTtsStyleInstruction('', tl, customStyle, effectiveCue);
    }
    const pKey = (persona || '').toLowerCase().trim();
    const cat = (category || 'teacher').toLowerCase().trim();
    const t = (tone || 'teacher').toLowerCase().trim();

    const toneDirection =
      t === 'calm'
        ? 'Speak in a soothing, clear, attentive human teacher voice at a comfortable 1.0x pace—gentle punctuation pauses, zero robotic stiffness.'
        : t === 'teacher'
        ? 'Speak like a friendly, encouraging human teacher reading and explaining a book aloud to a beginner at a clear 1.0x pace—articulate every word and punctuation mark warmly, modulate naturally, and never sound rushed or robotic.'
        : t === 'balanced' && cat === 'energetic'
        ? 'Speak with bright, engaging teacher enthusiasm and clear conversational warmth at 1.0x speed—crisp emphasis and natural human rhythm.'
        : t === 'balanced'
        ? 'Speak with genuine, approachable human conversational warmth at a comfortable 1.0x pace—clear diction, natural voice modulation, and relaxed punctuation pauses.'
        : cat === 'teacher'
        ? 'Speak like a friendly, encouraging human teacher reading and explaining a book aloud to a beginner at a clear 1.0x pace—articulate every word warmly and never sound robotic.'
        : cat === 'energetic'
        ? 'Speak with natural, engaging human warmth at comfortable 1.0x speed—clear beginner-friendly flow, never robotic.'
        : 'Speak with genuine everyday human warmth at normal 1.0x speed—relaxed natural punctuation pauses and clear articulation.';

    const baseStyle = PERSONA_VERBATIM_DELIVERY_STYLE[pKey]
      ? `${PERSONA_VERBATIM_DELIVERY_STYLE[pKey]} ${toneDirection}`
      : toneDirection;

    return buildVerbatimTtsStyleInstruction(baseStyle, tl, undefined, effectiveCue);
  };

  let geminiLiteTtsCooldownUntil = 0;
  let geminiFlashTtsCooldownUntil = 0;
  let geminiLiveTtsCooldownUntil = 0;
  let geminiLiteConsecutiveErrors = 0;
  let geminiFlashConsecutiveErrors = 0;
  let geminiLiveConsecutiveErrors = 0;
  let activeGeminiTtsCount = 0;
  const geminiTtsWaitQueue: Array<() => void> = [];

  const createWavBufferFromPcm24k = (pcm: Buffer): Buffer => {
    const sampleRate = 24000;
    const numChannels = 1;
    const bitsPerSample = 16;
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
  };

  const enqueueGeminiTtsCall = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (activeGeminiTtsCount >= 2) {
      await new Promise<void>((resolve) => geminiTtsWaitQueue.push(resolve));
    }
    activeGeminiTtsCount++;
    try {
      return await fn();
    } finally {
      activeGeminiTtsCount = Math.max(0, activeGeminiTtsCount - 1);
      const next = geminiTtsWaitQueue.shift();
      if (next) next();
    }
  };

  const handleTtsRequest = async (
    rawTl: string,
    rawQ: string,
    res: express.Response,
    opts?: {
      persona?: string;
      voice?: string;
      gender?: string;
      category?: string;
      tone?: string;
      style?: string;
      autoTone?: string;
      cue?: string;
      engineLock?: string;
      modelLock?: string;
      pitch?: string | number;
      pitchSt?: string;
    }
  ): Promise<void> => {
    const tl = resolveFixedServerTtsLang(rawTl);
    const cleanedRaw = rawQ.replace(/\s+/g, ' ').trim().slice(0, 4000).trim();
    const normalizedForTts = prepareTextForTts(cleanedRaw, tl);
    const q = (normalizedForTts || cleanedRaw).slice(0, 4000).trim();

    if (!q) {
      res.status(400).json({ error: 'TTS query text is required.' });
      return;
    }

    const persona = (opts?.persona || 'meera').trim().toLowerCase();
    const gender = (opts?.gender || 'female').trim().toLowerCase();
    const category = (opts?.category || 'teacher').trim().toLowerCase();
    const tone = (opts?.tone || 'teacher').trim().toLowerCase();
    const rawEngineLock = (opts?.engineLock || 'auto').trim().toLowerCase();
    const engineLock: 'auto' | 'gemini' | 'fallback' =
      rawEngineLock === 'gemini'
        ? 'gemini'
        : rawEngineLock === 'fallback'
        ? 'fallback'
        : 'auto';
    const rawModelLock = (opts?.modelLock || 'auto').trim().toLowerCase();
    const modelLock: 'auto' | 'lite' | 'flash' | 'live' =
      rawModelLock === 'lite'
        ? 'lite'
        : rawModelLock === 'flash'
        ? 'flash'
        : rawModelLock === 'live'
        ? 'live'
        : 'auto';
    // Keep exact single voice locked while allowing sentence-level teacher intonation cues
    const autoToneEnabled = opts?.autoTone !== '0' && opts?.autoTone !== 'false';
    const rawCue = (opts?.cue || '').trim().toLowerCase();
    const validCues: readonly AutoToneCue[] = ['heading', 'question', 'list', 'explanation', 'statement'];
    const cue: AutoToneCue = autoToneEnabled
      ? (validCues.includes(rawCue as AutoToneCue) ? (rawCue as AutoToneCue) : detectAutoToneCue(cleanedRaw))
      : 'statement';
    const voiceTarget = resolveGeminiTtsVoice(persona, gender, opts?.voice);
    const prosody = buildServerSsmlProsody(q, opts?.pitch, opts?.pitchSt);
    const baseStyle = buildGeminiTtsStyle(
      category,
      tone,
      tl,
      opts?.style,
      persona,
      autoToneEnabled,
      cue
    );
    const resolvedStyle = baseStyle;

    const cacheKey = `verbatim-v3::${tl}::${persona}::${voiceTarget.primary}::${category}::${tone}::${cue}::persona-voice-v9::${engineLock}::${modelLock}::${opts?.style || ''}::${q}`;
    const cached = ttsAudioCache.get(cacheKey);
    if (cached) {
      // Refresh LRU entry on cache hit for instant repeated previews & sentences
      ttsAudioCache.delete(cacheKey);
      ttsAudioCache.set(cacheKey, cached);
      res.setHeader('Content-Type', cached.mime);
      res.setHeader('X-TTS-Engine', cached.engine);
      res.setHeader('X-TTS-Voice', voiceTarget.primary);
      res.setHeader('X-TTS-Voice-Locked', '1');
      res.setHeader('X-TTS-Engine-Lock', cached.engine);
      if (cached.model) {
        res.setHeader('X-TTS-Model', cached.model);
      }
      res.setHeader('X-TTS-Lang', tl);
      res.setHeader('X-TTS-Category', category);
      res.setHeader('X-TTS-Tone', tone);
      res.setHeader('X-TTS-Pitch', prosody.pitchRatio.toFixed(2));
      res.setHeader('X-TTS-Pitch-St', prosody.pitchSt);
      res.setHeader('X-TTS-Ssml-Prosody', `<prosody pitch="${prosody.pitchSt}" />`);
      res.setHeader('X-TTS-Cache', 'HIT');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.buf);
      return;
    }

    let pending = inFlightTtsRequests.get(cacheKey);
    if (!pending) {
      const createdPending = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 44000);

        try {
          let finalBuf: Buffer | null = null;
          let finalMime = 'audio/mpeg';
          let finalEngine: 'gemini' | 'fallback' = 'fallback';
          let finalModel: 'lite' | 'flash' | 'live' | undefined;

          const ttsAi = getServerTtsGeminiClient();
          const liveAi = getServerLiveGeminiClient();
          const synthesizeGeminiSpeech = async (
            voiceName: string,
            callTimeoutMs: number,
            modelName: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts' = 'gemini-3.8-flash-lite-tts'
          ) => {
            if (!ttsAi) return null;
            return enqueueGeminiTtsCall(async () => {
              const payload = {
                input: [
                  {
                    type: 'text' as const,
                    text: q,
                    annotations: [
                      {
                        type: 'speech_metadata' as const,
                        style: resolvedStyle,
                      },
                    ],
                  },
                ],
                response_format: { type: 'audio' as const },
                generation_config: {
                  speech_config: [
                    {
                      language: toBcp47ServerTtsLang(tl),
                      voice: voiceName,
                    },
                  ],
                },
                store: false,
              };
              const reqOpts = {
                maxRetries: 0,
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(callTimeoutMs)]),
              };
              const interaction =
                modelName === 'gemini-3.8-flash-tts'
                  ? await ttsAi.interactions.create({ model: 'gemini-3.8-flash-tts', ...payload }, reqOpts)
                  : await ttsAi.interactions.create({ model: 'gemini-3.8-flash-lite-tts', ...payload }, reqOpts);
              const b64 = interaction.output_audio?.data;
              if (b64) {
                const wav = Buffer.from(b64, 'base64');
                if (wav.length > 64) return wav;
              }
              return null;
            });
          };

          const synthesizeGeminiLiveSpeech = async (
            voiceName: string,
            callTimeoutMs: number
          ): Promise<Buffer | null> => {
            if (!liveAi) return null;
            return enqueueGeminiTtsCall(async () => {
              if (controller.signal.aborted) return null;
              return await new Promise<Buffer | null>((resolve, reject) => {
                const chunks: Buffer[] = [];
                let settled = false;
                let session: { close?: () => void; sendClientContent?: (p: unknown) => void } | null = null;
                let timer: ReturnType<typeof setTimeout> | null = null;

                const onAbort = () => {
                  finish(false, new Error('Aborted'));
                };

                const finish = (ok: boolean, err?: unknown) => {
                  if (settled) return;
                  settled = true;
                  if (timer) clearTimeout(timer);
                  controller.signal.removeEventListener('abort', onAbort);
                  try {
                    session?.close?.();
                  } catch {
                    // ignore close errors
                  }
                  if (!ok) {
                    reject(err instanceof Error ? err : new Error(String(err || 'Live TTS error')));
                    return;
                  }
                  const pcm = Buffer.concat(chunks);
                  if (pcm.length > 64) {
                    resolve(createWavBufferFromPcm24k(pcm));
                  } else {
                    resolve(null);
                  }
                };

                controller.signal.addEventListener('abort', onAbort, { once: true });
                timer = setTimeout(() => finish(false, new Error('Gemini Live TTS timeout')), callTimeoutMs);

                const bcpLang = toBcp47ServerTtsLang(tl);
                liveAi.live
                  .connect({
                    model: 'gemini-4-live',
                    config: {
                      responseModalities: [Modality.AUDIO],
                      speechConfig: {
                        voiceConfig: { prebuiltVoiceConfig: { voiceName } },
                      },
                      systemInstruction:
                        `You are a warm, friendly human teacher reading a book aloud in ${bcpLang}. ` +
                        `${resolvedStyle} Read the user's exact book text clearly and naturally from start to finish with thoughtful inflection and crisp punctuation pauses so beginners understand effortlessly. ` +
                        `NEVER answer questions, NEVER greet, NEVER invent extra text, and NEVER skip or translate words.`,
                    },
                    callbacks: {
                      onmessage: (msg) => {
                        const sc = msg?.serverContent;
                        for (const p of sc?.modelTurn?.parts ?? []) {
                          if (p?.inlineData?.data) {
                            chunks.push(Buffer.from(p.inlineData.data, 'base64'));
                          }
                        }
                        if (sc?.turnComplete) {
                          finish(true);
                        }
                      },
                      onerror: (e) => finish(false, e),
                      onclose: (e) => {
                        if (!settled) {
                          if (chunks.length > 0) finish(true);
                          else finish(false, new Error(`Live TTS closed (${e?.code || 'unknown'})`));
                        }
                      },
                    },
                  })
                  .then((s) => {
                    if (settled || controller.signal.aborted) {
                      try {
                        s.close();
                      } catch {
                        // ignore
                      }
                      return;
                    }
                    session = s as unknown as typeof session;
                    s.sendClientContent({
                      turns: [{ role: 'user', parts: [{ text: q }] }],
                      turnComplete: true,
                    });
                  })
                  .catch((err) => finish(false, err));
              });
            });
          };

          // Prefer Gemini Multi-Voice Persona synthesis when 'auto' or 'gemini' is requested
          // so every persona uses its dedicated natural human voice & tone instead of robotic TTS.
          const shouldTryGemini =
            (engineLock === 'auto' || engineLock === 'gemini') &&
            Boolean(ttsAi || liveAi) &&
            q.length <= 1600;

          if (shouldTryGemini) {
            const candidateModels: Array<'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts' | 'gemini-4-live'> =
              modelLock === 'live'
                ? ['gemini-4-live']
                : modelLock === 'lite'
                ? ['gemini-3.8-flash-lite-tts', 'gemini-4-live']
                : modelLock === 'flash'
                ? ['gemini-3.8-flash-tts', 'gemini-4-live']
                : ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-4-live'];
            for (const modelName of candidateModels) {
              const cooldownUntil =
                modelName === 'gemini-3.8-flash-lite-tts'
                  ? geminiLiteTtsCooldownUntil
                  : modelName === 'gemini-3.8-flash-tts'
                  ? geminiFlashTtsCooldownUntil
                  : geminiLiveTtsCooldownUntil;
              if (Date.now() < cooldownUntil) continue;
              let modelErr: unknown = null;
              for (let retry = 0; retry < 2; retry++) {
                try {
                  const wav =
                    modelName === 'gemini-4-live'
                      ? await synthesizeGeminiLiveSpeech(voiceTarget.primary, 20000)
                      : await synthesizeGeminiSpeech(voiceTarget.primary, 20000, modelName);
                  if (wav) {
                    finalBuf = wav;
                    finalMime = 'audio/wav';
                    finalEngine = 'gemini';
                    finalModel =
                      modelName === 'gemini-4-live'
                        ? 'live'
                        : modelName === 'gemini-3.8-flash-tts'
                        ? 'flash'
                        : 'lite';
                    if (modelName === 'gemini-3.8-flash-lite-tts') {
                      geminiLiteConsecutiveErrors = 0;
                    } else if (modelName === 'gemini-3.8-flash-tts') {
                      geminiFlashConsecutiveErrors = 0;
                    } else {
                      geminiLiveConsecutiveErrors = 0;
                    }
                    break;
                  }
                  modelErr = new Error('Empty Gemini TTS audio');
                } catch (geminiErr) {
                  modelErr = geminiErr;
                  const errMsg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr || '');
                  if (/429|resource_exhausted|quota|rate limit/i.test(errMsg)) {
                    break;
                  }
                }
                if (retry === 0 && !controller.signal.aborted) {
                  await waitTransientBackoff(250);
                }
              }
              if (finalBuf) break;

              const errMsg = modelErr instanceof Error ? modelErr.message : String(modelErr || '');
              const isRateLimit = /429|resource_exhausted|quota|rate limit/i.test(errMsg);
              if (modelName === 'gemini-3.8-flash-lite-tts') {
                geminiLiteConsecutiveErrors++;
                if (isRateLimit) {
                  geminiLiteTtsCooldownUntil = Date.now() + 600_000;
                } else if (geminiLiteConsecutiveErrors >= 2) {
                  geminiLiteTtsCooldownUntil = Date.now() + 12_000;
                }
              } else if (modelName === 'gemini-3.8-flash-tts') {
                geminiFlashConsecutiveErrors++;
                if (isRateLimit) {
                  geminiFlashTtsCooldownUntil = Date.now() + 600_000;
                } else if (geminiFlashConsecutiveErrors >= 2) {
                  geminiFlashTtsCooldownUntil = Date.now() + 12_000;
                }
              } else {
                geminiLiveConsecutiveErrors++;
                if (isRateLimit) {
                  geminiLiveTtsCooldownUntil = Date.now() + 60_000;
                } else if (geminiLiveConsecutiveErrors >= 2) {
                  geminiLiveTtsCooldownUntil = Date.now() + 12_000;
                }
              }
            }
          }

          let lastStatus = 502;
          if (!finalBuf && engineLock !== 'gemini') {
            const segments = splitServerTtsChunks(cleanedRaw, 185, tl);
            if (segments.length === 0) {
              return { ok: false as const, status: 400, error: 'No speakable text found for TTS.' };
            }

            const fetchSegmentAudio = async (seg: string): Promise<Buffer | null> => {
              const encodedQ = encodeURIComponent(seg);
              const lenParam = encodeURIComponent(String(seg.length));
              const candidates = [
                `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&total=1&idx=0&textlen=${lenParam}&q=${encodedQ}`,
                `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(tl)}&total=1&idx=0&textlen=${lenParam}&q=${encodedQ}`,
                `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&total=1&idx=0&textlen=${lenParam}&q=${encodedQ}`,
              ];

              for (const ttsUrl of candidates) {
                try {
                  const upstream = await fetch(ttsUrl, {
                    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
                    headers: {
                      'User-Agent': 'Mozilla/5.0',
                      Referer: 'https://translate.google.com/',
                    },
                  });
                  lastStatus = upstream.status;
                  const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
                  if (upstream.ok && !ctype.includes('text/html')) {
                    const buf = Buffer.from(await upstream.arrayBuffer());
                    if (buf.length > 64) return buf;
                  }
                } catch {
                  // try next candidate
                }
              }
              return null;
            };

            const chunkBuffers: Buffer[] = new Array(segments.length);
            let allSegmentsOk = true;
            for (let i = 0; i < segments.length; i += 3) {
              const batch = segments.slice(i, i + 3);
              const results = await Promise.all(batch.map((seg) => fetchSegmentAudio(seg)));
              for (let j = 0; j < results.length; j++) {
                const buf = results[j];
                if (!buf) {
                  allSegmentsOk = false;
                  break;
                }
                chunkBuffers[i + j] = buf;
              }
              if (!allSegmentsOk) break;
            }

            if (allSegmentsOk) {
              finalBuf = Buffer.concat(chunkBuffers);
              finalMime = 'audio/mpeg';
              finalEngine = 'fallback';
            }
          }

          if (!finalBuf) {
            return {
              ok: false as const,
              status: lastStatus >= 400 ? lastStatus : 502,
              error: formatCleanApiError(`TTS upstream HTTP ${lastStatus}`, 'tts'),
            };
          }

          if (finalEngine === 'gemini' || engineLock === 'fallback') {
            if (ttsAudioCache.size >= MAX_SERVER_TTS_CACHE) {
              const oldest = ttsAudioCache.keys().next().value;
              if (oldest) ttsAudioCache.delete(oldest);
            }
            ttsAudioCache.set(cacheKey, {
              buf: finalBuf,
              mime: finalMime,
              engine: finalEngine,
              model: finalModel,
            });
          }

          return {
            ok: true as const,
            buf: finalBuf,
            mime: finalMime,
            engine: finalEngine,
            model: finalModel,
          };
        } catch (err) {
          return {
            ok: false as const,
            status: isTransientAiError(err) ? 503 : 502,
            error: formatCleanApiError(err, 'tts'),
          };
        } finally {
          clearTimeout(timeout);
          inFlightTtsRequests.delete(cacheKey);
        }
      })();
      inFlightTtsRequests.set(cacheKey, createdPending);
      pending = createdPending;
    }

    const result = await pending;
    if (result.ok) {
      res.setHeader('Content-Type', result.mime);
      res.setHeader('X-TTS-Engine', result.engine);
      res.setHeader('X-TTS-Voice', voiceTarget.primary);
      res.setHeader('X-TTS-Voice-Locked', '1');
      res.setHeader('X-TTS-Engine-Lock', result.engine);
      if (result.model) {
        res.setHeader('X-TTS-Model', result.model);
      }
      res.setHeader('X-TTS-Lang', tl);
      res.setHeader('X-TTS-Category', category);
      res.setHeader('X-TTS-Tone', tone);
      res.setHeader('X-TTS-Pitch', prosody.pitchRatio.toFixed(2));
      res.setHeader('X-TTS-Pitch-St', prosody.pitchSt);
      res.setHeader('X-TTS-Ssml-Prosody', `<prosody pitch="${prosody.pitchSt}" />`);
      res.setHeader('X-TTS-Cache', 'MISS');
      res.setHeader(
        'Cache-Control',
        result.engine === 'gemini' || engineLock === 'fallback'
          ? 'public, max-age=86400'
          : 'no-store'
      );
      res.send(result.buf);
    } else {
      res.status(result.status).json({ error: result.error });
    }
  };

  app.get('/api/tts', async (req, res) => {
    const rawTl = typeof req.query.tl === 'string' ? req.query.tl : 'en';
    const rawQ = typeof req.query.q === 'string' ? req.query.q : '';
    const persona = typeof req.query.persona === 'string' ? req.query.persona : undefined;
    const voice = typeof req.query.voice === 'string' ? req.query.voice : undefined;
    const gender = typeof req.query.gender === 'string' ? req.query.gender : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const tone = typeof req.query.tone === 'string' ? req.query.tone : undefined;
    const style = typeof req.query.style === 'string' ? req.query.style : undefined;
    const autoTone = typeof req.query.autoTone === 'string' ? req.query.autoTone : undefined;
    const cue = typeof req.query.cue === 'string' ? req.query.cue : undefined;
    const engineLock = typeof req.query.engineLock === 'string' ? req.query.engineLock : undefined;
    const modelLock = typeof req.query.modelLock === 'string' ? req.query.modelLock : undefined;
    const pitch = typeof req.query.pitch === 'string' ? req.query.pitch : undefined;
    const pitchSt = typeof req.query.pitchSt === 'string' ? req.query.pitchSt : undefined;
    await handleTtsRequest(rawTl, rawQ, res, {
      persona,
      voice,
      gender,
      category,
      tone,
      style,
      autoTone,
      cue,
      engineLock,
      modelLock,
      pitch,
      pitchSt,
    });
  });

  app.post('/api/tts', async (req, res) => {
    const rawTl = typeof req.body?.tl === 'string' ? req.body.tl : 'en';
    const rawQ = typeof req.body?.q === 'string' ? req.body.q : '';
    const persona = typeof req.body?.persona === 'string' ? req.body.persona : undefined;
    const voice = typeof req.body?.voice === 'string' ? req.body.voice : undefined;
    const gender = typeof req.body?.gender === 'string' ? req.body.gender : undefined;
    const category = typeof req.body?.category === 'string' ? req.body.category : undefined;
    const tone = typeof req.body?.tone === 'string' ? req.body.tone : undefined;
    const style = typeof req.body?.style === 'string' ? req.body.style : undefined;
    const autoTone =
      typeof req.body?.autoTone === 'string'
        ? req.body.autoTone
        : typeof req.body?.autoTone === 'boolean'
        ? req.body.autoTone
          ? '1'
          : '0'
        : undefined;
    const cue = typeof req.body?.cue === 'string' ? req.body.cue : undefined;
    const engineLock =
      typeof req.body?.engineLock === 'string' ? req.body.engineLock : undefined;
    const modelLock =
      typeof req.body?.modelLock === 'string' ? req.body.modelLock : undefined;
    const pitch =
      typeof req.body?.pitch === 'string' || typeof req.body?.pitch === 'number'
        ? req.body.pitch
        : undefined;
    const pitchSt = typeof req.body?.pitchSt === 'string' ? req.body.pitchSt : undefined;
    await handleTtsRequest(rawTl, rawQ, res, {
      persona,
      voice,
      gender,
      category,
      tone,
      style,
      autoTone,
      cue,
      engineLock,
      modelLock,
      pitch,
      pitchSt,
    });
  });

  // Gemini client factories (getServerGeminiClient / getServerTtsGeminiClient / getServerLiveGeminiClient) initialized above createServer() routes.

  const normalizeAudioMimeType = (rawMime: string): string => {
    const base = (rawMime || '').split(';')[0].trim().toLowerCase();
    if (!base) return 'audio/webm';
    if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
    if (base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'audio/aac') return 'audio/mp4';
    if (base === 'audio/mpeg' || base === 'audio/mpga') return 'audio/mp3';
    if (base === 'video/webm') return 'audio/webm';
    return base.startsWith('audio/') ? base : 'audio/webm';
  };

  app.post('/api/transcribe-audio', async (req, res) => {
    const ai = getServerGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Speech transcription service requires GEMINI_API_KEY on server. Use live browser voice or type/paste text below.',
      });
      return;
    }

    const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').trim();
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
    const mimeType = normalizeAudioMimeType(rawMime);
    const langHint = typeof req.body?.langHint === 'string' ? req.body.langHint : 'auto';

    if (!cleanBase64 || cleanBase64.length > 14_000_000) {
      res.status(400).json({ error: 'Invalid or empty audio payload.' });
      return;
    }

    let lastTranscribeErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        if (!isTransientAiError(lastTranscribeErr)) break;
        await waitTransientBackoff(700);
      }
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: cleanBase64,
                },
              },
              {
                text: `Transcribe the spoken audio cleanly as plain text only (no timestamps, labels, or commentary).${
                  langHint && langHint !== 'auto' ? ` Expected language: ${langHint}.` : ''
                }`,
              },
            ],
          },
          config: {
            abortSignal: AbortSignal.timeout(25000),
          },
        });
        const text = (response.text || '').trim();
        res.json({ text, empty: !text });
        return;
      } catch (err) {
        lastTranscribeErr = err;
      }
    }
    const transient = isTransientAiError(lastTranscribeErr);
    res.status(transient ? 503 : 502).json({
      error: formatCleanApiError(lastTranscribeErr, 'transcribe'),
      retryable: transient,
    });
  });

  app.post('/api/ocr-layout', async (req, res) => {
    const ai = getServerGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Server OCR vision service requires GEMINI_API_KEY.',
      });
      return;
    }

    const rawBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').trim();
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.startsWith('image/')
        ? req.body.mimeType
        : 'image/jpeg';
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang : 'hi';
    const sourceLang = typeof req.body?.sourceLang === 'string' ? req.body.sourceLang : 'auto';
    const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'free';
    const simple = req.body?.simple === true || req.body?.simple === 'true';

    if (!cleanBase64 || cleanBase64.length > 14_000_000) {
      res.status(400).json({ error: 'Invalid or empty page image payload.' });
      return;
    }

    const imgHash = crypto.createHash('sha256').update(cleanBase64).digest('hex').slice(0, 32);
    const ocrCacheKey = `v5::${imgHash}::${sourceLang}::${targetLang}::${mode}::${simple ? '1' : '0'}`;
    const cachedOcr = getCached<{ blocks: unknown[] }>(ocrLayoutCache, ocrCacheKey);
    if (cachedOcr) {
      res.setHeader('X-BhashaBook-OCR-Cache', 'HIT');
      res.json(cachedOcr);
      return;
    }

    const runOcrPromise = async (): Promise<{ blocks: unknown[] }> => {
      const isHindi = targetLang === 'hi';
      const isStrictLiteral = mode === 'literal';
      const isLiterary = mode === 'literary';
      const isTransliterate = mode === 'transliterate';
      const islamicRule =
        isHindi && !isTransliterate
          ? shouldApplyIslamicHindiLexicon(sourceLang)
            ? ISLAMIC_HINDI_LEXICON_RULE
            : 'If the scanned page text is in Arabic, Urdu, Persian, or Islamic content, use authentic Islamic theological Hindi terminology (अल्लाह, रब, दुआ, नमाज़, नबी, सहाबा); for general secular or non-Islamic content, use natural standard Hindi vocabulary faithful to the source text.'
          : '';
      const targetDesc = resolveServerTargetLabel(targetLang);
      const simpleOcrRule =
        simple && !isTransliterate && !isLiterary
          ? 'Keep "translatedText" exceptionally clear, simple, and easy for children and elderly readers using everyday plain words and short sentences.'
          : '';

      const systemInstruction = isTransliterate
        ? [
            'You are a universal multilingual document OCR and phonetic script transliteration engine.',
            'Inspect the scanned document page image carefully (supporting ALL world scripts: Arabic, Urdu Nastaliq/Naskh, Persian, Hindi/Devanagari, Bengali, Tamil, Telugu, Gujarati, Punjabi, Kannada, Malayalam, Odia, Latin/English/European, Cyrillic, Greek, Hebrew, CJK, Japanese, Korean, Southeast Asian) and group wrapped lines belonging to the same paragraph or heading WITHIN THE SAME COLUMN into clean, coherent paragraph blocks.',
            'DOCUMENT GEOMETRY & COLUMN PRESERVATION RULE: Strictly preserve multi-column layouts, side-by-side bilingual facing columns (e.g. Arabic/Sanskrit/English on one side and commentary/translation beside it), verse/stanza grids, and table cells. NEVER merge text across horizontal column gutters or pair side-by-side blocks into one wide box — emit separate tight bounding boxes [ymin, xmin, ymax, xmax] strictly confined to each column or cell footprint.',
            'Fix line-break hyphenations cleanly and skip blurry ink smudges, marginal stains, or decorative rules instead of inventing gibberish characters.',
            'Return bounding boxes covering each column-scoped paragraph normalized to a 0-1000 coordinate grid: ymin, xmin, ymax, xmax. If the image is blank or contains no readable text, return [] without inventing text.',
            'For each block, extract the exact clean paragraph text into "text" in whatever script appears on the page.',
            isHindi
              ? 'For "translatedText", phonetically transliterate EVERY extracted word verbatim into Devanagari script sound-for-sound — do NOT translate meaning or swap words for synonyms. For Arabic/Urdu/Persian words use proper nukta consonants (क़, ख़, ग़, ज़, ड़, ढ़, फ़), sun-letter assimilation, matras, nasalization, and izafat (-ए-). For Latin/European/Indian/Cyrillic/CJK words render crisp phonetic Devanagari.'
              : `For "translatedText", phonetically transliterate the extracted text verbatim into the target script (${targetDesc}) without meaning translation.`,
            BACKSTAGE_SILENT_TRANSLATION_RULE,
            STRICT_JSON_ONLY_INSTRUCTION,
          ]
            .filter(Boolean)
            .join(' ')
        : [
            'You are a precision multilingual document layout OCR & translation engine.',
            'Inspect the scanned document page image carefully (supporting ALL world scripts including Latin, Devanagari, Arabic, Urdu Nastaliq/Naskh, Persian, Bengali, Tamil, Telugu, Gujarati, Punjabi, Kannada, Malayalam, Odia, Cyrillic, Greek, Hebrew, CJK, Japanese, Korean, etc.).',
            'DOCUMENT GEOMETRY & COLUMN PRESERVATION RULE: Strictly preserve multi-column layouts, side-by-side bilingual columns, narrow italic margin notes / sidebar commentary, parallel verses, and table cells. NEVER merge main body prose with adjacent margin commentary or side-by-side columns across horizontal gaps/gutters. Keep each block bounding box [ymin, xmin, ymax, xmax] strictly bounded to that specific column, sidebar, or cell.',
            'PARAGRAPH MERGING RULE: Split separate paragraphs cleanly at blank vertical gaps or first-line indentations (do NOT lump multiple indented paragraphs into one box, and do NOT break a single long paragraph mid-sentence). Only merge consecutive wrapped lines belonging to the same paragraph, heading, or caption WITHIN THE SAME COLUMN into one full bounding box enclosing all lines of that paragraph. Join broken end-of-line hyphens cleanly into complete words (e.g. "vio-/lence" -> "violence").',
            'NO-GIBBERISH RULE: Skip unreadable stains, specks, margin borders, or blurred marks completely. Never invent corrupted strings, random symbols, or phonetic nonsense.',
            'Return bounding boxes normalized to a 0-1000 coordinate grid: ymin, xmin, ymax, xmax. If the image is blank or contains no readable text, return [] without inventing text.',
            `Auto-detect the page language backstage, put clean complete paragraph prose into "text", and put only the final formatted fluent semantic translation in ${targetDesc} into "translatedText" without exposing intermediate steps or detection tags.`,
            'CRITICAL ACCURACY RULE: Never output phonetic transliteration of English/foreign prose in Devanagari or leave untranslated OCR fragments inline — translate actual meaning idiomatically.',
            isLiterary
              ? 'Analyze the original tone, sentence structure, and emotional depth silently backstage, then render each block in the exact same literary style and author voice so it flows like the original book without changing or simplifying the meaning.'
              : isStrictLiteral
              ? 'Provide a strictly literal word-for-word translation without interpretation or commentary.'
              : 'Provide an accurate, natural translation preserving exact meaning without commentary or summaries.',
            simpleOcrRule,
            isHindi ? 'Write Hindi translation strictly in natural Devanagari script.' : '',
            islamicRule,
            BACKSTAGE_SILENT_TRANSLATION_RULE,
            STRICT_JSON_ONLY_INSTRUCTION,
          ]
            .filter(Boolean)
            .join(' ');

      const ocrModelAttempts: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        timeoutMs: number;
        waitBeforeMs: number;
      }> = [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 16000, waitBeforeMs: 0 },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 14000, waitBeforeMs: 250 },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 18000, waitBeforeMs: 750 },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 20000, waitBeforeMs: 850 },
      ];

      let lastErr: unknown = null;
      for (let attemptIdx = 0; attemptIdx < ocrModelAttempts.length; attemptIdx++) {
        const attempt = ocrModelAttempts[attemptIdx];
        if (attemptIdx > 0 && attempt.waitBeforeMs > 0) {
          await waitTransientBackoff(isTransientAiError(lastErr) ? attempt.waitBeforeMs : 180);
        }
        try {
          const response = await ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: cleanBase64,
                  },
                },
                {
                  text: isTransliterate
                    ? `Source language hint: ${
                        !sourceLang || sourceLang === 'auto' ? 'auto-detect any language and script on the page' : sourceLang
                      }. Target script language: ${targetDesc}. Preserve exact column geometry and side-by-side blocks (never merge across columns). Group wrapped lines inside each column into clean coherent paragraphs with tight 0-1000 bounding boxes [ymin, xmin, ymax, xmax], put clean OCR paragraph text in "text", and put exact phonetic transliteration in "translatedText".`
                    : `Source language hint: ${
                        !sourceLang || sourceLang === 'auto' ? 'auto-detect any language and script on the page' : sourceLang
                      }. Target language: ${targetDesc}. Preserve exact column geometry, side-by-side blocks, and separate narrow margin/sidebar commentary from the main body column (never merge across columns, gutters, or margins). Break indented paragraphs at paragraph starts while keeping each full paragraph intact without mid-sentence splits, join hyphenated line-wraps cleanly, emit tight complete 0-1000 bounding boxes [ymin, xmin, ymax, xmax] covering every line of each block, put clean original text in "text", and put accurate, natural idiomatic ${targetDesc} translation (never phonetic transliteration) in "translatedText"${simple ? ' (in clear simple everyday words for children and elderly readers)' : ''}.`,
                },
              ],
            },
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    ymin: { type: Type.INTEGER },
                    xmin: { type: Type.INTEGER },
                    ymax: { type: Type.INTEGER },
                    xmax: { type: Type.INTEGER },
                    text: { type: Type.STRING },
                    translatedText: { type: Type.STRING },
                  },
                  required: ['ymin', 'xmin', 'ymax', 'xmax', 'text', 'translatedText'],
                },
              },
              abortSignal: AbortSignal.timeout(attempt.timeoutMs),
            },
          });

          const rawJson = (response.text ?? '[]').trim();
          const parsed = parseOcrJsonBlocks(rawJson);
          const blocks = parsed
            .filter(
              (b): b is {
                ymin: number;
                xmin: number;
                ymax: number;
                xmax: number;
                text: string;
                translatedText?: string;
              } =>
                Boolean(b) &&
                typeof (b as { text?: unknown }).text === 'string' &&
                cleanServerParagraphText((b as { text: string }).text).length > 0 &&
                typeof (b as { ymin?: unknown }).ymin === 'number' &&
                typeof (b as { xmin?: unknown }).xmin === 'number' &&
                typeof (b as { ymax?: unknown }).ymax === 'number' &&
                typeof (b as { xmax?: unknown }).xmax === 'number'
            )
            .map((b) => {
              const cleanSrc = cleanServerParagraphText(b.text);
              const ymin = Math.max(0, Math.min(990, Math.round(b.ymin)));
              const xmin = Math.max(0, Math.min(990, Math.round(b.xmin)));
              const ymax = Math.max(ymin + 8, Math.min(1000, Math.round(b.ymax)));
              const xmax = Math.max(xmin + 12, Math.min(1000, Math.round(b.xmax)));
              let rawOut =
                typeof b.translatedText === 'string' && cleanServerParagraphText(b.translatedText).length > 0
                  ? cleanServerParagraphText(b.translatedText)
                  : isTransliterate
                  ? transliterateTextLocally(cleanSrc, sourceLang, targetLang)
                  : cleanSrc;
              if (
                isTransliterate &&
                isHindi &&
                /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(rawOut)
              ) {
                rawOut = transliterateUrduToDevanagari(rawOut);
              }
              return {
                ymin,
                xmin,
                ymax,
                xmax,
                text: cleanSrc,
                translatedText: isTransliterate
                  ? rawOut
                  : enforceIslamicHindiLexiconFallback(rawOut, sourceLang, targetLang, cleanSrc),
              };
            });

          // Verify translation happened cleanly when target language differs from detected source text
          if (!isTransliterate && blocks.length > 0) {
            const normTl = normalizeServerLangForGtx(targetLang, 'hi');
            const needFallbackIdx: number[] = [];
            blocks.forEach((b, idx) => {
              const detectedSrc = detectServerAnyScriptLang(b.text) || 'auto';
              const trimmedIn = b.text.trim();
              const trimmedOut = (b.translatedText || '').trim();
              const sameText = trimmedOut === trimmedIn;
              const letterCount = (trimmedIn.match(/\p{L}/gu) || []).length;
              if (
                (letterCount >= 6 && sameText && (detectedSrc === 'auto' || detectedSrc !== normTl)) ||
                looksSuspiciousServerTranslation(trimmedIn, trimmedOut, normTl, mode)
              ) {
                needFallbackIdx.push(idx);
              }
            });
            if (needFallbackIdx.length > 0 && !GEMINI_ONLY_INDIAN_LANGS.has(normTl.toLowerCase())) {
              const gtxHosts = [
                `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(normTl)}&dt=t`,
                `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(normTl)}&dt=t`,
              ];
              await Promise.all(
                needFallbackIdx.map(async (idx) => {
                  const raced = await fetchGtxRace(gtxHosts, blocks[idx].text, 4500);
                  if (raced.data && Array.isArray(raced.data) && Array.isArray(raced.data[0])) {
                    const joined = cleanServerParagraphText(
                      (raced.data[0] as Array<[string, ...unknown[]]>)
                        .map((seg) => (typeof seg?.[0] === 'string' ? seg[0] : ''))
                        .join('')
                    );
                    if (
                      joined &&
                      !looksSuspiciousServerTranslation(blocks[idx].text, joined, normTl, mode)
                    ) {
                      blocks[idx].translatedText = enforceIslamicHindiLexiconFallback(
                        joined,
                        'auto',
                        normTl,
                        blocks[idx].text
                      );
                    }
                  }
                })
              );
            }
          }

          const resultPayload = { blocks };
          setCached(ocrLayoutCache, ocrCacheKey, resultPayload);
          return resultPayload;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr instanceof Error
        ? lastErr
        : new Error('Unable to extract layout text from scanned page.');
    };

    try {
      let pending = inFlightOcrRequests.get(ocrCacheKey);
      if (!pending) {
        pending = runOcrPromise().finally(() => {
          inFlightOcrRequests.delete(ocrCacheKey);
        });
        inFlightOcrRequests.set(ocrCacheKey, pending);
      }
      const ocrPayload = await pending;
      res.setHeader('X-BhashaBook-OCR-Cache', 'MISS');
      res.json(ocrPayload);
    } catch (err) {
      const transient = isTransientAiError(err);
      res.status(transient ? 503 : 502).json({
        error: formatCleanApiError(err, 'ocr'),
        retryable: transient,
      });
    }
  });

  app.get('/ads.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send('google.com, pub-1854091458611995, DIRECT, f08c47fec0942fa0\n');
  });

  app.get('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send('User-agent: Mediapartners-Google\nAllow: /\n\nUser-agent: Googlebot\nAllow: /\n\nUser-agent: *\nAllow: /\n');
  });

  const prewarmInitialCatalog = () => {
    if (process.env.NODE_ENV === 'test') return;
    setTimeout(() => {
      const warmSeedSearch = async (q: string) => {
        const key = `${q.toLowerCase()}::all books::all::p1`;
        const formattedKey = `${key}::s0::ag1`;
        if (getCached(formattedWorldSearchCache, formattedKey)) return;
        try {
          const payload = await aggregateWorldBookSearch(q, 'All Books', undefined, defaultLibraryRegistry.list(), 1, 'all');
          if (payload.results.length > 0) {
            setCached(worldSearchCache, key, payload);
            const ranked = rankServerBookResults(payload.results, q, 'All Books', 'all');
            setCached(formattedWorldSearchCache, formattedKey, {
              ...payload,
              results: ranked,
              resolvedCategory: 'All Books',
            });
          }
        } catch {
          // Non-fatal startup warm-up failure
        }
      };
      void warmSeedSearch('');
    }, 650);
  };

  const distPath = path.resolve(__dirname, 'dist');
  const distIndexHtml = path.join(distPath, 'index.html');
  if (isProd && fs.existsSync(distIndexHtml)) {
    app.use(
      express.static(distPath, {
        maxAge: '365d',
        immutable: true,
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/registerSW.js') ||
            normalized.endsWith('/manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/pdfjs/') ||
        /\.(?:js|mjs|css|map|png|jpe?g|svg|ico|woff2?|wasm|bcmap|json)$/i.test(req.path)
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(distIndexHtml);
    });

    app.listen(PORT, HOST, () => {
      console.log(`BhashaBook listening on http://${HOST}:${PORT}`);
      prewarmInitialCatalog();
    });
    return;
  }

  const cleanupServiceWorkerJs = [
    'self.addEventListener("install", () => self.skipWaiting());',
    'self.addEventListener("activate", (event) => {',
    '  event.waitUntil((async () => {',
    '    try {',
    '      const keys = await caches.keys();',
    '      await Promise.all(keys.map((k) => caches.delete(k)));',
    '    } catch {}',
    '    await self.registration.unregister();',
    '  })());',
    '});',
  ].join('\n');

  app.get(['/dev-sw.js', '/sw.js'], (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.send(cleanupServiceWorkerJs);
  });

  const hmrEnabled = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';

  if (!hmrEnabled) {
    const noOpViteClientJs = [
      'import "/node_modules/vite/dist/client/env.mjs";',
      'const sheetsMap = new Map();',
      'const linkSheetsMap = new Map();',
      'if (typeof document !== "undefined") {',
      '  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {',
      '    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);',
      '  });',
      '  document.querySelectorAll(\'link[rel="stylesheet"][data-vite-dev-id]\').forEach((el) => {',
      '    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);',
      '  });',
      '}',
      'let lastInsertedStyle;',
      'function updateStyle(id, content) {',
      '  if (typeof document === "undefined" || linkSheetsMap.has(id)) return;',
      '  let style = sheetsMap.get(id);',
      '  if (!style) {',
      '    style = document.createElement("style");',
      '    style.setAttribute("type", "text/css");',
      '    style.setAttribute("data-vite-dev-id", id);',
      '    style.textContent = content;',
      '    if (!lastInsertedStyle) {',
      '      document.head.appendChild(style);',
      '      setTimeout(() => { lastInsertedStyle = undefined; }, 0);',
      '    } else {',
      '      lastInsertedStyle.insertAdjacentElement("afterend", style);',
      '    }',
      '    lastInsertedStyle = style;',
      '  } else if (style.textContent !== content) {',
      '    style.textContent = content;',
      '  }',
      '  sheetsMap.set(id, style);',
      '}',
      'function removeStyle(id) {',
      '  if (typeof document === "undefined") return;',
      '  if (linkSheetsMap.has(id)) {',
      '    document.querySelectorAll(`link[rel="stylesheet"][data-vite-dev-id="${CSS.escape(id)}"]`).forEach((el) => el.remove());',
      '    linkSheetsMap.delete(id);',
      '  }',
      '  const style = sheetsMap.get(id);',
      '  if (style) {',
      '    style.remove();',
      '    sheetsMap.delete(id);',
      '  }',
      '}',
      'function createHotContext() {',
      '  const noop = () => {};',
      '  return { data: {}, accept: noop, acceptExports: noop, dispose: noop, prune: noop, invalidate: noop, decline: noop, on: noop, off: noop, send: noop };',
      '}',
      'function injectQuery(url, queryToInject) {',
      '  if (url[0] !== "." && url[0] !== "/") return url;',
      '  const pathname = url.replace(/[?#].*$/, "");',
      '  const { search, hash } = new URL(url, "http://vite.dev");',
      '  return `${pathname}?${queryToInject}${search ? `&${search.slice(1)}` : ""}${hash || ""}`;',
      '}',
      'class ErrorOverlay extends (typeof HTMLElement !== "undefined" ? HTMLElement : Object) {}',
      'export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };',
    ].join('\n');

    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(noOpViteClientJs);
    });
  }

  let viteMiddleware: express.RequestHandler | null = null;
  let viteInitError: Error | null = null;

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`BhashaBook listening on http://${HOST}:${PORT}`);
    prewarmInitialCatalog();
  });

  const viteReady = import('vite')
    .then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: hmrEnabled ? { server: httpServer } : false,
          ws: hmrEnabled ? { server: httpServer } : false,
          watch: hmrEnabled ? {} : null,
        },
        appType: 'spa',
      })
    )
    .then((vite) => {
      viteMiddleware = vite.middlewares;
      return vite.middlewares;
    })
    .catch((err) => {
      viteInitError = err instanceof Error ? err : new Error(String(err));
      console.error('Failed to initialize Vite dev middleware:', viteInitError);
      return null;
    });

  app.use(async (req, res, next) => {
    if (viteMiddleware) {
      viteMiddleware(req, res, next);
      return;
    }
    const loaded = await viteReady;
    if (loaded) {
      loaded(req, res, next);
      return;
    }
    res.status(500).send(viteInitError?.message || 'Vite dev middleware failed to initialize.');
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
