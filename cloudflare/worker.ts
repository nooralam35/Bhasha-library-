interface WorkerAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface CloudflareWorkerEnv {
  ASSETS?: WorkerAssetsBinding;
  GEMINI_API_KEY?: string;
  GOOGLE_BOOKS_API_KEY?: string;
  APP_NAME?: string;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const EDGE_USER_AGENT = 'BhashaBook/2.0 (+https://bhasha-library.bhashalibrary.workers.dev)';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
  'Access-Control-Expose-Headers':
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, Content-Disposition, X-BhashaBook-Cache, X-TTS-Engine, X-TTS-Model',
};

function withCors(headersInit?: HeadersInit): Headers {
  const h = new Headers(headersInit);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    h.set(k, v);
  }
  return h;
}

function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = withCors({
    'Content-Type': 'application/json; charset=utf-8',
    ...(extraHeaders || {}),
  });
  return new Response(JSON.stringify(payload), { status, headers });
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === 'metadata.google.internal' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    const c = Number(ipv4[3]);
    const d = Number(ipv4[4]);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  // IPv6 literal check
  if (h.includes(':')) {
    if (h === '::' || h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) {
      return true;
    }
    if (h.includes('::ffff:')) {
      const mapped = h.split('::ffff:').pop() || '';
      if (isPrivateOrBlockedHost(mapped)) return true;
    }
  }

  return false;
}

export function assertSafePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid external URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in URL are not permitted.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Target host is restricted.');
  }
  return parsed;
}

