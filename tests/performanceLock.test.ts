import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deduplicateAndRank } from '../src/services/worldBooks.ts';
import { createSearchMultiLayerCache } from '../src/services/multiLayerCache.ts';
import { createNativeBookPdfWithMapping } from '../src/services/nativeBookPdf.ts';
import type { WorldBookResult } from '../src/types.ts';

const readWorkspaceFile = (relPath: string): string =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

test('Performance Lock — Vite config enforces vendor chunk splitting and fast API runtime caching', () => {
  const viteConfig = readWorkspaceFile('vite.config.ts');

  const requiredVendorGroups = [
    'vendor-react',
    'vendor-pdfjs',
    'vendor-pdf-export',
    'vendor-epub',
    'vendor-firebase',
    'vendor-genai',
    'vendor-ui',
  ];
  for (const group of requiredVendorGroups) {
    assert.ok(viteConfig.includes(`name: '${group}'`), `Missing vendor split group ${group} in vite.config.ts`);
  }

  assert.ok(viteConfig.includes('networkTimeoutSeconds: 2'), 'Search NetworkFirst route must cap network timeout at 2s');
  assert.ok(
    viteConfig.includes("cacheName: 'bhashabook-formats-meta-v1'"),
    'Metadata/format resolution routes must use StaleWhileRevalidate caching'
  );
  assert.ok(
    viteConfig.includes('resolve-book-formats'),
    'SW runtimeCaching must cover /api/resolve-book-formats'
  );
});

