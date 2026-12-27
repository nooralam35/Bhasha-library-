import {
  detectQueryScriptLanguage,
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  cleanWhitespace,
  decodeBasicEntities,
  fetchJsonWithTimeout,
  fetchTextWithCorsFallback,
  hasWorkingBookLink,
  parsePublishedYear,
  sanitizeExternalHttpUrl,
} from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

/* -------------------------------------------------------------------------- */
/*  OAPEN / DOAB + OpenAlex Open Access Books Adapter                         */
/* -------------------------------------------------------------------------- */

interface OapenRestItem {
  uuid?: string;
  name?: string;
  metadata?: Array<{ key: string; value: string }>;
  bitstreams?: Array<{
    bundleName?: string;
    mimeType?: string;
    retrieveLink?: string;
    name?: string;
  }>;
}

interface OpenAlexBookResponse {
  results?: Array<{
    id: string;
    title?: string;
    publication_year?: number;
    cited_by_count?: number;
    language?: string;
    primary_location?: {
      landing_page_url?: string;
      pdf_url?: string;
      source?: { display_name?: string };
    };
    best_oa_location?: {
      pdf_url?: string;
      landing_page_url?: string;
    };
    open_access?: { oa_url?: string };
    authorships?: Array<{ author?: { display_name?: string } }>;
    topics?: Array<{ display_name?: string }>;
  }>;
}

function mapOapenRestItem(item: OapenRestItem, hostOrigin: string): WorldBookResult | null {
  const meta = item.metadata || [];
  const getMeta = (k: string) => meta.find((m) => m.key === k)?.value;
  const pdfStream = (item.bitstreams || []).find(
    (b) =>
      b.bundleName === 'ORIGINAL' &&
      (b.mimeType === 'application/pdf' || b.name?.toLowerCase().endsWith('.pdf'))
  );
  if (!pdfStream?.retrieveLink) return null;

  const title = getMeta('dc.title') || item.name || 'Open Access Monograph';
  const author = getMeta('dc.contributor.author') || 'OAPEN / DOAB Author';
  const rawPdf = pdfStream.retrieveLink.startsWith('http')
    ? pdfStream.retrieveLink
    : `${hostOrigin}${pdfStream.retrieveLink}`;
  const pdfUrl = sanitizeExternalHttpUrl(rawPdf);
  if (!pdfUrl) return null;

  const subjects = meta
    .filter((m) => m.key === 'dc.subject.other' || m.key === 'dc.subject.classification')
    .map((m) => m.value)
    .slice(0, 5);
  const isDoab = hostOrigin.includes('doabooks.org');
  if (isDoab && !subjects.some((s) => s.toUpperCase() === 'DOAB')) {
    subjects.push('DOAB');
  }

  return {
    id: `${isDoab ? 'doab' : 'oapen'}-${item.uuid || title}`,
    title,
    author,
    subjects: subjects.length ? subjects : ['Academic Open Access', isDoab ? 'DOAB' : 'OAPEN'],
    sources: ['OAPEN / DOAB'],
    formats: { pdf: pdfUrl },
    language: normalizeWorldLanguageCode(getMeta('dc.language.iso')) || 'en',
    downloadCount: 250,
    description: getMeta('dc.description.abstract'),
    publisher: getMeta('dc.publisher'),
  };
}