async function fetchWithSafeRedirects(
  rawUrl: string,
  init: RequestInit = {},
  timeoutMs = 8000,
  externalSignal?: AbortSignal
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = assertSafePublicUrl(rawUrl).toString();
  const maxRedirects = 5;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        if (timer) clearTimeout(timer);
        throw new DOMException('Aborted', 'AbortError');
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const headers = new Headers(init.headers);
      if (!headers.has('User-Agent')) {
        headers.set('User-Agent', EDGE_USER_AGENT);
      }
      const res = await fetch(currentUrl, {
        ...init,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel?.().catch(() => {});
        if (!location) {
          return { response: res, finalUrl: currentUrl };
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = assertSafePublicUrl(nextUrl).toString();
        continue;
      }

      return { response: res, finalUrl: currentUrl };
    } finally {
      if (timer) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw new Error('Too many redirects from upstream host.');
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 4500): Promise<T> {
  const { response } = await fetchWithSafeRedirects(
    url,
    { headers: { Accept: 'application/json, text/plain, */*' } },
    timeoutMs
  );
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function getDefaultEdgeCache(): Cache | null {
  try {
    const cacheStorage = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches;
    return cacheStorage?.default || null;
  } catch {
    return null;
  }
}

async function readEdgeCache(request: Request): Promise<Response | null> {
  if (request.method !== 'GET') return null;
  const cache = getDefaultEdgeCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(request);
    if (!hit) return null;
    const h = withCors(hit.headers);
    h.set('X-BhashaBook-Cache', 'HIT');
    return new Response(hit.body, { status: hit.status, headers: h });
  } catch {
    return null;
  }
}

function writeEdgeCache(
  request: Request,
  response: Response,
  ctx?: WorkerExecutionContext,
  ttlSeconds = 300
): void {
  if (request.method !== 'GET' || !response.ok) return;
  const cache = getDefaultEdgeCache();
  if (!cache) return;
  try {
    const headers = withCors(response.headers);
    headers.set('Cache-Control', `public, max-age=${ttlSeconds}`);
    const clone = new Response(response.clone().body, {
      status: response.status,
      headers,
    });
    const putPromise = cache.put(request, clone).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(putPromise);
  } catch {
    // Ignore cache put errors in non-Workers environments
  }
}

function cleanText(raw: unknown): string {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function detectPartialVolume(title?: string, volume?: unknown, id?: string, queryText?: string): {
  isPartial: boolean;
  volumeLabel?: string;
} {
  const combined = `${title || ''} ${Array.isArray(volume) ? volume.join(' ') : volume || ''} ${id || ''}`.trim();
  const volMatch = combined.match(/\b(?:vol(?:ume)?\.?\s*[0-9ivxlcdm]+|part\s*[0-9ivxlcdm]+|book\s*[0-9ivxlcdm]+)\b/i);
  const queryHasVol = Boolean(
    queryText && /\b(?:vol(?:ume)?\.?\s*[0-9ivxlcdm]+|part\s*[0-9ivxlcdm]+)\b/i.test(queryText)
  );
  if (volMatch) {
    return { isPartial: !queryHasVol, volumeLabel: cleanText(volMatch[0]) };
  }
  return { isPartial: false };
}

function isWeakPdfUrl(url?: string): boolean {
  if (!url) return true;
  return /books\.google\.|play\.google\.com|\/borrow\b|archive\.org\/details\//i.test(url);
}

interface EdgeIaInspectResult {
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
  hasEncryptedFormats?: boolean;
  isLendingRestricted?: boolean;
}

async function verifyRemotePdfHeader(url: string): Promise<boolean> {
  try {
    const { response } = await fetchWithSafeRedirects(
      url,
      { headers: { Range: 'bytes=0-63' } },
      3200
    );
    if (!response.ok && response.status !== 206) {
      await response.body?.cancel?.().catch(() => {});
      return false;
    }
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) {
      await response.body?.cancel?.().catch(() => {});
      return false;
    }
    if (ct.includes('application/pdf')) {
      await response.body?.cancel?.().catch(() => {});
      return true;
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    const head = new TextDecoder('latin1').decode(buf.slice(0, 16));
    return head.includes('%PDF-');
  } catch {
    return false;
  }
}

async function inspectIaItemEdge(id: string): Promise<EdgeIaInspectResult> {
  const meta = await fetchJsonSafe<{
    metadata?: {
      title?: string | string[];
      volume?: string | string[];
      collection?: string | string[];
      'access-restricted-item'?: string;
      imagecount?: string | number;
      pages?: string | number;
      num_pages?: string | number;
    };
    files?: Array<{ name?: string; format?: string; size?: string | number; private?: string | boolean }>;
  }>(`https://archive.org/metadata/${encodeURIComponent(id)}`, 4200);

  const rawTitle = Array.isArray(meta.metadata?.title)
    ? meta.metadata?.title[0]
    : meta.metadata?.title;
  const volMeta = detectPartialVolume(rawTitle ? String(rawTitle) : undefined, meta.metadata?.volume, id);
  const restricted = String(meta.metadata?.['access-restricted-item'] || '').toLowerCase() === 'true';
  const files = Array.isArray(meta.files) ? meta.files : [];
  const collectionsRaw = meta.metadata?.collection;
  const collections = (
    Array.isArray(collectionsRaw) ? collectionsRaw : collectionsRaw ? [collectionsRaw] : []
  ).map((c) => String(c).toLowerCase());
  const hasEncryptedFormats = files.some((f) => {
    const lower = (f.name || '').toLowerCase();
    const fmt = (f.format || '').toLowerCase();
    return (
      lower.includes('_encrypted.') ||
      lower.endsWith('.lcpdf') ||
      fmt.includes('acs encrypted') ||
      fmt.includes('lcp')
    );
  });
  const isLendingCollection = collections.some(
    (c) => c === 'printdisabled' || c === 'inlibrary' || c === 'borrowable'
  );

  const base = `https://archive.org/download/${encodeURIComponent(id)}`;
  const isPrivate = (f: { private?: string | boolean }) =>
    f.private === true || String(f.private || '').toLowerCase() === 'true';

  const validFiles = files.filter((f) => {
    if (!f.name || isPrivate(f)) return false;
    const lower = f.name.toLowerCase();
    if (lower.includes('_encrypted') || lower.endsWith('.lcpdf')) return false;
    if (f.size !== undefined && Number(f.size) === 0) return false;
    return true;
  });

  const toUrl = (name?: string) =>
    name ? `${base}/${encodeURIComponent(name).replace(/%2F/g, '/')}` : undefined;

  const pdfMatches = validFiles
    .filter((f) => {
      const lower = f.name!.toLowerCase();
      const fmt = (f.format || '').toLowerCase();
      return (
        lower.endsWith('.pdf') ||
        fmt.includes('text pdf') ||
        fmt.includes('image container pdf') ||
        fmt === 'pdf'
      );
    })
    .sort((a, b) => {
      const score = (f: { name?: string; format?: string; size?: string | number }) => {
        const n = (f.name || '').toLowerCase();
        const fmt = (f.format || '').toLowerCase();
        const sz = Number(f.size || 0);
        let s = 0;
        if (!n.includes('_bw') && !fmt.includes('grayscale')) s += 1000;
        if (!/(?:sample|excerpt|preview|cover|toc|index|errata|frontmatter)/i.test(n)) s += 800;
        if (fmt === 'text pdf' || fmt === 'pdf' || fmt.includes('image container pdf')) s += 400;
        if (sz > 0) s += Math.min(350, Math.round(sz / (1024 * 64)));
        return s;
      };
      return score(b) - score(a);
    });

  let pdf = restricted ? undefined : toUrl(pdfMatches[0]?.name);
  if (pdf && (hasEncryptedFormats || isLendingCollection)) {
    const ok = await verifyRemotePdfHeader(pdf);
    if (!ok) pdf = undefined;
  }

  const epub = restricted
    ? undefined
    : toUrl(
        validFiles.find((f) => {
          const n = f.name!.toLowerCase();
          const fmt = (f.format || '').toLowerCase();
          return n.endsWith('.epub') || fmt.includes('epub');
        })?.name
      );
  const txt = restricted
    ? undefined
    : toUrl(
        validFiles.find((f) => {
          const n = f.name!.toLowerCase();
          const fmt = (f.format || '').toLowerCase();
          return (n.endsWith('.txt') && !n.includes('_meta')) || fmt.includes('djvutxt') || fmt === 'text';
        })?.name
      );

  const lendingRestricted = restricted || (!pdf && (hasEncryptedFormats || isLendingCollection));
  const rawImgCount = Number(
    meta.metadata?.imagecount || meta.metadata?.pages || meta.metadata?.num_pages || 0
  );
  let exactPageCount = Number.isFinite(rawImgCount) && rawImgCount > 0 ? Math.round(rawImgCount) : undefined;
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

  if (!lendingRestricted && !exactPageCount) {
    const scandata = validFiles.find((f) => /(?:^|_)scandata\.xml$/i.test(f.name || ''));
    if (scandata?.name) {
      try {
        const { response } = await fetchWithSafeRedirects(
          toUrl(scandata.name)!,
          { headers: { Range: 'bytes=0-16383' } },
          1800
        );
        if (response.ok || response.status === 206) {
          const xml = (await response.text()).slice(0, 16384);
          const m = xml.match(/<leafCount>\s*(\d+)\s*<\/leafCount>/i);
          if (m && Number(m[1]) > 0) exactPageCount = Math.round(Number(m[1]));
        } else {
          await response.body?.cancel?.().catch(() => {});
        }
      } catch {
        // ignore scandata timeout
      }
    }
  }

  const totalScanPages = exactPageCount ?? (hasScanFiles ? 240 : 120);
  const scanPageUrls = !lendingRestricted
    ? Array.from({ length: totalScanPages }, (_, idx) => `${base}/page/n${idx}_w900.jpg`)
    : undefined;

  return {
    title: rawTitle ? String(rawTitle) : undefined,
    epub,
    txt,
    pdf,
    coverUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
    scanPageUrls,
    isPartialVolume: volMeta.isPartial || undefined,
    volumeInfo: volMeta.volumeLabel,
    pageCount: exactPageCount,
    isScanned: hasScanFiles || Boolean(exactPageCount && exactPageCount > 0),
    hasSearchableText: Boolean(!restricted && txt),
    ocrAvailable: Boolean(!restricted && txt),
    ocrTextUrl: txt,
    hasEncryptedFormats: hasEncryptedFormats || undefined,
    isLendingRestricted: lendingRestricted || undefined,
  };
}

interface EdgeBookResult {
  id: string;
  title: string;
  author: string;
  subjects: string[];
  sources: string[];
  formats: {
    pdf?: string;
    epub?: string;
    txt?: string;
  };
  coverUrl?: string;
  iaIdentifier?: string;
  language: string;
  downloadCount: number;
  pageCount?: number;
  publishedYear?: number;
  previewUrl?: string;
  publisher?: string;
  description?: string;
  volumeInfo?: string;
  isPartialVolume?: boolean;
}

async function searchInternetArchiveEdge(q: string, page: number, lang: string): Promise<EdgeBookResult[]> {
  const safeQ = q.replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!safeQ) return [];
  const langClause =
    lang && lang !== 'all'
      ? lang === 'hi'
        ? ' AND language:(hin OR Hindi)'
        : lang === 'ur'
        ? ' AND language:(urd OR Urdu)'
        : lang === 'ar'
        ? ' AND language:(ara OR Arabic)'
        : lang === 'sa'
        ? ' AND language:(san OR Sanskrit)'
        : ''
      : '';
  const lucene = `mediatype:(texts) AND (${safeQ})${langClause} AND NOT access-restricted-item:true AND NOT format:("ACS Encrypted PDF")`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
    lucene
  )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=date&fl[]=imagecount&fl[]=volume&sort[]=downloads+desc&rows=18&page=${Math.max(
    1,
    page
  )}&output=json`;
  const data = await fetchJsonSafe<{
    response?: {
      docs?: Array<{
        identifier?: string;
        title?: string;
        creator?: string | string[];
        subject?: string | string[];
        language?: string | string[];
        downloads?: number;
        date?: string;
        imagecount?: number;
        volume?: string;
      }>;
    };
  }>(url, 4200);

  return (data.response?.docs || [])
    .filter((d) => Boolean(d.identifier && d.title))
    .map((d) => {
      const id = d.identifier!;
      const title = cleanText(d.title);
      const author = cleanText(Array.isArray(d.creator) ? d.creator[0] : d.creator) || 'Internet Archive';
      const subjects = Array.isArray(d.subject)
        ? d.subject.slice(0, 5).map(cleanText).filter(Boolean)
        : d.subject
        ? [cleanText(d.subject)]
        : ['Public Domain'];
      const yearMatch = String(d.date || '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
      const vol = detectPartialVolume(title, d.volume, id, q);
      return {
        id: `ia-${id}`,
        title,
        author,
        subjects: subjects.length ? subjects : ['Public Domain'],
        sources: ['Internet Archive'],
        formats: {
          pdf: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`,
          txt: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}_djvu.txt`,
        },
        coverUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        iaIdentifier: id,
        language: (Array.isArray(d.language) ? d.language[0] : d.language || lang || 'en').slice(0, 8).toLowerCase(),
        downloadCount: Number(d.downloads || 120),
        pageCount: d.imagecount && Number(d.imagecount) > 0 ? Number(d.imagecount) : undefined,
        publishedYear: yearMatch ? Number(yearMatch[1]) : undefined,
        previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
        volumeInfo: vol.volumeLabel,
        isPartialVolume: vol.isPartial || undefined,
      };
    });
}

async function searchOpenLibraryEdge(q: string, page: number, lang: string): Promise<EdgeBookResult[]> {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(
    q
  )}&page=${Math.max(1, page)}&limit=18&fields=key,title,author_name,subject,language,first_publish_year,cover_i,ia,number_of_pages_median,public_scan_b,ebook_access`;
  const data = await fetchJsonSafe<{
    docs?: Array<{
      key?: string;
      title?: string;
      author_name?: string[];
      subject?: string[];
      language?: string[];
      first_publish_year?: number;
      cover_i?: number;
      ia?: string[];
      number_of_pages_median?: number;
      public_scan_b?: boolean;
      ebook_access?: string;
    }>;
  }>(url, 4200);

  return (data.docs || [])
    .filter((d) => Boolean(d.key && d.title && d.ia && d.ia.length > 0 && d.ebook_access !== 'borrowable'))
    .map((d) => {
      const iaId = d.ia![0];
      return {
        id: `ol-${d.key}`,
        title: cleanText(d.title),
        author: cleanText(d.author_name?.[0]) || 'Open Library Author',
        subjects: (d.subject || ['Open Library']).slice(0, 5),
        sources: ['Open Library'],
        formats: {
          pdf: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.pdf`,
          txt: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}_djvu.txt`,
        },
        coverUrl: d.cover_i
          ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`
          : `https://archive.org/services/img/${encodeURIComponent(iaId)}`,
        iaIdentifier: iaId,
        language: (d.language?.[0] || lang || 'en').slice(0, 8).toLowerCase(),
        downloadCount: 450,
        pageCount: d.number_of_pages_median,
        publishedYear: d.first_publish_year,
        previewUrl: `https://openlibrary.org${d.key}`,
      };
    });
}