test('Performance Lock — App shell & reader keep heavy views, modals, and pdfExporter out of the initial boot bundle', () => {
  const appTsx = readWorkspaceFile('src/App.tsx');

  // Heavy views and modals must stay lazy-loaded with Suspense
  const lazyViewsAndModals = [
    'ExportPdfView',
    'QuranView',
    'StorefrontView',
    'AuthModal',
    'CustomizeManagerModal',
    'GlobalCommandPalette',
    'KeyboardShortcutsModal',
    'NeuralVoiceStudioModal',
    'ProSubscriptionModal',
    'SaveFileLanguageModal',
    'ScanCopyQuickModal',
    'VoiceTranslatorModal',
  ];
  for (const symbol of lazyViewsAndModals) {
    const lazyPattern = new RegExp(`const\\s+${symbol}\\s*=\\s*lazy\\(`);
    assert.ok(lazyPattern.test(appTsx), `${symbol} must stay lazily loaded in src/App.tsx`);
  }
  assert.ok(appTsx.includes('<Suspense'), 'src/App.tsx must wrap lazy views/modals in React.Suspense');

  // Boot modules must never statically import pdfExporter (which pulls pdf-lib + fontkit)
  const staticPdfExporterImport = /^import\s+[\s\S]*?from\s+['"]\.\/(?:services\/)?pdfExporter['"]/m;
  assert.equal(staticPdfExporterImport.test(appTsx), false, 'src/App.tsx must not statically import pdfExporter');

  for (const bootService of ['src/services/db.ts', 'src/services/parsers.ts', 'src/services/worldBooks.ts']) {
    const src = readWorkspaceFile(bootService);
    assert.equal(
      staticPdfExporterImport.test(src),
      false,
      `${bootService} must not statically import pdfExporter (use nativeBookPdf or dynamic import)`
    );
  }

  const readerView = readWorkspaceFile('src/components/ReaderView.tsx');
  assert.ok(
    /const\s+TextConverterView\s*=\s*(?:React\.)?lazy\(/.test(readerView),
    'TextConverterView must remain lazily loaded inside ReaderView.tsx'
  );

  const mainTsx = readWorkspaceFile('src/main.tsx');
  assert.ok(
    mainTsx.includes('requestIdleCallback'),
    'src/main.tsx must defer PDF.js worker warmup until browser idle'
  );
});

test('Performance Lock — Reader PDF buffer, format cache, translation concurrency, search prefetch, and TTS lookahead are locked', () => {
  const pdfPageCache = readWorkspaceFile('src/services/pdfPageCache.ts');
  assert.equal(
    pdfPageCache.includes('buffer.slice(0)'),
    false,
    'getSharedPdfDocument must pass zero-copy Uint8Array without duplicating full PDF ArrayBuffer via buffer.slice(0)'
  );
  assert.ok(
    pdfPageCache.includes('new Uint8Array(activeBuffer)'),
    'getSharedPdfDocument must use zero-copy Uint8Array wrapper over activeBuffer'
  );

  const formatResolution = readWorkspaceFile('src/services/formatResolution.ts');
  assert.ok(
    formatResolution.includes("bhashabook_resolved_formats_v1"),
    'formatResolution must persist resolved formats in L2 safeStorage'
  );
  assert.ok(
    formatResolution.includes('MAX_CONCURRENT_PREWARMS'),
    'formatResolution must bound background prewarm concurrency'
  );

  const translator = readWorkspaceFile('src/services/translator.ts');
  assert.ok(
    translator.includes('Math.min(4, getOptimizationPolicy().translationConcurrency)'),
    'translator must allow up to 4 concurrent fast-network translation chunks'
  );

  const worldBooks = readWorkspaceFile('src/services/worldBooks.ts');
  assert.ok(
    worldBooks.includes('searchWorldBooks(rawQuery, category, undefined, 2, lang'),
    'worldBooks must opportunistically prefetch search page 2 on fast connections'
  );

  const audiobookEngine = readWorkspaceFile('src/services/audiobookEngine.ts');
  assert.ok(
    audiobookEngine.includes('secondIdx'),
    'audiobookEngine must prewarm 2 sentences ahead for zero-gap neural TTS'
  );
});

test('Performance Lock — Server preserves pre-ranked search cache, compression, immutable assets, and startup prewarm', () => {
  const serverTs = readWorkspaceFile('server.ts');

  assert.ok(serverTs.includes('formattedWorldSearchCache'), 'server.ts must cache pre-ranked formatted search payloads');
  assert.ok(serverTs.includes('X-BhashaBook-Search-Cache'), 'server.ts must emit search cache HIT/MISS headers');
  assert.ok(serverTs.includes('Cache-Control'), 'server.ts must set Cache-Control headers on search & asset responses');
  assert.ok(serverTs.includes('immutable'), 'server.ts must serve /assets/* with immutable caching in production');
  assert.ok(serverTs.includes('createHttpCompressionMiddleware'), 'server.ts must keep HTTP compression active');
  assert.ok(serverTs.includes('prewarmInitialCatalog'), 'server.ts must prewarm initial catalog cache on startup');
});

test('Performance Lock — Runtime budgets hold for ranking, L1 cache lookup, and zero-dep native PDF generation', async () => {
  // 1. deduplicateAndRank across 200 synthetic results (after JIT warm-up) must stay fast (<50ms)
  const syntheticResults: WorldBookResult[] = Array.from({ length: 200 }, (_, i) => ({
    id: `perf-book-${i}`,
    sources: [i % 2 === 0 ? 'Internet Archive' : 'Open Library'],
    title: `World History Compendium Volume ${(i % 12) + 1} (${1900 + i})`,
    author: `Scholar Author ${i % 25}`,
    language: i % 3 === 0 ? 'hi' : 'en',
    subjects: ['History', 'Reference'],
    formats: {
      pdf: `https://archive.org/download/perf-${i}/book.pdf`,
      epub: i % 2 === 0 ? `https://archive.org/download/perf-${i}/book.epub` : undefined,
    },
    downloadCount: 500 + i * 3,
    pageCount: 240 + (i % 120),
  }));

  deduplicateAndRank(syntheticResults.slice(0, 20), 'World History', 'All Books', 'all');
  const rankStart = performance.now();
  const ranked = deduplicateAndRank(syntheticResults, 'World History Compendium', 'All Books', 'all');
  const rankElapsed = performance.now() - rankStart;
  assert.ok(ranked.length > 0);
  assert.ok(rankElapsed < 50, `Expected deduplicateAndRank(200) < 50ms, took ${rankElapsed.toFixed(2)}ms`);

  // 2. MultiLayerCache L1 lookup across 500 hits must stay sub-10ms
  const cache = createSearchMultiLayerCache<{ total: number }>(60_000, 'perf_lock_cache_test');
  await cache.set('hot-query', { total: 42 });
  const l1Start = performance.now();
  let hits = 0;
  for (let i = 0; i < 500; i++) {
    const val = cache.getSync('hot-query');
    if (val?.total === 42) hits++;
  }
  const l1Elapsed = performance.now() - l1Start;
  assert.equal(hits, 500);
  assert.ok(l1Elapsed < 10, `Expected 500 L1 cache lookups < 10ms, took ${l1Elapsed.toFixed(2)}ms`);

  // 3. Zero-dep native PDF writer produces valid paginated PDF + mapping quickly without pdf-lib
  const pdfStart = performance.now();
  const pkg = createNativeBookPdfWithMapping('Speed Benchmark Manual', 'Bhasha Reader', [
    {
      title: 'Chapter 1: Architecture',
      paragraphs: Array.from({ length: 12 }, (_, idx) => `Paragraph ${idx + 1}: Fast native rendering without heavy PDF bundle overhead.`),
    },
    {
      title: 'Chapter 2: Caching',
      paragraphs: Array.from({ length: 12 }, (_, idx) => `Paragraph ${idx + 1}: Multi-layer L1/L2 memory, IndexedDB, and edge cache persistence.`),
    },
  ]);
  const pdfElapsed = performance.now() - pdfStart;
  assert.ok(pkg.totalPages >= 2);
  assert.ok(pkg.pdfBlob.size > 500);
  assert.equal(pkg.chapterRanges.length, 2);
  assert.ok(pdfElapsed < 80, `Expected native PDF generation < 80ms, took ${pdfElapsed.toFixed(2)}ms`);
});

test('Performance Lock — 6-button World Book actions use zero-copy fastOpen, hover/touch prewarming, and non-blocking saves', () => {
  const parsersTs = readWorkspaceFile('src/services/parsers.ts');
  const directNoOcrSlice = parsersTs.slice(parsersTs.indexOf('export async function parsePdfBookDirectNoOcr'));
  assert.ok(directNoOcrSlice.includes('fastOpen?: boolean'), 'parsers.ts must support fastOpen mode for instant reader entry');
  assert.equal(directNoOcrSlice.includes('rawBuffer.slice(0)'), false, 'parsePdfBookDirectNoOcr must not double-clone full rawBuffer via .slice(0)');
  assert.equal(directNoOcrSlice.includes('intactBuffer.slice(0)'), false, 'parsePdfBookDirectNoOcr must not double-clone intactBuffer via .slice(0)');

  const worldBooksTs = readWorkspaceFile('src/services/worldBooks.ts');
  assert.ok(worldBooksTs.includes('quickPreviewInFlight'), 'worldBooks.ts must deduplicate in-flight Quick View fetches');
  assert.ok(worldBooksTs.includes('export function prewarmCardQuickAction'), 'worldBooks.ts must export prewarmCardQuickAction');
  assert.ok(worldBooksTs.includes('export function cacheParsedWorldBookScanCopy'), 'worldBooks.ts must export cacheParsedWorldBookScanCopy');
  assert.ok(
    worldBooksTs.includes('resolveVerifiedFormatsDetailed(handoffItem, undefined, hasDirectFormatUrl)'),
    'importWorldBook must bypass blocking 6s metadata fetch when a direct format URL already exists'
  );

  const appTsx = readWorkspaceFile('src/App.tsx');
  assert.ok(appTsx.includes('fastOpen: true'), 'handleImportWorldBook must open World Books with fastOpen: true');
  assert.ok(appTsx.includes('void saveBook(parsedBook)'), 'handleImportWorldBook must persist heavy blobs in IndexedDB asynchronously without blocking UI open');

  const worldViewTsx = readWorkspaceFile('src/components/WorldBooksView.tsx');
  assert.ok(worldViewTsx.includes('prewarmCardQuickAction(handoffBook)'), 'WorldBooksView cards must prewarm format & preview state on hover/touch/focus');
  assert.ok(worldViewTsx.includes('Instant Read'), 'WorldBooksView must surface Instant Read label when cached locally');
  assert.ok(worldViewTsx.includes('Instant PDF'), 'WorldBooksView must surface Instant PDF label when cached locally');
  assert.ok(worldViewTsx.includes('width: `${activePctNum}%`'), 'WorldBooksView action buttons must render animated progress fill');
});

test('Performance Lock — Global deploy configs (Cloudflare Worker, Vercel, Netlify, _headers, server) lock edge & immutable caching', () => {
  const cfWorker = readWorkspaceFile('cloudflare/worker.ts');
  assert.ok(cfWorker.includes('caches.default'), 'cloudflare/worker.ts must use Cloudflare Cache API (caches.default)');
  assert.ok(cfWorker.includes('handleEdgeWorldSearch'), 'cloudflare/worker.ts must support standalone edge world-search execution');
  assert.ok(cfWorker.includes('handleEdgeResolveBookFormats'), 'cloudflare/worker.ts must support standalone edge format resolution');

  const vercelJson = readWorkspaceFile('vercel.json');
  assert.ok(vercelJson.includes('/assets/(.*)'), 'vercel.json must configure immutable caching on /assets/*');
  assert.ok(vercelJson.includes('max-age=31536000, immutable'), 'vercel.json must mark hashed assets immutable');

  const netlifyToml = readWorkspaceFile('netlify.toml');
  assert.ok(netlifyToml.includes('/assets/*'), 'netlify.toml must configure immutable caching on /assets/*');
  assert.ok(netlifyToml.includes('max-age=31536000, immutable'), 'netlify.toml must mark hashed assets immutable');

  const headersFile = readWorkspaceFile('public/_headers');
  assert.ok(headersFile.includes('/sw.js'), 'public/_headers must mark /sw.js as no-cache');
  assert.ok(headersFile.includes('/index.html'), 'public/_headers must mark /index.html as no-cache');

  const serverTs = readWorkspaceFile('server.ts');
  assert.ok(serverTs.includes('X-BhashaBook-Preview-Cache'), 'server.ts must emit Cache-Control & preview cache headers on /api/quick-preview');
});