function sanitizeAcademicArchiveTerm(raw: string): string {
  return (raw || '').replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function searchArchiveOpenAccessFallback(
  ctx: LibraryQueryContext,
  timeoutMs = 4500
): Promise<WorldBookResult[]> {
  const cleanQ = sanitizeAcademicArchiveTerm(ctx.query);
  const catKeywords = (ctx.categoryKeywords || [])
    .map((k) => sanitizeAcademicArchiveTerm(k))
    .filter(Boolean)
    .slice(0, 4)
    .map((k) => (/\s/.test(k) ? `"${k}"` : k));
  const parts = [
    `mediatype:(texts)`,
    `(collection:(oapen) OR collection:(doabooks) OR collection:(knowledgeunlatched) OR collection:(mitpress) OR collection:(digitallibraryindia) OR subject:("open access"))`,
    `NOT access-restricted-item:true`,
    `(format:(PDF) OR format:("Text PDF") OR format:(EPUB))`,
  ];
  if (cleanQ) {
    parts.push(`(title:(${cleanQ})^4 OR ${cleanQ})`);
  } else if (catKeywords.length > 0) {
    parts.push(`(${catKeywords.join(' OR ')})`);
  }
  if (ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto') {
    const shortLang = normalizeWorldLanguageCode(ctx.lang).split('-')[0];
    if (shortLang) parts.push(`language:(${shortLang})`);
  }

  const pageNum = Math.max(1, ctx.page || 1);
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
    parts.join(' AND ')
  )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=format&fl[]=year&fl[]=imagecount&sort[]=downloads+desc&rows=28&page=${pageNum}&output=json`;

  const data = await fetchJsonWithTimeout<{
    response?: {
      docs?: Array<{
        identifier?: string;
        title?: string;
        creator?: string | string[];
        subject?: string | string[];
        language?: string | string[];
        downloads?: number;
        format?: string[];
        year?: string | number;
        imagecount?: number;
      }>;
    };
  }>(url, timeoutMs, ctx.signal);

  return (data.response?.docs || [])
    .filter((d): d is Required<Pick<typeof d, 'identifier' | 'title'>> & typeof d =>
      Boolean(d.identifier && d.title)
    )
    .map((d): WorldBookResult => {
      const id = d.identifier;
      const fmtList = Array.isArray(d.format) ? d.format.map((f) => f.toLowerCase()) : [];
      const hasEpub = fmtList.some((f) => f.includes('epub'));
      const hasPdf = fmtList.some((f) => f.includes('pdf'));
      const authorRaw = Array.isArray(d.creator) ? d.creator[0] : d.creator;
      const subjRaw = Array.isArray(d.subject) ? d.subject : d.subject ? [d.subject] : [];
      const langRaw = Array.isArray(d.language) ? d.language[0] : d.language;
      return {
        id: `oapen-ia-${id}`,
        title: d.title,
        author: authorRaw || 'OAPEN / DOAB Monograph',
        subjects: subjRaw.length ? subjRaw.slice(0, 5) : ['Academic Open Access', 'OAPEN / DOAB'],
        sources: ['OAPEN / DOAB'],
        formats: {
          pdf: hasPdf
            ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`
            : undefined,
          epub: hasEpub
            ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.epub`
            : undefined,
        },
        coverUrl: sanitizeExternalHttpUrl(`https://archive.org/services/img/${encodeURIComponent(id)}`),
        language: normalizeWorldLanguageCode(langRaw) || 'en',
        downloadCount: Math.max(150, d.downloads || 150),
        iaIdentifier: id,
        pageCount: d.imagecount && d.imagecount > 0 ? d.imagecount : undefined,
        pageCountSource: d.imagecount && d.imagecount > 0 ? 'ia-imagecount' : undefined,
        publishedYear: parsePublishedYear(d.year),
        previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
      };
    })
    .filter((b) => hasWorkingBookLink(b));
}