async function searchGutendexEdge(q: string, page: number, lang: string): Promise<EdgeBookResult[]> {
  const langParam = lang && lang !== 'all' ? `&languages=${encodeURIComponent(lang)}` : '';
  const url = `https://gutendex.com/books/?search=${encodeURIComponent(q)}&page=${Math.max(1, page)}${langParam}`;
  const data = await fetchJsonSafe<{
    results?: Array<{
      id: number;
      title: string;
      authors?: Array<{ name: string }>;
      subjects?: string[];
      languages?: string[];
      download_count?: number;
      formats?: Record<string, string>;
    }>;
  }>(url, 4200);

  return (data.results || [])
    .map((b) => {
      const fmts = b.formats || {};
      const epub = fmts['application/epub+zip'];
      const txt = fmts['text/plain; charset=utf-8'] || fmts['text/plain'];
      const pdf = fmts['application/pdf'];
      if (!epub && !txt && !pdf) return null;
      return {
        id: `gut-${b.id}`,
        title: cleanText(b.title),
        author: cleanText(b.authors?.[0]?.name) || 'Project Gutenberg',
        subjects: (b.subjects || ['Classic Literature']).slice(0, 5),
        sources: ['Project Gutenberg'],
        formats: { pdf, epub, txt },
        coverUrl: fmts['image/jpeg'],
        language: (b.languages?.[0] || lang || 'en').toLowerCase(),
        downloadCount: Number(b.download_count || 100),
        previewUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
      } as EdgeBookResult;
    })
    .filter((b): b is EdgeBookResult => Boolean(b));
}

async function searchArxivEdge(q: string, page: number): Promise<EdgeBookResult[]> {
  const start = Math.max(0, (Math.max(1, page) - 1) * 12);
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    q
  )}&start=${start}&max_results=10`;
  const { response } = await fetchWithSafeRedirects(url, {}, 3800);
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    return [];
  }
  const xml = await response.text();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  return entries
    .map((entry) => {
      const idRaw = entry.match(/<id>([\s\S]*?)<\/id>/i)?.[1]?.trim() || '';
      const arxivId = idRaw.split('/abs/').pop()?.trim() || '';
      const title = cleanText(entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '');
      const author = cleanText(entry.match(/<name>([\s\S]*?)<\/name>/i)?.[1] || 'arXiv Author');
      const summary = cleanText(entry.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] || '');
      if (!arxivId || !title) return null;
      return {
        id: `arxiv-${arxivId}`,
        title,
        author,
        subjects: ['Science & Research', 'arXiv'],
        sources: ['arXiv'],
        formats: {
          pdf: `https://arxiv.org/pdf/${encodeURIComponent(arxivId)}.pdf`,
        },
        language: 'en',
        downloadCount: 300,
        previewUrl: `https://arxiv.org/abs/${encodeURIComponent(arxivId)}`,
        description: summary.slice(0, 400),
      } as EdgeBookResult;
    })
    .filter((b): b is EdgeBookResult => Boolean(b));
}

