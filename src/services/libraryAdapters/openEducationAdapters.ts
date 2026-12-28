import { normalizeWorldLanguageCode } from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  cleanWhitespace,
  decodeBasicEntities,
  fetchJsonWithCorsFallback,
  fetchJsonWithTimeout,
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
/*  OpenStax Open Textbooks Adapter (Peer-Reviewed College & K-12 PDFs)       */
/* -------------------------------------------------------------------------- */

interface OpenStaxCmsBook {
  id: number;
  title?: string;
  meta?: {
    slug?: string;
    html_url?: string;
    first_published_at?: string;
    locale?: string;
  };
  cover_url?: string;
  pdf_url?: string;
  high_resolution_pdf_url?: string;
  webview_rex_link?: string;
  publish_date?: string;
  description?: string;
  book_subjects?: Array<{ subject_name?: string }>;
  authors?: Array<{ value?: { name?: string } }>;
}

const OPENSTAX_CATALOG_TTL_MS = 15 * 60 * 1000;
let openStaxCache: { timestamp: number; books: WorldBookResult[] } | null = null;
let openStaxInFlight: Promise<WorldBookResult[]> | null = null;

function mapOpenStaxItem(item: OpenStaxCmsBook): WorldBookResult | null {
  const title = cleanWhitespace(item.title);
  const pdfUrl = sanitizeExternalHttpUrl(item.high_resolution_pdf_url || item.pdf_url);
  if (!title || !pdfUrl) return null;

  const authors = (item.authors || [])
    .map((a) => cleanWhitespace(a.value?.name))
    .filter(Boolean)
    .slice(0, 3);
  const subjects = (item.book_subjects || [])
    .map((s) => cleanWhitespace(s.subject_name))
    .filter(Boolean);

  return {
    id: `openstax-${item.meta?.slug || item.id}`,
    title,
    author: authors.join(', ') || 'OpenStax · Rice University',
    subjects: subjects.length ? ['OpenStax Textbook', ...subjects].slice(0, 5) : ['OpenStax Textbook', 'School Textbooks'],
    sources: ['OpenStax'],
    formats: { pdf: pdfUrl },
    coverUrl: sanitizeExternalHttpUrl(item.cover_url),
    language: normalizeWorldLanguageCode(item.meta?.locale) || 'en',
    downloadCount: 2500,
    publishedYear: parsePublishedYear(item.publish_date || item.meta?.first_published_at),
    previewUrl: sanitizeExternalHttpUrl(item.webview_rex_link || item.meta?.html_url),
    description: item.description
      ? decodeBasicEntities(cleanWhitespace(item.description.replace(/<[^>]+>/g, ' ')))
      : undefined,
    publisher: 'OpenStax · Rice University',
  };
}

async function getOpenStaxCatalog(signal?: AbortSignal): Promise<WorldBookResult[]> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (openStaxCache && Date.now() - openStaxCache.timestamp < OPENSTAX_CATALOG_TTL_MS) {
    return openStaxCache.books;
  }
  if (!openStaxInFlight) {
    const url =
      'https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=title,slug,book_subjects,high_resolution_pdf_url,pdf_url,webview_rex_link,cover_url,authors,publish_date,description&limit=130';
    openStaxInFlight = fetchJsonWithCorsFallback<{ items?: OpenStaxCmsBook[] }>(
      url,
      DEFAULT_HTTP_TIMEOUT_MS
    )
      .then((data) => {
        const mapped = (data.items || [])
          .map(mapOpenStaxItem)
          .filter((b): b is WorldBookResult => Boolean(b))
          .filter(hasWorkingBookLink);
        if (mapped.length > 0) {
          openStaxCache = { timestamp: Date.now(), books: mapped };
        }
        return mapped;
      })
      .finally(() => {
        openStaxInFlight = null;
      });
  }
  if (!signal) {
    return openStaxInFlight;
  }
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([openStaxInFlight, abortPromise]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

const OPENSTAX_STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'to',
  'in',
  'on',
  'for',
  'and',
  'or',
  'by',
  'with',
  'from',
  'introduction',
]);