export const oapenAdapter: DigitalLibraryAdapter = {
  id: 'oapen',
  sourceName: 'OAPEN / DOAB',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const cleanQuery = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const catWords = ctx.categoryTerm
      .trim()
      .split(/\s+/)
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 3);
    const categoryQuery = catWords.length > 1 ? catWords.join(' OR ') : catWords[0] || '';
    const term = [cleanQuery, cleanQuery ? '' : categoryQuery].filter(Boolean).join(' ').trim();
    const oapenTerm = term || 'open access';
    const offset = (pageNum - 1) * 14;

    // 1. Try OAPEN REST + DOAB REST concurrently (strictly keeping verified PDF links)
    const oapenUrl = `https://library.oapen.org/rest/search?query=${encodeURIComponent(
      oapenTerm
    )}&expand=metadata,bitstreams&limit=14&offset=${offset}`;
    const doabUrl = `https://directory.doabooks.org/rest/search?query=${encodeURIComponent(
      oapenTerm
    )}&expand=metadata,bitstreams&limit=14&offset=${offset}`;

    const restSettled = await Promise.allSettled([
      fetchJsonWithTimeout<OapenRestItem[]>(oapenUrl, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal).then((items) =>
        (Array.isArray(items) ? items : [])
          .map((item) => mapOapenRestItem(item, 'https://library.oapen.org'))
          .filter((x): x is WorldBookResult => Boolean(x))
      ),
      fetchJsonWithTimeout<OapenRestItem[]>(doabUrl, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal).then((items) =>
        (Array.isArray(items) ? items : [])
          .map((item) => mapOapenRestItem(item, 'https://directory.doabooks.org'))
          .filter((x): x is WorldBookResult => Boolean(x))
      ),
    ]);
    if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const restMerged: WorldBookResult[] = [];
    const seenRestIds = new Set<string>();
    const perSourceLists = restSettled.map((r) => (r.status === 'fulfilled' ? r.value : []));
    const maxLen = Math.max(0, ...perSourceLists.map((list) => list.length));
    for (let i = 0; i < maxLen; i++) {
      for (const list of perSourceLists) {
        const item = list[i];
        if (!item || seenRestIds.has(item.id)) continue;
        seenRestIds.add(item.id);
        restMerged.push(item);
      }
    }
    if (restMerged.length > 0) return restMerged.filter(hasWorkingBookLink);

    // 2. Try OpenAlex Open Access Books (only keep results with verified direct PDF links)
    let openAlexReached = false;
    try {
      const searchParam = cleanQuery || categoryQuery || 'history science philosophy';
      const explicitLang =
        ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
          ? normalizeWorldLanguageCode(ctx.lang).split('-')[0]
          : '';
      const langFilter = explicitLang ? `,language:${explicitLang}` : '';
      const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(
        searchParam
      )}&filter=is_oa:true,type:book${langFilter}&per-page=24&page=${pageNum}`;

      const oaData = await fetchJsonWithTimeout<OpenAlexBookResponse>(oaUrl, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal);
      openAlexReached = true;
      const mapped = (oaData.results || [])
        .filter((w) => w.title)
        .map((w): WorldBookResult | null => {
          const oaPdf = sanitizeExternalHttpUrl(
            w.primary_location?.pdf_url || w.best_oa_location?.pdf_url
          );
          const oaLanding = sanitizeExternalHttpUrl(
            w.open_access?.oa_url ||
              w.best_oa_location?.landing_page_url ||
              w.primary_location?.landing_page_url
          );
          const pdfFromOaUrl =
            oaPdf || (oaLanding && /\.pdf(\?|$)/i.test(oaLanding) ? oaLanding : undefined);
          if (!pdfFromOaUrl) return null;

          const authors = (w.authorships || [])
            .map((a) => a.author?.display_name)
            .filter((n): n is string => Boolean(n))
            .slice(0, 3);
          const topics = (w.topics || [])
            .map((t) => t.display_name)
            .filter((n): n is string => Boolean(n))
            .slice(0, 5);

          return {
            id: `doab-${(w.id || w.title!).split('/').pop()}`,
            title: cleanWhitespace(w.title),
            author: authors.join(', ') || 'Open Access Scholar',
            subjects: topics.length ? topics : ['Open Access Book', 'DOAB'],
            sources: ['OAPEN / DOAB'],
            formats: { pdf: pdfFromOaUrl },
            language: normalizeWorldLanguageCode(w.language) || 'en',
            downloadCount: Math.max(120, w.cited_by_count || 120),
            publishedYear: w.publication_year,
            previewUrl: oaLanding,
            publisher: w.primary_location?.source?.display_name || 'Open Access Monograph',
          };
        })
        .filter((x): x is WorldBookResult => Boolean(x));
      if (mapped.length > 0) return mapped.filter(hasWorkingBookLink);
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
    }

    // 3. Reliable Internet Archive OAPEN / DOAB / MIT Press Open Access Monograph mirror
    try {
      return await searchArchiveOpenAccessFallback(ctx, 6000);
    } catch (err) {
      if (ctx.signal?.aborted || !openAlexReached) throw err;
      return [];
    }
  },
};

/* -------------------------------------------------------------------------- */
/*  Standard Ebooks OPDS XML + Curated HTML Catalog Adapter                   */
/* -------------------------------------------------------------------------- */

export function parseStandardEbooksOpdsFeed(xml: string, filterQuery = ''): WorldBookResult[] {
  if (!xml || !xml.includes('<entry')) return [];
  const entries = xml.split('<entry>').slice(1);
  const needle = filterQuery.trim().toLowerCase();
  const results: WorldBookResult[] = [];

  for (const entry of entries) {
    if (results.length >= 32) break;
    const titleMatch = entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!titleMatch) continue;
    const title = decodeBasicEntities(cleanWhitespace(titleMatch[1].replace(/<[^>]+>/g, '')));
    if (!title) continue;

    const authorMatch = entry.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/i);
    const author = decodeBasicEntities(
      cleanWhitespace((authorMatch?.[1] || 'Standard Ebooks').replace(/<[^>]+>/g, ''))
    );

    const langMatch = entry.match(/<dc:language[^>]*>([\s\S]*?)<\/dc:language>/i);
    const summaryMatch =
      entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) ||
      entry.match(/<content[^>]*>([\s\S]*?)<\/content>/i);

    const epubMatch =
      entry.match(/<link[^>]+type=["']application\/epub\+zip["'][^>]+href=["']([^"']+)["']/i) ||
      entry.match(/<link[^>]+href=["']([^"']+\.epub[^"']*)["'][^>]*>/i);
    if (!epubMatch?.[1]) continue;

    const rawEpub = epubMatch[1].startsWith('http')
      ? epubMatch[1]
      : `https://standardebooks.org${epubMatch[1]}`;
    const epubUrl = sanitizeExternalHttpUrl(rawEpub);
    if (!epubUrl) continue;

    const coverMatch =
      entry.match(/<link[^>]+rel=["'][^"']*opds-spec\.org\/image(?:-thumbnail)?["'][^>]+href=["']([^"']+)["']/i) ||
      entry.match(/<link[^>]+type=["']image\/(?:jpeg|png|webp)["'][^>]+href=["']([^"']+)["']/i);
    const coverUrl = coverMatch?.[1]
      ? sanitizeExternalHttpUrl(
          coverMatch[1].startsWith('http')
            ? coverMatch[1]
            : `https://standardebooks.org${coverMatch[1]}`
        )
      : undefined;

    const altMatch = entry.match(/<id>([^<]+)<\/id>/i);
    const publishedMatch =
      entry.match(/<published>([^<]+)<\/published>/i) ||
      entry.match(/<dc:issued>([^<]+)<\/dc:issued>/i);

    if (needle) {
      const hay = `${title} ${author} ${summaryMatch?.[1] || ''}`.toLowerCase();
      if (!hay.includes(needle)) {
        const tokens = needle.split(/\s+/).filter((t) => t.length >= 3);
        if (tokens.length <= 1 || !tokens.some((tok) => hay.includes(tok))) continue;
      }
    }

    const fileSlug = epubUrl.split('/').pop()?.replace(/\.epub.*$/i, '') || title;
    results.push({
      id: `se-opds-${fileSlug}`,
      title,
      author,
      subjects: ['Classic Literature', 'Curated Edition'],
      sources: ['Standard Ebooks'],
      formats: { epub: epubUrl },
      coverUrl,
      language: normalizeWorldLanguageCode(langMatch?.[1]) || 'en',
      downloadCount: 520,
      publishedYear: parsePublishedYear(publishedMatch?.[1]),
      description: summaryMatch
        ? decodeBasicEntities(cleanWhitespace(summaryMatch[1].replace(/<[^>]+>/g, '')))
        : undefined,
      previewUrl: sanitizeExternalHttpUrl(altMatch?.[1]),
    });
  }

  return results;
}

function parseStandardEbooksHtml(html: string): WorldBookResult[] {
  const results: WorldBookResult[] = [];
  const seenSlugs = new Set<string>();
  const blockRegex = /<li[^>]*typeof="schema:Book"[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(html)) !== null && results.length < 24) {
    const block = match[1];
    const hrefMatch = block.match(/href="(\/ebooks\/[^"]+)"/);
    if (!hrefMatch) continue;
    const slug = hrefMatch[1].replace(/\/$/, '');
    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const titleMatch =
      block.match(/property="schema:name"[^>]*>([\s\S]*?)<\/span>/i) ||
      block.match(/<p[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/i);
    const authorMatch = block.match(/typeof="schema:Person"[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
    const imgMatch = block.match(/src="([^"]+\.(?:jpg|webp|png))"/i);

    const title = decodeBasicEntities(
      cleanWhitespace((titleMatch?.[1] || slug.split('/').pop()?.replace(/-/g, ' ') || '').replace(/<[^>]+>/g, ''))
    );
    if (!title) continue;

    const author = decodeBasicEntities(
      cleanWhitespace((authorMatch?.[1] || 'Standard Ebooks').replace(/<[^>]+>/g, ''))
    );
    const fileSlug = slug.replace(/^\/ebooks\//, '').replace(/\//g, '_');
    const epubUrl = `https://standardebooks.org${slug}/downloads/${fileSlug}.epub`;
    const coverUrl = imgMatch?.[1]
      ? sanitizeExternalHttpUrl(
          imgMatch[1].startsWith('http')
            ? imgMatch[1]
            : `https://standardebooks.org${imgMatch[1]}`
        )
      : undefined;

    results.push({
      id: `se-${fileSlug}`,
      title,
      author,
      subjects: ['Classic Literature', 'Curated Edition'],
      sources: ['Standard Ebooks'],
      formats: { epub: epubUrl },
      coverUrl,
      language: 'en',
      downloadCount: 500,
      previewUrl: `https://standardebooks.org${slug}`,
    });
  }

  return results;
}

export const standardEbooksAdapter: DigitalLibraryAdapter = {
  id: 'standardEbooks',
  sourceName: 'Standard Ebooks',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const term = [ctx.query.trim(), ctx.query.trim() ? '' : ctx.categoryTerm.trim()]
      .filter(Boolean)
      .join(' ')
      .trim();

    // 1. Try OPDS Atom feed if accessible
    try {
      const opdsXml = await fetchTextWithCorsFallback(
        'https://standardebooks.org/opds/all',
        4800,
        ctx.signal,
        { Accept: 'application/atom+xml, application/xml, text/xml' }
      );
      const parsedOpds = parseStandardEbooksOpdsFeed(opdsXml, term);
      if (parsedOpds.length > 0) return parsedOpds;
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
    }

    // 2. Public HTML catalog search fallback (works cleanly without Patron OPDS auth)
    const htmlUrl = term
      ? `https://standardebooks.org/ebooks?query=${encodeURIComponent(term)}&page=${pageNum}`
      : `https://standardebooks.org/ebooks?page=${pageNum}`;

    const html = await fetchTextWithCorsFallback(htmlUrl, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal, {
      Accept: 'text/html,application/xhtml+xml',
    });
    return parseStandardEbooksHtml(html).filter(hasWorkingBookLink);
  },
};

/* -------------------------------------------------------------------------- */
/*  Google Books Public Volumes Adapter (Server-Optional API Key Support)     */
/* -------------------------------------------------------------------------- */

interface GoogleBooksVolume {
  id: string;
  volumeInfo?: {
    title?: string;
    authors?: string[];
    publisher?: string;
    description?: string;
    categories?: string[];
    language?: string;
    pageCount?: number;
    publishedDate?: string;
    averageRating?: number;
    previewLink?: string;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
  };
  accessInfo?: {
    epub?: { isAvailable?: boolean; downloadLink?: string };
    pdf?: { isAvailable?: boolean; downloadLink?: string };
  };
}

function getServerGoogleBooksKey(): string {
  if (typeof process === 'undefined' || !process.env) return '';
  return (process.env.GOOGLE_BOOKS_API_KEY || '').trim();
}

export const googleBooksAdapter: DigitalLibraryAdapter = {
  id: 'googleBooks',
  sourceName: 'Google Books',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const q = ctx.query.trim();
    const cat = ctx.categoryTerm.trim();
    const catWords = cat.split(/\s+/).filter(Boolean).slice(0, 3);
    const catOrExpr = catWords.length > 1 ? catWords.join(' OR ') : cat;
    const hasNonAscii = /[^\x00-\x7F]/.test(q);
    const term = q
      ? cat
        ? hasNonAscii
          ? `${q} ${catWords[0] || cat}`
          : `intitle:${q} ${catWords[0] || cat}`
        : q
      : catOrExpr || 'classics';
    const explicitLang =
      ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
        ? normalizeWorldLanguageCode(ctx.lang)
        : detectQueryScriptLanguage(q);
    const langParam = explicitLang ? `&langRestrict=${encodeURIComponent(explicitLang)}` : '';
    const apiKey = getServerGoogleBooksKey();
    const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';
    const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
      term
    )}&filter=free-ebooks&startIndex=${(pageNum - 1) * 32}&maxResults=32${langParam}${keyParam}`;

    try {
      const data = await fetchJsonWithTimeout<{ items?: GoogleBooksVolume[] }>(
        url,
        3800,
        ctx.signal
      );
      return (data.items || [])
        .filter((v) =>
          Boolean(
            v.volumeInfo?.title &&
              (v.accessInfo?.pdf?.downloadLink || v.accessInfo?.epub?.downloadLink)
          )
        )
        .map((v) => {
          const info = v.volumeInfo!;
          const thumb = sanitizeExternalHttpUrl(
            (info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '').replace(
              /^http:\/\//i,
              'https://'
            )
          );
          return {
            id: `gb-${v.id}`,
            title: info.title!,
            author: info.authors?.join(', ') || 'Google Books Open',
            subjects: info.categories || ['Public Domain'],
            sources: ['Google Books'] as WorldBookResult['sources'],
            formats: {
              pdf: sanitizeExternalHttpUrl(v.accessInfo?.pdf?.downloadLink),
              epub: sanitizeExternalHttpUrl(v.accessInfo?.epub?.downloadLink),
            },
            coverUrl: thumb,
            language: resolvePreferredBookLanguageCode(info.language, ctx.lang, info.title),
            downloadCount: 450,
            pageCount: info.pageCount,
            pageCountSource: info.pageCount ? 'catalog-estimate' : undefined,
            publishedYear: parsePublishedYear(info.publishedDate),
            rating: info.averageRating,
            previewUrl: sanitizeExternalHttpUrl(info.previewLink),
            description: info.description,
            publisher: info.publisher,
          };
        })
        .filter(hasWorkingBookLink);
    } catch {
      return [];
    }
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (!q) return [];
    const apiKey = getServerGoogleBooksKey();
    const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';
    const cat = ctx.categoryTerm.trim();
    const explicitLang =
      ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
        ? normalizeWorldLanguageCode(ctx.lang)
        : detectQueryScriptLanguage(q);
    const langParam = explicitLang ? `&langRestrict=${encodeURIComponent(explicitLang)}` : '';
    const hasNonAscii = /[^\x00-\x7F]/.test(q);
    const gbQuery = hasNonAscii
      ? `${q}${cat ? ` ${cat}` : ''}`
      : `intitle:${q}${cat ? ` subject:${cat}` : ''}`;
    const gbUrl = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
      gbQuery
    )}&maxResults=8${langParam}${keyParam}`;

    try {
      const data = await fetchJsonWithTimeout<{ items?: GoogleBooksVolume[] }>(
        gbUrl,
        2200,
        ctx.signal
      );
      return (data.items || [])
        .filter((v) => v.volumeInfo?.title)
        .map((v) => {
          const info = v.volumeInfo!;
          const thumb = sanitizeExternalHttpUrl(
            (info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '').replace(
              /^http:\/\//i,
              'https://'
            )
          );
          const fmts = {
            pdf: sanitizeExternalHttpUrl(v.accessInfo?.pdf?.downloadLink),
            epub: sanitizeExternalHttpUrl(v.accessInfo?.epub?.downloadLink),
          };
          const previewUrl = sanitizeExternalHttpUrl(info.previewLink);
          const langCode = resolvePreferredBookLanguageCode(info.language, ctx.lang, info.title);
          const candidateBook: WorldBookResult | undefined =
            fmts.pdf || fmts.epub
              ? {
                  id: `gb-${v.id}`,
                  title: info.title!,
                  author: info.authors?.join(', ') || 'Google Books Open',
                  subjects: info.categories || ['Public Domain'],
                  sources: ['Google Books'],
                  formats: fmts,
                  coverUrl: thumb,
                  language: langCode,
                  downloadCount: 450,
                  pageCount: info.pageCount,
                  pageCountSource: info.pageCount ? 'catalog-estimate' : undefined,
                  publishedYear: parsePublishedYear(info.publishedDate),
                  rating: info.averageRating,
                  previewUrl,
                  description: info.description,
                  publisher: info.publisher,
                }
              : undefined;
          return {
            id: `gb-${v.id}`,
            title: info.title!,
            author: info.authors?.[0] || 'Google Books',
            category: info.categories?.[0],
            subjects: info.categories || [],
            coverUrl: thumb,
            publishedYear: parsePublishedYear(info.publishedDate),
            source: 'Google Books',
            formats: fmts.pdf || fmts.epub ? fmts : undefined,
            previewUrl,
            language: langCode,
            pageCount: info.pageCount,
            book: candidateBook && hasWorkingBookLink(candidateBook) ? candidateBook : undefined,
            popularity: candidateBook ? 900 : 300,
          };
        });
    } catch {
      return [];
    }
  },
};