function rankAndDedupeEdgeBooks(books: EdgeBookResult[], query: string): EdgeBookResult[] {
  const qNorm = cleanText(query).toLowerCase();
  const seen = new Map<string, EdgeBookResult>();
  for (const b of books) {
    const key = `${b.title.toLowerCase().slice(0, 40)}::${b.author.toLowerCase().slice(0, 24)}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, b);
    } else {
      seen.set(key, {
        ...existing,
        formats: {
          pdf: existing.formats.pdf || b.formats.pdf,
          epub: existing.formats.epub || b.formats.epub,
          txt: existing.formats.txt || b.formats.txt,
        },
        iaIdentifier: existing.iaIdentifier || b.iaIdentifier,
        coverUrl: existing.coverUrl || b.coverUrl,
        pageCount: existing.pageCount || b.pageCount,
        sources: Array.from(new Set([...existing.sources, ...b.sources])),
      });
    }
  }
  return Array.from(seen.values()).sort((a, b) => {
    const score = (item: EdgeBookResult) => {
      let s = 0;
      const t = item.title.toLowerCase();
      if (qNorm && t === qNorm) s += 50000;
      else if (qNorm && t.includes(qNorm)) s += 20000;
      if (item.formats.pdf && !isWeakPdfUrl(item.formats.pdf)) s += 8000;
      if (item.iaIdentifier) s += 3000;
      if (item.isPartialVolume) s -= 4000;
      s += Math.min(2000, Math.log10(1 + Math.max(0, item.downloadCount)) * 400);
      return s;
    };
    return score(b) - score(a);
  });
}

async function handleWorldSearchEdge(
  request: Request,
  url: URL,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  const streamMode = url.searchParams.get('stream') === '1';
  if (!streamMode) {
    const cached = await readEdgeCache(request);
    if (cached) return cached;
  }

  const rawQ = cleanText(url.searchParams.get('q') || '');
  const category = cleanText(url.searchParams.get('category') || 'All Books') || 'All Books';
  const lang = cleanText(url.searchParams.get('lang') || 'all').toLowerCase() || 'all';
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
  const query = rawQ || (category !== 'All Books' ? category : 'classic literature');

  const sourceStatus: Record<string, 'ok' | 'error'> = {};
  const sourceCounts: Record<string, number> = {};

  if (streamMode) {
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    const accum: EdgeBookResult[] = [];

    const runStream = (async () => {
      const tasks = [
        searchOpenLibraryEdge(query, page, lang).then((r) => ({ id: 'openlibrary', r })),
        searchInternetArchiveEdge(query, page, lang).then((r) => ({ id: 'archive', r })),
        searchGutendexEdge(query, page, lang).then((r) => ({ id: 'gutendex', r })),
        searchArxivEdge(query, page).then((r) => ({ id: 'arxiv', r })),
      ];
      await Promise.allSettled(
        tasks.map((p) =>
          p
            .then(async ({ id, r }) => {
              sourceStatus[id] = 'ok';
              sourceCounts[id] = r.length;
              accum.push(...r);
              const ranked = rankAndDedupeEdgeBooks(accum, query);
              await writer.write(
                encoder.encode(
                  `${JSON.stringify({
                    type: 'partial',
                    results: ranked,
                    resolvedCategory: category,
                    sourceStatus,
                    sourceCounts,
                  })}\n`
                )
              );
            })
            .catch(() => {})
        )
      );
      const finalRanked = rankAndDedupeEdgeBooks(accum, query);
      await writer.write(
        encoder.encode(
          `${JSON.stringify({
            type: 'done',
            results: finalRanked,
            resolvedCategory: category,
            sourceStatus,
            sourceCounts,
          })}\n`
        )
      );
    })()
      .catch(() => {})
      .finally(() => writer.close().catch(() => {}));

    if (ctx?.waitUntil) ctx.waitUntil(runStream);

    return new Response(readable, {
      status: 200,
      headers: withCors({
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache',
      }),
    });
  }

  const settled = await Promise.allSettled([
    searchOpenLibraryEdge(query, page, lang),
    searchInternetArchiveEdge(query, page, lang),
    searchGutendexEdge(query, page, lang),
    searchArxivEdge(query, page),
  ]);
  const ids = ['openlibrary', 'archive', 'gutendex', 'arxiv'];
  const all: EdgeBookResult[] = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') {
      sourceStatus[ids[i]] = 'ok';
      sourceCounts[ids[i]] = s.value.length;
      all.push(...s.value);
    } else {
      sourceStatus[ids[i]] = 'error';
      sourceCounts[ids[i]] = 0;
    }
  });

  const ranked = rankAndDedupeEdgeBooks(all, query);
  const res = jsonResponse({
    results: ranked,
    resolvedCategory: category,
    sourceStatus,
    sourceCounts,
  });
  writeEdgeCache(request, res, ctx, 180);
  return res;
}

async function handleWorldSuggestEdge(
  request: Request,
  url: URL,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  const cached = await readEdgeCache(request);
  if (cached) return cached;

  const q = cleanText(url.searchParams.get('q') || '');
  const lang = cleanText(url.searchParams.get('lang') || 'all').toLowerCase() || 'all';
  if (q.length < 2) return jsonResponse({ suggestions: [] });

  const [olRes, iaRes] = await Promise.allSettled([
    searchOpenLibraryEdge(q, 1, lang),
    searchInternetArchiveEdge(q, 1, lang),
  ]);

  const combined = [
    ...(olRes.status === 'fulfilled' ? olRes.value : []),
    ...(iaRes.status === 'fulfilled' ? iaRes.value : []),
  ];
  const ranked = rankAndDedupeEdgeBooks(combined, q).slice(0, 10);
  const suggestions = ranked.map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    source: b.sources[0] || 'Open Archive',
    language: b.language,
    iaIdentifier: b.iaIdentifier,
    coverUrl: b.coverUrl,
    publishedYear: b.publishedYear,
    pageCount: b.pageCount,
    previewUrl: b.previewUrl,
    formats: b.formats,
    book: b,
  }));

  const res = jsonResponse({ suggestions });
  writeEdgeCache(request, res, ctx, 120);
  return res;
}

async function handleResolveBookFormatsEdge(
  request: Request,
  url: URL,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  const cached = await readEdgeCache(request);
  if (cached) return cached;

  const ia = cleanText(url.searchParams.get('ia') || '');
  const title = cleanText(url.searchParams.get('title') || '');
  const author = cleanText(url.searchParams.get('author') || '');
  const volume = cleanText(url.searchParams.get('volume') || '');
  const fastMode = url.searchParams.get('mode') === 'fast';

  let pdf: string | undefined;
  let epub: string | undefined;
  let txt: string | undefined;
  let coverUrl: string | undefined;
  let iaIdentifier = ia || undefined;
  let scanPageUrls: string[] | undefined;
  let directRiskOrPartial = false;

  if (ia && /^[a-zA-Z0-9._-]+$/.test(ia)) {
    try {
      const direct = await inspectIaItemEdge(ia);
      pdf = direct.pdf;
      epub = direct.epub;
      txt = direct.txt;
      coverUrl = direct.coverUrl;
      scanPageUrls = direct.scanPageUrls;
      directRiskOrPartial = Boolean(
        direct.hasEncryptedFormats ||
          direct.isLendingRestricted ||
          (!volume && (direct.isPartialVolume || /^bwb_/i.test(ia)))
      );
    } catch {
      // fall through
    }
  }

  const alternatePdfSet = new Set<string>();
  const needsFallback =
    (!pdf || directRiskOrPartial) &&
    (!fastMode || !pdf || directRiskOrPartial);

  if (needsFallback && title) {
    try {
      const cleanTitle = title.split(/[:(\[]/)[0].replace(/[()":^{}[\]~*?\\']/g, ' ').trim();
      const authorWord = author
        .replace(/Open Library Author|Public Domain Author|Internet Archive/gi, '')
        .split(/[\s,]+/)
        .filter((w) => w.length > 2)
        .slice(-1)[0] || '';
      if (cleanTitle) {
        const searchQ = `mediatype:(texts) AND title:(${cleanTitle})${
          authorWord ? ` AND (${authorWord})` : ''
        } AND NOT access-restricted-item:true AND NOT format:("ACS Encrypted PDF") AND NOT collection:(printdisabled)`;
        const searchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
          searchQ
        )}&fl[]=identifier,title,downloads&sort[]=downloads+desc&rows=8&page=1&output=json`;
        const docsRes = await fetchJsonSafe<{
          response?: { docs?: Array<{ identifier?: string; title?: string }> };
        }>(searchUrl, 3600);
        const candidates = (docsRes.response?.docs || [])
          .map((d) => d.identifier)
          .filter((id): id is string => Boolean(id) && id !== ia)
          .slice(0, 3);
        const inspected = await Promise.allSettled(candidates.map((id) => inspectIaItemEdge(id)));
        for (let i = 0; i < inspected.length; i++) {
          const itemRes = inspected[i];
          if (itemRes.status !== 'fulfilled') continue;
          const info = itemRes.value;
          if (info.isLendingRestricted || info.hasEncryptedFormats) continue;
          if (info.pdf && !isWeakPdfUrl(info.pdf)) {
            alternatePdfSet.add(info.pdf);
            if (!pdf || directRiskOrPartial) {
              pdf = info.pdf;
              epub = epub || info.epub;
              txt = txt || info.txt;
              coverUrl = info.coverUrl || coverUrl;
              scanPageUrls = info.scanPageUrls || scanPageUrls;
              iaIdentifier = candidates[i];
              directRiskOrPartial = false;
            }
          }
        }
      }
    } catch {
      // non-fatal search fallback
    }
  }

  if (pdf) alternatePdfSet.delete(pdf);
  const alternatePdfs = Array.from(alternatePdfSet);

  const res = jsonResponse({
    pdf,
    epub,
    txt,
    iaIdentifier,
    coverUrl,
    scanPageUrls,
    ...(alternatePdfs.length > 0 ? { alternatePdfs } : {}),
  });
  if (pdf || epub || txt || scanPageUrls?.length) {
    writeEdgeCache(request, res, ctx, 300);
  }
  return res;
}