function filterOpenStaxBooks(books: WorldBookResult[], ctx: LibraryQueryContext): WorldBookResult[] {
  const isExpanded = Boolean(ctx.expansion?.isExpandedEducationQuery && ctx.expansion.coreQuery);
  const q = (isExpanded ? ctx.expansion!.coreQuery : ctx.query).trim().toLowerCase();
  const catKeywords = (ctx.categoryKeywords || []).map((k) => k.toLowerCase());
  const expandedTerms = isExpanded
    ? (ctx.expansion!.expandedTerms || []).map((k) => k.toLowerCase())
    : [];
  const targetLang =
    ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
      ? normalizeWorldLanguageCode(ctx.lang).split('-')[0]
      : '';

  const rawTokens = q.split(/\s+/).filter(Boolean);
  const sigTokens = rawTokens.filter((t) => t.length >= 2 && !OPENSTAX_STOPWORDS.has(t));
  const queryTokens = sigTokens.length > 0 ? sigTokens : rawTokens;

  const scored = books
    .filter((b) => {
      if (targetLang && b.language.split('-')[0] !== targetLang) return false;
      return true;
    })
    .map((b) => {
      const titleLower = b.title.toLowerCase();
      const hay = `${b.title} ${b.author} ${b.subjects.join(' ')} ${b.description || ''}`.toLowerCase();
      let score = 0;
      if (q) {
        if (titleLower.includes(q)) score += 160;
        const titleHits = queryTokens.filter((t) => titleLower.includes(t)).length;
        const hits = queryTokens.filter((t) => hay.includes(t)).length;
        const expandedHits = expandedTerms.filter((t) => hay.includes(t)).length;
        if (hits === 0 && expandedHits === 0) return { book: b, score: -1 };
        if (!isExpanded && sigTokens.length >= 2 && titleHits === 0 && hits < Math.ceil(queryTokens.length * 0.6)) {
          return { book: b, score: -1 };
        }
        score += titleHits * 40 + hits * 20 + expandedHits * 12;
      } else if (catKeywords.length > 0) {
        const catHits = catKeywords.filter((k) => hay.includes(k)).length;
        if (catHits === 0) return { book: b, score: -1 };
        score += catHits * 15;
      } else {
        score = 10;
      }
      return { book: b, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score);

  const pageNum = Math.max(1, ctx.page || 1);
  const perPage = 14;
  const start = (pageNum - 1) * perPage;
  return scored.slice(start, start + perPage).map((e) => e.book);
}

export const openStaxAdapter: DigitalLibraryAdapter = {
  id: 'openStax',
  sourceName: 'OpenStax',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const catalog = await getOpenStaxCatalog(ctx.signal);
    return filterOpenStaxBooks(catalog, ctx);
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (q.length < 2) return [];
    const catalog = await getOpenStaxCatalog(ctx.signal);
    return filterOpenStaxBooks(catalog, ctx)
      .slice(0, 6)
      .map((b) => ({
        id: b.id,
        title: b.title,
        author: b.author,
        category: b.subjects[1] || 'OpenStax Textbook',
        subjects: b.subjects,
        coverUrl: b.coverUrl,
        publishedYear: b.publishedYear,
        source: 'OpenStax',
        formats: b.formats,
        previewUrl: b.previewUrl,
        language: b.language,
        pageCount: b.pageCount,
        book: b,
        popularity: b.downloadCount,
      }));
  },
};

/* -------------------------------------------------------------------------- */
/*  LibreTexts Open Textbook Commons Adapter (4,000+ Direct PDF Textbooks)    */
/* -------------------------------------------------------------------------- */

interface LibreTextsCommonsBook {
  bookID?: string;
  title?: string;
  author?: string;
  affiliation?: string;
  subject?: string;
  library?: string;
  summary?: string;
  thumbnail?: string;
  lastUpdated?: string;
  links?: {
    online?: string;
    pdf?: string;
  };
}

export const libreTextsAdapter: DigitalLibraryAdapter = {
  id: 'libreTexts',
  sourceName: 'LibreTexts',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const pageNum = Math.max(1, ctx.page || 1);
    const q = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const targetLang =
      ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
        ? normalizeWorldLanguageCode(ctx.lang).split('-')[0]
        : '';
    if ((targetLang && targetLang !== 'en') || (q && /[^\x00-\x7F]/.test(q))) {
      return [];
    }
    const cat = ctx.categoryTerm.trim().split(/\s+/)[0] || '';
    const searchParam = q || cat || 'textbook';

    const url = `https://commons.libretexts.org/api/v1/commons/catalog?search=${encodeURIComponent(
      searchParam
    )}&limit=16&page=${pageNum}`;
    const data = await fetchJsonWithCorsFallback<{ books?: LibreTextsCommonsBook[] }>(
      url,
      DEFAULT_HTTP_TIMEOUT_MS,
      ctx.signal
    );

    return (data.books || [])
      .map((b): WorldBookResult | null => {
        const title = cleanWhitespace(b.title);
        const pdfUrl = sanitizeExternalHttpUrl(
          b.links?.pdf ||
            (b.bookID ? `https://downloads.libretexts.org/api/v1/download/${encodeURIComponent(b.bookID)}/pdf` : undefined)
        );
        if (!title || !pdfUrl) return null;

        return {
          id: `libretexts-${b.bookID || title}`,
          title,
          author: cleanWhitespace(b.author) || cleanWhitespace(b.affiliation) || 'LibreTexts Commons',
          subjects: [b.subject, b.library ? `LibreTexts ${b.library}` : '', 'Open Textbook'].filter(
            Boolean
          ) as string[],
          sources: ['LibreTexts'],
          formats: { pdf: pdfUrl },
          coverUrl: sanitizeExternalHttpUrl(b.thumbnail),
          language: 'en',
          downloadCount: 900,
          publishedYear: parsePublishedYear(b.lastUpdated),
          previewUrl: sanitizeExternalHttpUrl(b.links?.online),
          description: b.summary ? decodeBasicEntities(cleanWhitespace(b.summary)) : undefined,
          publisher: cleanWhitespace(b.affiliation) || 'LibreTexts',
        };
      })
      .filter((b): b is WorldBookResult => Boolean(b))
      .filter(hasWorkingBookLink);
  },
};