/* -------------------------------------------------------------------------- */
/*  Multilingual Wikisource Public Domain Texts Adapter                       */
/* -------------------------------------------------------------------------- */

interface WikisourceSearchResponse {
  query?: {
    search?: Array<{
      pageid: number;
      title: string;
      wordcount?: number;
      snippet?: string;
    }>;
    allpages?: Array<{
      pageid: number;
      title: string;
    }>;
  };
}

const SUPPORTED_WIKISOURCE_SUBDOMAINS = new Set([
  'en', 'hi', 'ur', 'ar', 'fa', 'bn', 'ta', 'te', 'mr', 'gu', 'pa', 'kn', 'ml',
  'or', 'as', 'sa', 'ne', 'fr', 'de', 'es', 'ru', 'pt', 'it', 'zh', 'ja', 'ko',
  'tr', 'uk', 'he', 'el', 'pl', 'nl', 'sv', 'vi', 'id', 'th', 'la', 'fi', 'da',
  'no', 'cs', 'ro', 'hu', 'ca', 'eu', 'gl', 'sr', 'hr', 'sk', 'sl', 'bg', 'hy',
  'ka', 'et', 'lv', 'lt', 'yi', 'eo', 'cy',
]);

function resolveWikisourceSubdomain(lang?: string, query?: string): string {
  const raw =
    lang && lang !== 'all' && lang !== 'auto'
      ? normalizeWorldLanguageCode(lang)
      : detectQueryScriptLanguage(query || '') || 'en';
  const short = raw.split('-')[0].toLowerCase();
  if (SUPPORTED_WIKISOURCE_SUBDOMAINS.has(short)) return short;
  return 'en';
}