async function handleProxyBookEdge(url: URL, request: Request): Promise<Response> {
  const rawUrl = url.searchParams.get('url') || '';
  const expectPdf = url.searchParams.get('expect') === 'pdf' || /\.pdf(\?|$)/i.test(rawUrl);
  const wantsAttachment =
    url.searchParams.get('download') === '1' || url.searchParams.get('download') === 'true';
  const rawDownloadName = (url.searchParams.get('filename') || '').trim();

  if (!rawUrl) {
    return jsonResponse({ error: 'Missing url parameter' }, 400);
  }

  let parsed: URL;
  try {
    parsed = assertSafePublicUrl(rawUrl);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Target URL is not permitted.' },
      403
    );
  }

  const incomingRange = request.headers.get('range') || '';
  const validRange = /^bytes=\d+-\d*$/i.test(incomingRange.trim()) ? incomingRange.trim() : '';
  const outboundHeaders: Record<string, string> = {
    'User-Agent': EDGE_USER_AGENT,
  };
  if (validRange) {
    outboundHeaders.Range = validRange;
  }

  let upstream: Response | null = null;
  let lastStatus = 502;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fetched = await fetchWithSafeRedirects(
        parsed.toString(),
        { headers: outboundHeaders },
        28000,
        request.signal
      );
      if (
        (fetched.response.status === 502 ||
          fetched.response.status === 503 ||
          fetched.response.status === 504) &&
        attempt === 0
      ) {
        lastStatus = fetched.response.status;
        await fetched.response.body?.cancel?.().catch(() => {});
        continue;
      }
      upstream = fetched.response;
      break;
    } catch (err) {
      if (request.signal.aborted) throw err;
      if (attempt === 1) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to reach source archive.' },
          502
        );
      }
    }
  }

  if (!upstream) {
    return jsonResponse({ error: `Upstream HTTP ${lastStatus}` }, lastStatus);
  }

  if (!upstream.ok && upstream.status !== 206) {
    await upstream.body?.cancel?.().catch(() => {});
    const msg =
      upstream.status === 401
        ? 'Source requires authorization (HTTP 401) — this edition may be borrow-only or restricted.'
        : upstream.status === 403
        ? 'Access restricted by source archive (HTTP 403).'
        : upstream.status === 404
        ? 'Book file not found at source archive (HTTP 404).'
        : `Upstream HTTP ${upstream.status}`;
    return jsonResponse({ error: msg }, upstream.status === 204 ? 502 : upstream.status);
  }

  const ct = (upstream.headers.get('content-type') || '').toLowerCase();
  if (expectPdf && (ct.includes('text/html') || ct.includes('application/xhtml'))) {
    await upstream.body?.cancel?.().catch(() => {});
    return jsonResponse(
      { error: 'Source returned an HTML page instead of the PDF document.' },
      502
    );
  }

  const fallbackName =
    decodeURIComponent(parsed.pathname.split('/').pop() || '') ||
    (expectPdf ? 'book.pdf' : 'book-download');
  const safeName =
    (rawDownloadName || fallbackName).replace(/[<>:"/\\|?*\r\n\u0000-\u001f]+/g, '-').trim() ||
    'book.pdf';

  const resHeaders = withCors();
  resHeaders.set(
    'Content-Type',
    ct || (expectPdf ? 'application/pdf' : 'application/octet-stream')
  );
  resHeaders.set('X-Content-Type-Options', 'nosniff');
  resHeaders.set('Cache-Control', 'public, max-age=3600, no-transform');

  const acceptRanges = upstream.headers.get('accept-ranges');
  const contentRange = upstream.headers.get('content-range');
  const contentLength = upstream.headers.get('content-length');
  if (acceptRanges) resHeaders.set('Accept-Ranges', acceptRanges);
  else if (upstream.status === 206 || contentRange) resHeaders.set('Accept-Ranges', 'bytes');
  if (contentRange) resHeaders.set('Content-Range', contentRange);
  if (contentLength) resHeaders.set('Content-Length', contentLength);
  if (wantsAttachment) {
    resHeaders.set(
      'Content-Disposition',
      `attachment; filename="${safeName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(
        safeName
      )}`
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: resHeaders,
  });
}

async function handleQuickPreviewEdge(url: URL): Promise<Response> {
  const title = cleanText(url.searchParams.get('title') || 'Book');
  const author = cleanText(url.searchParams.get('author') || 'Unknown Author');
  const ia = cleanText(url.searchParams.get('ia') || '');
  const pdf = cleanText(url.searchParams.get('pdf') || '');
  const epub = cleanText(url.searchParams.get('epub') || '');
  const txt = cleanText(url.searchParams.get('txt') || '');
  const language = cleanText(url.searchParams.get('language') || 'en') || 'en';
  const year = Number(url.searchParams.get('year') || 0) || undefined;
  const pages = Number(url.searchParams.get('pages') || 0) || undefined;
  const subjectsRaw = url.searchParams.get('subjects') || '';
  const subjects = subjectsRaw ? subjectsRaw.split('||').filter(Boolean) : [];
  const description = cleanText(url.searchParams.get('description') || '');
  const publisher = cleanText(url.searchParams.get('publisher') || '') || undefined;

  let inspected: EdgeIaInspectResult | null = null;
  if (ia && /^[a-zA-Z0-9._-]+$/.test(ia)) {
    inspected = await inspectIaItemEdge(ia).catch(() => null);
  }

  const effectivePdf = inspected?.pdf || pdf || undefined;
  const effectiveEpub = inspected?.epub || epub || undefined;
  const effectiveTxt = inspected?.txt || txt || undefined;
  const scanPages = inspected?.scanPageUrls || [];
  const initialPageImages = scanPages.slice(0, 6).map(
    (u) => `/api/proxy-book?url=${encodeURIComponent(u)}`
  );

  const excerpts: Array<{ pageNumber: number; text: string }> = [];
  if (effectiveTxt) {
    try {
      const { response } = await fetchWithSafeRedirects(
        effectiveTxt,
        { headers: { Range: 'bytes=0-12287' } },
        2800
      );
      if (response.ok || response.status === 206) {
        const snippet = cleanText(await response.text()).slice(0, 1200);
        if (snippet.length > 40) {
          excerpts.push({ pageNumber: 1, text: snippet });
        }
      } else {
        await response.body?.cancel?.().catch(() => {});
      }
    } catch {
      // non-fatal excerpt timeout
    }
  }

  return jsonResponse({
    summary:
      description ||
      `“${title}” by ${author}${year ? ` (${year})` : ''}.${
        subjects.length ? ` Subjects: ${subjects.slice(0, 4).join(', ')}.` : ''
      }`,
    authorName: author,
    authorDetails:
      cleanText(url.searchParams.get('authorDetails') || '') ||
      (subjects.length
        ? `Author of works in ${subjects.slice(0, 3).join(', ')}.`
        : `Author of “${title}”.`),
    publisher,
    publishedYear: year,
    pageCount: inspected?.pageCount || pages,
    language,
    subjects,
    tableOfContents: [],
    initialPageImages,
    initialPageExcerpts: excerpts,
    iaIdentifier: ia || undefined,
    resolvedFormats: {
      pdf: effectivePdf,
      epub: effectiveEpub,
      txt: effectiveTxt,
      scanPageUrls: scanPages.length > 0 ? scanPages : undefined,
    },
  });
}

async function handleBookCoverEdge(
  request: Request,
  url: URL,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  const cached = await readEdgeCache(request);
  if (cached) return cached;

  const coverTarget = url.searchParams.get('url') || '';
  const fallbackTitle = cleanText(url.searchParams.get('title') || 'Book').slice(0, 40);
  const svgFallback = () =>
    new Response(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="480" viewBox="0 0 320 480"><rect width="320" height="480" rx="12" fill="#F3EFE6"/><rect x="20" y="20" width="280" height="440" rx="8" fill="#FBF9F5" stroke="#D6CEBE" stroke-width="2"/><text x="160" y="225" text-anchor="middle" font-family="Georgia,serif" font-size="20" fill="#1C1917">${fallbackTitle.replace(
        /[&<>"]/g,
        ''
      )}</text></svg>`,
      {
        status: 200,
        headers: withCors({
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        }),
      }
    );

  if (!coverTarget) return svgFallback();

  try {
    const safeUrl = assertSafePublicUrl(coverTarget);
    const { response } = await fetchWithSafeRedirects(safeUrl.toString(), {}, 4500);
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (!response.ok || !ct.startsWith('image/')) {
      await response.body?.cancel?.().catch(() => {});
      return svgFallback();
    }
    const headers = withCors({
      'Content-Type': ct,
      'Cache-Control': 'public, max-age=86400',
    });
    const out = new Response(response.body, { status: 200, headers });
    writeEdgeCache(request, out, ctx, 86400);
    return out;
  } catch {
    return svgFallback();
  }
}

const STATIC_FONT_FALLBACKS: Record<string, string> = {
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
  'Noto Nastaliq Urdu:400':
    'https://fonts.gstatic.com/s/notonastaliqurdu/v23/LhWNMUPbN-oZdNFcBy1-DJYsEoTq5pudQ9L940pGPkB3Qt_-DK0.ttf',
};

async function handleFontTtfEdge(
  request: Request,
  url: URL,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  const cached = await readEdgeCache(request);
  if (cached) return cached;

  const family = cleanText(url.searchParams.get('family') || 'Noto Sans');
  const weight = Number(url.searchParams.get('weight')) >= 600 ? 700 : 400;
  let ttfUrl = STATIC_FONT_FALLBACKS[`${family}:${weight}`];

  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(
      family
    )}:wght@${weight}`;
    const cssRes = await fetch(cssUrl, {
      headers: {
        // Legacy UA makes Google Fonts serve .ttf URL instead of .woff2
        'User-Agent': 'Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (cssRes.ok) {
      const css = await cssRes.text();
      const m = css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/i);
      if (m?.[1]) ttfUrl = m[1];
    }
  } catch {
    // use static fallback
  }

  if (!ttfUrl) {
    return jsonResponse({ error: 'Font family not available.' }, 404);
  }
  const fontRes = await fetch(ttfUrl, { signal: AbortSignal.timeout(8000) });
  if (!fontRes.ok) {
    return jsonResponse({ error: `Font upstream HTTP ${fontRes.status}` }, 502);
  }
  const out = new Response(fontRes.body, {
    status: 200,
    headers: withCors({
      'Content-Type': 'font/ttf',
      'Cache-Control': 'public, max-age=2592000, immutable',
    }),
  });
  writeEdgeCache(request, out, ctx, 604800);
  return out;
}

async function callGeminiRest(
  apiKey: string,
  parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>,
  jsonMode = false
): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts }],
  };
  if (jsonMode) {
    body.generationConfig = { responseMimeType: 'application/json' };
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(24000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 120)}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