/* -------------------------------------------------------------------------- */
/*  NCERT / e-PG Pathshala Indian School & Exam Textbooks Adapter             */
/* -------------------------------------------------------------------------- */

function sanitizeLucene(raw: string): string {
  return (raw || '').replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export const ncertAdapter: DigitalLibraryAdapter = {
  id: 'ncert',
  sourceName: 'NCERT Books',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const rawCore = ctx.expansion?.isExpandedEducationQuery
      ? ctx.expansion.coreQuery
      : ctx.query;
    const cleanQ = sanitizeLucene(rawCore);
    const catLower = ctx.category.toLowerCase();
    const isEducationCategory =
      ctx.category === 'All Books' ||
      catLower.includes('school') ||
      catLower.includes('exam') ||
      catLower.includes('junior') ||
      catLower.includes('primary') ||
      catLower.includes('middle') ||
      catLower.includes('senior') ||
      catLower.includes('secondary') ||
      catLower.includes('class') ||
      catLower.includes('undergraduate') ||
      catLower.includes('postgraduate') ||
      catLower.includes('competitive') ||
      catLower.includes('research') ||
      catLower.includes('indian') ||
      catLower.includes('math') ||
      catLower.includes('physics') ||
      catLower.includes('science') ||
      catLower.includes('history') ||
      catLower.includes('computer') ||
      catLower.includes('law') ||
      catLower.includes('political') ||
      catLower.includes('sociology');

    if (!cleanQ && !isEducationCategory) return [];

    const catKeywords = (ctx.categoryKeywords || [])
      .map((k) => sanitizeLucene(k))
      .filter(Boolean)
      .slice(0, 6)
      .map((k) => (/\s/.test(k) ? `"${k}"` : k));

    const parts = [
      `mediatype:(texts)`,
      `(collection:(ncert) OR title:(NCERT) OR subject:(NCERT) OR creator:(NCERT) OR collection:(epgpathshala) OR creator:(IGNOU))`,
      `NOT access-restricted-item:true`,
      `(format:(PDF) OR format:("Text PDF") OR format:("Additional Text PDF") OR format:(EPUB))`,
    ];

    const isBroadEducationTier =
      ctx.category === 'School Textbooks' ||
      ctx.category === 'Exam Preparation' ||
      ctx.category === 'Junior & Primary (Class 1–5)' ||
      ctx.category === 'Middle & High School (Class 6–10)' ||
      ctx.category === 'Senior Secondary (Class 11–12)' ||
      ctx.category === 'Undergraduate & Postgraduate' ||
      ctx.category === 'Competitive Exams & GK';

    if (cleanQ) {
      parts.push(`(title:(${cleanQ})^4 OR ${cleanQ})`);
    } else if (catKeywords.length > 0 && !isBroadEducationTier) {
      parts.push(`(${catKeywords.join(' OR ')})`);
    }

    if (ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto') {
      const short = normalizeWorldLanguageCode(ctx.lang).split('-')[0];
      if (short === 'hi') parts.push(`(language:(hin) OR language:(hindi) OR language:(Hindi))`);
      else if (short === 'ur') parts.push(`(language:(urd) OR language:(urdu) OR language:(Urdu))`);
      else if (short === 'en') parts.push(`(language:(eng) OR language:(english) OR language:(English))`);
    }

    const pageNum = Math.max(1, ctx.page || 1);
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      parts.join(' AND ')
    )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=format&fl[]=year&fl[]=imagecount&sort[]=downloads+desc&rows=16&page=${pageNum}&output=json`;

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
    }>(url, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal);

    return (data.response?.docs || [])
      .filter((d): d is Required<Pick<typeof d, 'identifier' | 'title'>> & typeof d =>
        Boolean(d.identifier && d.title)
      )
      .map((d) => {
        const id = d.identifier;
        const fmtList = Array.isArray(d.format) ? d.format.map((f) => f.toLowerCase()) : [];
        const hasEpub = fmtList.some((f) => f.includes('epub'));
        const hasTxt = fmtList.some((f) => f.includes('djvutxt') || f === 'text');
        const hasPdf = fmtList.some((f) => f.includes('pdf'));
        const authorRaw = Array.isArray(d.creator) ? d.creator[0] : d.creator;
        const subjRaw = Array.isArray(d.subject) ? d.subject : d.subject ? [d.subject] : [];
        const langRaw = Array.isArray(d.language) ? d.language[0] : d.language;
        return {
          id: `ncert-${id}`,
          title: cleanWhitespace(d.title),
          author: cleanWhitespace(authorRaw) || 'NCERT / e-PG Pathshala',
          subjects: subjRaw.length ? subjRaw.slice(0, 5) : ['NCERT', 'School Textbooks', 'India'],
          sources: ['NCERT Books'] as WorldBookResult['sources'],
          formats: {
            pdf: hasPdf
              ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`
              : undefined,
            epub: hasEpub
              ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.epub`
              : undefined,
            txt: hasTxt
              ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}_djvu.txt`
              : undefined,
          },
          coverUrl: sanitizeExternalHttpUrl(`https://archive.org/services/img/${encodeURIComponent(id)}`),
          language: normalizeWorldLanguageCode(langRaw) || 'en',
          downloadCount: Math.max(300, d.downloads || 300),
          iaIdentifier: id,
          pageCount: d.imagecount && d.imagecount > 0 ? d.imagecount : undefined,
          pageCountSource: d.imagecount && d.imagecount > 0 ? 'ia-imagecount' : undefined,
          publishedYear: parsePublishedYear(d.year),
          previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
          publisher: 'NCERT / e-PG Pathshala',
        };
      })
      .filter(hasWorkingBookLink);
  },
};