function stripSearchHtmlTags(html?: string): string {
  return decodeBasicEntities(cleanWhitespace((html || '').replace(/<[^>]+>/g, ' ')));
}

function buildWikisourceFormats(wikiLang: string, title: string): WorldBookResult['formats'] {
  const slug = encodeURIComponent(title.replace(/ /g, '_'));
  return {
    epub: `https://ws-export.wmcloud.org/?format=epub&lang=${encodeURIComponent(wikiLang)}&page=${slug}`,
    txt: `https://${wikiLang}.wikisource.org/w/api.php?action=query&prop=extracts&explaintext=1&titles=${slug}&format=json&origin=*`,
  };
}

const CORE_MULTILINGUAL_WIKISOURCE_LANGS = ['en', 'hi', 'ur', 'sa'] as const;
const GLOBAL_LITERARY_WIKISOURCE_LANGS = ['ar', 'fr'] as const;

function resolveWikisourceTargets(
  lang?: string,
  query?: string,
  inferredLang?: string
): string[] {
  if (lang && lang !== 'all' && lang !== 'auto') {
    return [resolveWikisourceSubdomain(lang, query)];
  }
  const scriptLang = detectQueryScriptLanguage(query || '');
  if (scriptLang === 'hi') {
    return ['hi', 'sa', 'mr', 'ne', 'en'];
  }
  if (scriptLang === 'ur' || scriptLang === 'ar' || scriptLang === 'fa') {
    return Array.from(new Set([scriptLang, 'ar', 'ur', 'fa', 'en']));
  }
  if (scriptLang === 'bn') {
    return ['bn', 'as', 'en'];
  }
  const shortScript = scriptLang ? scriptLang.split('-')[0].toLowerCase() : '';
  if (shortScript && SUPPORTED_WIKISOURCE_SUBDOMAINS.has(shortScript)) {
    return Array.from(new Set([shortScript, 'en']));
  }
  const shortInferred = inferredLang ? inferredLang.split('-')[0].toLowerCase() : '';
  if (shortInferred && SUPPORTED_WIKISOURCE_SUBDOMAINS.has(shortInferred)) {
    return Array.from(new Set([shortInferred, ...CORE_MULTILINGUAL_WIKISOURCE_LANGS]));
  }
  if ((query || '').trim().length >= 2) {
    return [...CORE_MULTILINGUAL_WIKISOURCE_LANGS, ...GLOBAL_LITERARY_WIKISOURCE_LANGS];
  }
  return [...CORE_MULTILINGUAL_WIKISOURCE_LANGS];
}