async function handleTranslateEdge(
  request: Request,
  url: URL,
  env: CloudflareWorkerEnv
): Promise<Response> {
  let sl = 'auto';
  let tl = 'hi';
  let q = '';
  let preferGemini = false;
  let mode = 'free';

  if (request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    sl = cleanText(body.sl || 'auto') || 'auto';
    tl = cleanText(body.tl || 'hi') || 'hi';
    q = String(body.q || '');
    preferGemini = body.preferGemini === true || body.preferGemini === 'true';
    mode = cleanText(body.mode || 'free') || 'free';
  } else {
    sl = cleanText(url.searchParams.get('sl') || 'auto') || 'auto';
    tl = cleanText(url.searchParams.get('tl') || 'hi') || 'hi';
    q = String(url.searchParams.get('q') || '');
    preferGemini = url.searchParams.get('preferGemini') === 'true';
    mode = cleanText(url.searchParams.get('mode') || 'free') || 'free';
  }

  if (!q.trim()) {
    return jsonResponse([[[ '', '', null, null, 1 ]], null, sl]);
  }

  if (preferGemini && env.GEMINI_API_KEY) {
    try {
      const prompt = `Translate accurately from ${sl} to ${tl} (${mode} mode). Preserve names, verses, and meaning naturally. Return ONLY the translated text without notes:\n\n${q}`;
      const translated = (await callGeminiRest(env.GEMINI_API_KEY, [{ text: prompt }])).trim();
      if (translated) {
        return jsonResponse([[[translated, q, null, null, 1]], null, sl]);
      }
    } catch {
      // fall back cleanly to GTX mirror
    }
  }

  const hosts = [
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl
    )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`,
    `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=${encodeURIComponent(
      sl
    )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`,
  ];
  for (const h of hosts) {
    try {
      const res = await fetch(h, {
        headers: { 'User-Agent': EDGE_USER_AGENT },
        signal: AbortSignal.timeout(5500),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && Array.isArray(data[0])) {
          return jsonResponse(data);
        }
      }
    } catch {
      // try next host
    }
  }

  return jsonResponse({ error: 'Translation upstream temporarily unavailable.' }, 502);
}

async function handleTtsEdge(
  request: Request,
  url: URL,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  const cached = await readEdgeCache(request);
  if (cached) return cached;

  let tl = 'en';
  let q = '';
  if (request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    tl = cleanText(body.tl || 'en') || 'en';
    q = cleanText(body.q || '');
  } else {
    tl = cleanText(url.searchParams.get('tl') || 'en') || 'en';
    q = cleanText(url.searchParams.get('q') || '');
  }

  if (!q) {
    return jsonResponse({ error: 'Missing TTS text parameter (q).' }, 400);
  }

  const shortText = q.slice(0, 195);
  const ttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
    tl
  )}&q=${encodeURIComponent(shortText)}`;
  try {
    const res = await fetch(ttsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://translate.google.com/',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      return jsonResponse({ error: `TTS upstream HTTP ${res.status}` }, 502);
    }
    const out = new Response(res.body, {
      status: 200,
      headers: withCors({
        'Content-Type': res.headers.get('content-type') || 'audio/mpeg',
        'X-TTS-Engine': 'fallback',
        'X-TTS-Voice-Locked': '1',
        'Cache-Control': 'public, max-age=86400',
      }),
    });
    writeEdgeCache(request, out, ctx, 86400);
    return out;
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'TTS upstream failed.' },
      502
    );
  }
}

export async function handleWorkerRequest(
  request: Request,
  env: CloudflareWorkerEnv,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: withCors() });
  }

  const url = new URL(request.url);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        service: 'bhasha-library-edge',
        timestamp: Date.now(),
        geminiConfigured: Boolean(env.GEMINI_API_KEY),
      });
    }

    if (pathname === '/api/world-search' || pathname === '/api/searchBooksProxy') {
      return await handleWorldSearchEdge(request, url, ctx);
    }

    if (pathname === '/api/world-suggest') {
      return await handleWorldSuggestEdge(request, url, ctx);
    }

    if (pathname === '/api/global-web-search') {
      const q = cleanText(url.searchParams.get('q') || '');
      const lang = cleanText(url.searchParams.get('lang') || 'all').toLowerCase() || 'all';
      if (!q) return jsonResponse({ results: [], sourceCounts: {} });
      const ia = await searchInternetArchiveEdge(q, 1, lang).catch(() => []);
      return jsonResponse({ results: ia, sourceCounts: { 'Global Web Scan': ia.length } });
    }

    if (pathname === '/api/resolve-suggestion-book' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const iaId = typeof body.iaIdentifier === 'string' ? body.iaIdentifier : '';
      if (iaId && /^[a-zA-Z0-9._-]+$/.test(iaId)) {
        const info = await inspectIaItemEdge(iaId).catch(() => null);
        if (info && (info.pdf || info.epub || info.txt)) {
          return jsonResponse({
            book: {
              id: body.id || `ia-${iaId}`,
              title: cleanText(body.title || info.title || 'Book'),
              author: cleanText(body.author || 'Internet Archive'),
              subjects: [cleanText(body.category || 'Literature')],
              sources: [cleanText(body.source || 'Internet Archive')],
              formats: { pdf: info.pdf, epub: info.epub, txt: info.txt },
              coverUrl: info.coverUrl,
              iaIdentifier: iaId,
              language: cleanText(body.language || 'en'),
              downloadCount: 500,
              pageCount: info.pageCount,
              previewUrl: `https://archive.org/details/${encodeURIComponent(iaId)}`,
            },
          });
        }
      }
      return jsonResponse({ book: null });
    }

    if (pathname === '/api/resolve-ia') {
      const id = cleanText(url.searchParams.get('id') || '');
      if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
        return jsonResponse({ error: 'Invalid Internet Archive identifier' }, 400);
      }
      return jsonResponse(await inspectIaItemEdge(id));
    }

    if (pathname === '/api/resolve-book-formats') {
      return await handleResolveBookFormatsEdge(request, url, ctx);
    }

    if (pathname === '/api/discover-pdf') {
      const rawTarget = cleanText(url.searchParams.get('url') || '');
      if (!rawTarget) return jsonResponse({ error: 'Missing url parameter' }, 400);
      const iaMatch = rawTarget.match(/archive\.org\/(?:details|download|stream)\/([a-zA-Z0-9._-]+)/i);
      if (iaMatch?.[1]) {
        const info = await inspectIaItemEdge(iaMatch[1]);
        return jsonResponse({ ...info, iaIdentifier: iaMatch[1] });
      }
      const safe = assertSafePublicUrl(rawTarget);
      if (/\.pdf(\?|$)/i.test(safe.pathname)) {
        return jsonResponse({ pdf: safe.toString() });
      }
      return jsonResponse({});
    }

    if (pathname === '/api/quick-preview') {
      return await handleQuickPreviewEdge(url);
    }

    if (pathname === '/api/extract-metadata' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        iaIdentifier?: string;
        pdfUrl?: string;
      };
      if (body.iaIdentifier && /^[a-zA-Z0-9._-]+$/.test(body.iaIdentifier)) {
        const info = await inspectIaItemEdge(body.iaIdentifier);
        return jsonResponse({
          pageCount: info.pageCount,
          title: info.title,
          metadataStatus: info.pageCount ? 'complete' : 'estimated',
        });
      }
      return jsonResponse({ metadataStatus: 'estimated' });
    }

    if (pathname === '/api/book-cover') {
      return await handleBookCoverEdge(request, url, ctx);
    }

    if (pathname === '/api/proxy-book' || pathname === '/api/fetchBookFile') {
      return await handleProxyBookEdge(url, request);
    }

    if (pathname === '/api/font-ttf') {
      return await handleFontTtfEdge(request, url, ctx);
    }

    if (pathname === '/api/translate') {
      return await handleTranslateEdge(request, url, env);
    }

    if (pathname === '/api/tts') {
      return await handleTtsEdge(request, url, ctx);
    }

    if (pathname === '/api/literary-rewrite' && request.method === 'POST') {
      if (!env.GEMINI_API_KEY) {
        return jsonResponse(
          { error: 'GEMINI_API_KEY secret is not configured on Cloudflare Worker.' },
          503
        );
      }
      const body = (await request.json().catch(() => ({}))) as {
        sourceText?: string;
        targetLang?: string;
        mode?: string;
      };
      const prompt = `Rewrite/translate naturally in ${body.targetLang || 'hi'} (${
        body.mode || 'literary'
      }):\n\n${body.sourceText || ''}`;
      const rewritten = await callGeminiRest(env.GEMINI_API_KEY, [{ text: prompt }]);
      return jsonResponse({ rewrittenText: rewritten });
    }

    if (pathname === '/api/ocr-layout' && request.method === 'POST') {
      if (!env.GEMINI_API_KEY) {
        return jsonResponse(
          { blocks: [], error: 'GEMINI_API_KEY secret not set on Worker.' },
          503
        );
      }
      const body = (await request.json().catch(() => ({}))) as {
        imageBase64?: string;
        mimeType?: string;
        targetLang?: string;
      };
      if (!body.imageBase64) return jsonResponse({ blocks: [] }, 400);
      const raw = await callGeminiRest(
        env.GEMINI_API_KEY,
        [
          {
            inlineData: {
              mimeType: body.mimeType || 'image/jpeg',
              data: body.imageBase64.replace(/^data:[^;]+;base64,/, ''),
            },
          },
          {
            text: `Extract structured text blocks with bounding boxes from this book page${
              body.targetLang ? ` and translate each block cleanly into ${body.targetLang}` : ''
            }. Return JSON { "blocks": [{ "text": "...", "translatedText": "...", "bbox": [ymin, xmin, ymax, xmax] }] }.`,
          },
        ],
        true
      );
      try {
        return jsonResponse(JSON.parse(raw));
      } catch {
        return jsonResponse({ blocks: [] });
      }
    }

    if (pathname === '/api/search-by-cover' && request.method === 'POST') {
      if (!env.GEMINI_API_KEY) {
        return jsonResponse(
          { error: 'Cover recognition requires GEMINI_API_KEY configured on Cloudflare Worker.' },
          503
        );
      }
      const body = (await request.json().catch(() => ({}))) as {
        imageBase64?: string;
        mimeType?: string;
        lang?: string;
      };
      if (!body.imageBase64) return jsonResponse({ error: 'Missing imageBase64' }, 400);
      const raw = await callGeminiRest(
        env.GEMINI_API_KEY,
        [
          {
            inlineData: {
              mimeType: body.mimeType || 'image/jpeg',
              data: body.imageBase64.replace(/^data:[^;]+;base64,/, ''),
            },
          },
          {
            text: 'Identify book cover metadata as JSON: {"title":"...","author":"...","searchQueries":["..."]}.',
          },
        ],
        true
      );
      const extracted = JSON.parse(raw || '{}') as { title?: string; author?: string };
      const q = cleanText(`${extracted.title || ''} ${extracted.author || ''}`);
      const results = q
        ? rankAndDedupeEdgeBooks(
            await searchInternetArchiveEdge(q, 1, body.lang || 'all').catch(() => []),
            q
          )
        : [];
      return jsonResponse({ extracted, searchQuery: q, results });
    }

    if (pathname === '/api/transcribe-audio' && request.method === 'POST') {
      if (!env.GEMINI_API_KEY) {
        return jsonResponse(
          { error: 'Audio transcription requires GEMINI_API_KEY configured on Cloudflare Worker.' },
          503
        );
      }
      const body = (await request.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        langHint?: string;
      };
      if (!body.audioBase64) {
        return jsonResponse({ error: 'Missing audioBase64 payload.' }, 400);
      }
      const cleanedB64 = body.audioBase64.replace(/^data:[^;]+;base64,/, '');
      const prompt = `Transcribe all spoken words verbatim${
        body.langHint && body.langHint !== 'auto' ? ` (expected language: ${body.langHint})` : ''
      }. Return ONLY the transcribed text with no commentary. If silence/no speech, return empty string.`;
      const text = await callGeminiRest(env.GEMINI_API_KEY, [
        {
          inlineData: {
            mimeType: body.mimeType || 'audio/webm',
            data: cleanedB64,
          },
        },
        { text: prompt },
      ]);
      const cleanOut = cleanText(text);
      return jsonResponse({ text: cleanOut, empty: !cleanOut });
    }

    if (pathname === '/api/verifySubscription' && request.method === 'POST') {
      return jsonResponse({ valid: false, status: 'free' });
    }

    if (pathname === '/api/logRevenueEvent') {
      return jsonResponse({ ok: true });
    }

    if (pathname.startsWith('/api/')) {
      return jsonResponse({ error: `API endpoint ${pathname} not found.` }, 404);
    }

    // Serve static assets & SPA routes cleanly via ASSETS binding
    if (env.ASSETS) {
      return await env.ASSETS.fetch(request);
    }
    return new Response('Bhasha Library Worker Ready', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Unexpected edge error.' },
      500
    );
  }
}

export default {
  fetch(
    request: Request,
    env: CloudflareWorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    return handleWorkerRequest(request, env, ctx);
  },
};