async function querySingleWikisourceSubdomain(
  wikiLang: string,
  term: string,
  pageNum: number,
  perLangLimit: number,
  signal?: AbortSignal
): Promise<WorldBookResult[]> {
  const appLang = wikiLang === 'zh' ? 'zh-CN' : wikiLang;

  if (!term && wikiLang !== 'en') {
    const browseUrl = `https://${wikiLang}.wikisource.org/w/api.php?action=query&list=allpages&apnamespace=0&aplimit=${perLangLimit}&format=json&origin=*`;
    const browseData = await fetchJsonWithTimeout<WikisourceSearchResponse>(
      browseUrl,
      5500,
      signal
    );
    return (browseData.query?.allpages || [])
      .filter((item) => item.title && !item.title.includes('/'))
      .map((item) => {
        const wikiSlug = encodeURIComponent(item.title.replace(/ /g, '_'));
        return {
          id: `wikisource-${wikiLang}-${item.pageid}`,
          title: item.title,
          author: 'Wikisource Archive',
          subjects: ['Wikisource', 'Public Domain'],
          sources: ['Wikisource'],
          formats: buildWikisourceFormats(wikiLang, item.title),
          language: appLang,
          downloadCount: 250,
          previewUrl: `https://${wikiLang}.wikisource.org/wiki/${wikiSlug}`,
        };
      });
  }

  const effectiveTerm = term || 'literature history';
  const url = `https://${wikiLang}.wikisource.org/w/api.php?action=query&list=search&srnamespace=0&srsearch=${encodeURIComponent(
    effectiveTerm
  )}&sroffset=${(pageNum - 1) * perLangLimit}&srlimit=${perLangLimit}&format=json&origin=*`;

  const data = await fetchJsonWithTimeout<WikisourceSearchResponse>(url, 5500, signal);
  return (data.query?.search || [])
    .filter((item) => item.title && !item.title.includes('/'))
    .map((item) => {
      const wikiSlug = encodeURIComponent(item.title.replace(/ /g, '_'));
      return {
        id: `wikisource-${wikiLang}-${item.pageid}`,
        title: item.title,
        author: 'Wikisource Archive',
        subjects: ['Wikisource', 'Public Domain'],
        sources: ['Wikisource'],
        formats: buildWikisourceFormats(wikiLang, item.title),
        language: appLang,
        downloadCount: Math.max(120, Math.round((item.wordcount || 500) / 10)),
        previewUrl: `https://${wikiLang}.wikisource.org/wiki/${wikiSlug}`,
        description: stripSearchHtmlTags(item.snippet),
      };
    });
}

export const wikisourceAdapter: DigitalLibraryAdapter = {
  id: 'wikisource',
  sourceName: 'Wikisource',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const q = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const cat = ctx.categoryTerm.trim();
    const targets = resolveWikisourceTargets(ctx.lang, ctx.query, ctx.expansion?.inferredLang);
    const catWords = cat.split(/\s+/).filter(Boolean).slice(0, 3);
    const term = q || (catWords.length > 1 ? catWords.join(' OR ') : cat);
    const perLangLimit = targets.length > 5 ? 8 : targets.length > 1 ? 12 : 18;

    const settled = await Promise.allSettled(
      targets.map((wikiLang) =>
        querySingleWikisourceSubdomain(wikiLang, term, pageNum, perLangLimit, ctx.signal)
      )
    );
    if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const lists = settled.map((r) => (r.status === 'fulfilled' ? r.value : []));
    if (settled.every((r) => r.status === 'rejected')) {
      const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason;
      throw firstErr instanceof Error ? firstErr : new Error('Wikisource unreachable');
    }

    const interleaved: WorldBookResult[] = [];
    const seenIds = new Set<string>();
    const maxLen = Math.max(0, ...lists.map((l) => l.length));
    for (let i = 0; i < maxLen; i++) {
      for (const list of lists) {
        const item = list[i];
        if (!item || seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        interleaved.push(item);
      }
    }
    return interleaved.filter(hasWorkingBookLink);
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (q.length < 2) return [];
    const targets = resolveWikisourceTargets(ctx.lang, q).slice(0, 3);
    const hasNonAscii = /[^\x00-\x7F]/.test(q);
    const srsearch = hasNonAscii ? q : `intitle:${q}`;

    const settled = await Promise.allSettled(
      targets.map(async (wikiLang) => {
        const url = `https://${wikiLang}.wikisource.org/w/api.php?action=query&list=search&srnamespace=0&srsearch=${encodeURIComponent(
          srsearch
        )}&srlimit=4&format=json&origin=*`;
        const data = await fetchJsonWithTimeout<WikisourceSearchResponse>(url, 2400, ctx.signal);
        return (data.query?.search || [])
          .filter((item) => item.title && !item.title.includes('/'))
          .map((item) => {
            const wikiSlug = encodeURIComponent(item.title.replace(/ /g, '_'));
            const appLang = wikiLang === 'zh' ? 'zh-CN' : wikiLang;
            const fmts = buildWikisourceFormats(wikiLang, item.title);
            const previewUrl = `https://${wikiLang}.wikisource.org/wiki/${wikiSlug}`;
            const dlCount = Math.max(120, Math.round((item.wordcount || 500) / 10));
            const bookObj: WorldBookResult = {
              id: `wikisource-${wikiLang}-${item.pageid}`,
              title: item.title,
              author: 'Wikisource Archive',
              subjects: ['Wikisource', 'Public Domain'],
              sources: ['Wikisource'],
              formats: fmts,
              language: appLang,
              downloadCount: dlCount,
              previewUrl,
              description: stripSearchHtmlTags(item.snippet),
            };
            return {
              id: bookObj.id,
              title: item.title,
              author: 'Wikisource Archive',
              category: 'Wikisource · Public Domain',
              subjects: ['Wikisource', 'Public Domain'],
              source: 'Wikisource' as const,
              formats: fmts,
              previewUrl,
              language: appLang,
              book: bookObj,
              popularity: Math.max(100, Math.round((item.wordcount || 400) / 8)),
            };
          });
      })
    );

    const out: UnifiedBookSuggestionCandidate[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled') out.push(...r.value);
    }
    return out;
  },
};
