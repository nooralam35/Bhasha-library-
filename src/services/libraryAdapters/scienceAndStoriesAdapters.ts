import { detectQueryScriptLanguage, normalizeWorldLanguageCode } from '../../data/languages.ts';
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
import type { DigitalLibraryAdapter, LibraryQueryContext } from './types.ts';

/* -------------------------------------------------------------------------- */
/*  NCBI E-utilities (PMC Open Access) + Europe PMC Biomedical Adapter        */
/* -------------------------------------------------------------------------- */

interface EuropePmcSearchResponse {
  resultList?: {
    result?: Array<{
      id?: string;
      pmcid?: string;
      title?: string;
      authorString?: string;
      pubYear?: string;
      journalTitle?: string;
      isOpenAccess?: string;
      abstractText?: string;
      fullTextUrlList?: {
        fullTextUrl?: Array<{ url?: string; documentStyle?: string; availability?: string }>;
      };
    }>;
  };
}

interface NcbiEsearchResponse {
  esearchresult?: {
    idlist?: string[];
  };
}

interface NcbiPmcSummaryResponse {
  result?: Record<
    string,
    {
      uid?: string;
      title?: string;
      pubdate?: string;
      source?: string;
      authors?: Array<{ name?: string }>;
      articleids?: Array<{ idtype?: string; value?: string }>;
    }
  >;
}

interface NcbiBooksSummaryResponse {
  result?: Record<
    string,
    {
      uid?: string;
      rid?: string;
      rtype?: string;
      title?: string;
      booktitle?: string;
      pubdate?: string;
      publisher?: string;
      publishername?: string;
      authors?: Array<{ name?: string }>;
      articleids?: Array<{ idtype?: string; value?: string }>;
    }
  >;
}

const MEDICAL_OR_SCIENCE_CAT_RE =
  /medical|medicine|anatomy|biology|science|nature|botany|psychology|physics|chemistry|health|senior secondary|undergraduate|postgraduate|research|phd/i;

export const ncbiAdapter: DigitalLibraryAdapter = {
  id: 'ncbi',
  sourceName: 'NCBI / Europe PMC',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const q = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const cat = ctx.categoryTerm.trim();
    const isBioCat = ctx.category === 'All Books' || MEDICAL_OR_SCIENCE_CAT_RE.test(ctx.category);
    if (!q && !isBioCat) return [];

    const pageNum = Math.max(1, ctx.page || 1);
    const catWords = cat.split(/\s+/).filter(Boolean).slice(0, 3);
    const catOrTerm = catWords.length > 1 ? catWords.join(' OR ') : cat;
    const term = q || catOrTerm || 'human anatomy physiology';

    // Query NCBI Bookshelf (db=books), NCBI PMC (db=pmc), and Europe PMC full-text API concurrently
    const ncbiBooksSearchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=books&term=${encodeURIComponent(
      term
    )}&retmode=json&retstart=${(pageNum - 1) * 12}&retmax=12`;

    const ncbiPmcSearchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pmc&term=${encodeURIComponent(
      `${term} AND open access[filter]`
    )}&retmode=json&retstart=${(pageNum - 1) * 14}&retmax=14`;

    const europePmcUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
      `${term} AND OPEN_ACCESS:Y`
    )}&resultType=core&page=${pageNum}&pageSize=14&format=json`;

    const [bookshelfRes, ncbiPmcRes, epmcRes] = await Promise.allSettled([
      (async (): Promise<WorldBookResult[]> => {
        const searchJson = await fetchJsonWithCorsFallback<NcbiEsearchResponse>(
          ncbiBooksSearchUrl,
          4800,
          ctx.signal
        );
        const ids = (searchJson.esearchresult?.idlist || []).filter((id) => /^\d+$/.test(id));
        if (ids.length === 0) return [];
        const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=books&id=${ids.join(
          ','
        )}&retmode=json`;
        const summaryJson = await fetchJsonWithCorsFallback<NcbiBooksSummaryResponse>(
          summaryUrl,
          4800,
          ctx.signal
        );
        const out: WorldBookResult[] = [];
        for (const uid of ids) {
          const item = summaryJson.result?.[uid];
          if (!item) continue;
          const hasPmcIdOnly =
            !item.rid &&
            !item.booktitle &&
            !item.rtype &&
            item.articleids?.some((a) => a.idtype === 'pmcid');
          if (hasPmcIdOnly) continue;

          const rawTitle = item.booktitle || item.title;
          if (!rawTitle) continue;
          const rid = cleanWhitespace(item.rid) || uid;
          out.push({
            id: `ncbi-book-${uid}`,
            title: decodeBasicEntities(cleanWhitespace(rawTitle)),
            author:
              (item.authors || [])
                .map((a) => a.name)
                .filter(Boolean)
                .slice(0, 3)
                .join(', ') || 'NCBI Bookshelf Author',
            subjects: ['NCBI Bookshelf', 'Medical Textbooks', 'National Library of Medicine'],
            sources: ['NCBI / Europe PMC'],
            formats: {
              txt: `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=books&id=${uid}&retmode=xml`,
            },
            language: 'en',
            downloadCount: 380,
            publishedYear: parsePublishedYear(item.pubdate),
            previewUrl: `https://www.ncbi.nlm.nih.gov/books/${encodeURIComponent(rid)}/`,
            publisher: cleanWhitespace(item.publishername || item.publisher) || 'NCBI Bookshelf (NLM)',
          });
        }
        return out;
      })(),
      (async (): Promise<WorldBookResult[]> => {
        const searchJson = await fetchJsonWithCorsFallback<NcbiEsearchResponse>(
          ncbiPmcSearchUrl,
          4800,
          ctx.signal
        );
        const ids = (searchJson.esearchresult?.idlist || []).filter((id) => /^\d+$/.test(id));
        if (ids.length === 0) return [];
        const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pmc&id=${ids.join(
          ','
        )}&retmode=json`;
        const summaryJson = await fetchJsonWithCorsFallback<NcbiPmcSummaryResponse>(
          summaryUrl,
          4800,
          ctx.signal
        );
        const out: WorldBookResult[] = [];
        for (const uid of ids) {
          const item = summaryJson.result?.[uid];
          if (!item?.title) continue;
          const pmcidRaw = item.articleids?.find((a) => a.idtype === 'pmcid')?.value || `PMC${uid}`;
          const pmcid = pmcidRaw.startsWith('PMC') ? pmcidRaw : `PMC${uid}`;
          out.push({
            id: `ncbi-pmc-${uid}`,
            title: decodeBasicEntities(cleanWhitespace(item.title)),
            author:
              (item.authors || [])
                .map((a) => a.name)
                .filter(Boolean)
                .slice(0, 3)
                .join(', ') || 'NCBI PMC Author',
            subjects: ['NCBI Open Access', 'Medical & Life Sciences', item.source || 'PubMed Central'],
            sources: ['NCBI / Europe PMC'],
            formats: {
              txt: `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=${uid}&retmode=xml`,
            },
            language: 'en',
            downloadCount: 320,
            publishedYear: parsePublishedYear(item.pubdate),
            previewUrl: `https://pmc.ncbi.nlm.nih.gov/articles/${encodeURIComponent(pmcid)}/`,
            publisher: item.source || 'National Library of Medicine (NCBI)',
          });
        }
        return out;
      })(),
      (async (): Promise<WorldBookResult[]> => {
        const epmcJson = await fetchJsonWithTimeout<EuropePmcSearchResponse>(
          europePmcUrl,
          5000,
          ctx.signal
        );
        return (epmcJson.resultList?.result || [])
          .filter((r) => r.title && r.pmcid)
          .map((r) => {
            const pmcid = r.pmcid!;
            return {
              id: `epmc-${pmcid}`,
              title: decodeBasicEntities(cleanWhitespace(r.title)),
              author: cleanWhitespace(r.authorString) || 'Europe PMC Open Author',
              subjects: ['Medical & Biomedical', 'Open Access Full Text', r.journalTitle || 'Europe PMC'],
              sources: ['NCBI / Europe PMC'] as WorldBookResult['sources'],
              formats: {
                txt: `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(
                  pmcid
                )}/fullTextXML`,
              },
              language: 'en',
              downloadCount: 300,
              publishedYear: parsePublishedYear(r.pubYear),
              previewUrl: `https://europepmc.org/article/PMC/${encodeURIComponent(pmcid)}`,
              description: r.abstractText
                ? decodeBasicEntities(cleanWhitespace(r.abstractText.replace(/<[^>]+>/g, ' ')))
                : undefined,
              publisher: r.journalTitle || 'Europe PMC',
            };
          });
      })(),
    ]);

    const combined: WorldBookResult[] = [];
    const seenTitles = new Set<string>();
    const pushUnique = (items: WorldBookResult[]) => {
      for (const b of items) {
        const key = b.title.trim().toLowerCase();
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);
        combined.push(b);
      }
    };
    if (bookshelfRes.status === 'fulfilled') pushUnique(bookshelfRes.value);
    if (ncbiPmcRes.status === 'fulfilled') pushUnique(ncbiPmcRes.value);
    if (epmcRes.status === 'fulfilled') pushUnique(epmcRes.value);
    return combined.filter(hasWorkingBookLink);
  },
};

/* -------------------------------------------------------------------------- */
/*  CORE Open Access Research + DOAJ Fulltext PDF Adapter                     */
/* -------------------------------------------------------------------------- */

interface CoreSearchResponse {
  results?: Array<{
    id?: string | number;
    title?: string;
    yearPublished?: number;
    downloadUrl?: string;
    sourceFulltextUrls?: string[];
    authors?: Array<{ name?: string }>;
    language?: { code?: string };
    abstract?: string;
    publisher?: string;
    subjects?: string[];
  }>;
}

interface DoajSearchResponse {
  results?: Array<{
    id?: string;
    bibjson?: {
      title?: string;
      year?: string;
      abstract?: string;
      author?: Array<{ name?: string }>;
      subject?: Array<{ term?: string }>;
      journal?: { title?: string; language?: string[] };
      link?: Array<{ url?: string; type?: string; content_type?: string }>;
    };
  }>;
}

function getServerCoreApiKey(): string {
  if (typeof process === 'undefined' || !process.env) return '';
  return (process.env.CORE_API_KEY || '').trim();
}

export const coreAdapter: DigitalLibraryAdapter = {
  id: 'core',
  sourceName: 'CORE Open',
  supportsEmptyBrowse: false,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const q = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const cat = ctx.categoryTerm.trim();
    const catWords = cat.split(/\s+/).filter(Boolean).slice(0, 3);
    const catOrTerm = catWords.length > 1 ? catWords.join(' OR ') : cat;
    const term = q || catOrTerm;
    if (!term) return [];

    const pageNum = Math.max(1, ctx.page || 1);
    const coreKey = getServerCoreApiKey();

    const tryCore = async (): Promise<WorldBookResult[]> => {
      const coreHeaders: Record<string, string> = {};
      if (coreKey) coreHeaders.Authorization = `Bearer ${coreKey}`;
      const coreUrl = `https://api.core.ac.uk/v3/search/works?q=${encodeURIComponent(
        term
      )}&limit=12&offset=${(pageNum - 1) * 12}`;
      const coreData = await fetchJsonWithTimeout<CoreSearchResponse>(
        coreUrl,
        coreKey ? 5000 : 3500,
        ctx.signal,
        coreHeaders
      );
      return (coreData.results || [])
        .map((r): WorldBookResult | null => {
          const title = cleanWhitespace(r.title);
          const pdfCandidate =
            sanitizeExternalHttpUrl(r.downloadUrl) ||
            (r.sourceFulltextUrls || [])
              .map((u) => sanitizeExternalHttpUrl(u))
              .find((u) => Boolean(u && /\.pdf(\?|$)/i.test(u)));
          if (!title || !pdfCandidate) return null;
          return {
            id: `core-${r.id || title}`,
            title,
            author:
              (r.authors || [])
                .map((a) => a.name)
                .filter(Boolean)
                .slice(0, 3)
                .join(', ') || 'CORE Open Research',
            subjects: r.subjects?.length ? r.subjects.slice(0, 5) : ['Science & Research', 'CORE Open'],
            sources: ['CORE Open'],
            formats: { pdf: pdfCandidate },
            language: normalizeWorldLanguageCode(r.language?.code) || 'en',
            downloadCount: 240,
            publishedYear: r.yearPublished,
            description: r.abstract ? cleanWhitespace(r.abstract) : undefined,
            publisher: r.publisher || 'CORE Open Repository',
          };
        })
        .filter((x): x is WorldBookResult => Boolean(x))
        .filter(hasWorkingBookLink);
    };

    const tryDoaj = async (): Promise<WorldBookResult[]> => {
      const doajUrl = `https://doaj.org/api/search/articles/${encodeURIComponent(
        term
      )}?page=${pageNum}&pageSize=8`;
      const doajData = await fetchJsonWithTimeout<DoajSearchResponse>(doajUrl, 5000, ctx.signal);
      return (doajData.results || [])
        .map((r): WorldBookResult | null => {
          const bib = r.bibjson;
          if (!bib?.title) return null;
          const fulltextLinks = (bib.link || []).filter((l) => l.type === 'fulltext' && l.url);
          const pdfLink =
            fulltextLinks.find(
              (l) =>
                l.content_type?.toLowerCase().includes('pdf') || /\.pdf(\?|$)/i.test(l.url || '')
            )?.url || fulltextLinks[0]?.url;
          const validUrl = sanitizeExternalHttpUrl(pdfLink);
          if (!validUrl) return null;

          const isLikelyPdf =
            /\.pdf(\?|$)/i.test(validUrl) ||
            fulltextLinks.some((l) => l.url === validUrl && l.content_type?.toLowerCase().includes('pdf'));

          return {
            id: `doaj-${r.id || bib.title}`,
            title: decodeBasicEntities(cleanWhitespace(bib.title)),
            author:
              (bib.author || [])
                .map((a) => a.name)
                .filter(Boolean)
                .slice(0, 3)
                .join(', ') || 'DOAJ Open Scholar',
            subjects: (() => {
              const terms = (bib.subject || [])
                .map((s) => s.term)
                .filter((s): s is string => Boolean(s))
                .slice(0, 4);
              return terms.length > 0 ? terms : ['Open Access Research'];
            })(),
            sources: ['CORE Open'],
            formats: isLikelyPdf ? { pdf: validUrl } : { txt: validUrl },
            language: normalizeWorldLanguageCode(bib.journal?.language?.[0]) || 'en',
            downloadCount: 200,
            publishedYear: parsePublishedYear(bib.year),
            previewUrl: validUrl,
            description: bib.abstract ? cleanWhitespace(bib.abstract) : undefined,
            publisher: bib.journal?.title || 'Directory of Open Access Journals',
          };
        })
        .filter((x): x is WorldBookResult => Boolean(x))
        .filter(hasWorkingBookLink);
    };

    const tryHalOpenArchive = async (): Promise<WorldBookResult[]> => {
      interface HalResponse {
        response?: {
          docs?: Array<{
            docid?: string | number;
            title_s?: string[];
            authFullName_s?: string[];
            language_s?: string[];
            publicationDateY_i?: number;
            fileMain_s?: string;
            uri_s?: string;
            abstract_s?: string[];
          }>;
        };
      }
      const start = (pageNum - 1) * 8;
      const halUrl = `https://api.archives-ouvertes.fr/search/?q=${encodeURIComponent(
        term
      )}&fq=submitType_s:file&wt=json&rows=8&start=${start}&fl=docid,title_s,authFullName_s,language_s,publicationDateY_i,fileMain_s,uri_s,abstract_s`;
      const halData = await fetchJsonWithTimeout<HalResponse>(halUrl, 3600, ctx.signal);
      return (halData.response?.docs || [])
        .map((doc): WorldBookResult | null => {
          const title = cleanWhitespace(doc.title_s?.[0]);
          const pdfUrl = sanitizeExternalHttpUrl(doc.fileMain_s);
          if (!title || !pdfUrl) return null;
          return {
            id: `hal-${doc.docid || title}`,
            title,
            author:
              (doc.authFullName_s || []).filter(Boolean).slice(0, 3).join(', ') ||
              'HAL Open Scholar',
            subjects: ['Open Access Research', 'Academic Monographs'],
            sources: ['CORE Open'],
            formats: { pdf: pdfUrl },
            language: normalizeWorldLanguageCode(doc.language_s?.[0]) || 'en',
            downloadCount: 190,
            publishedYear:
              typeof doc.publicationDateY_i === 'number' ? doc.publicationDateY_i : undefined,
            previewUrl: sanitizeExternalHttpUrl(doc.uri_s) || pdfUrl,
            description: doc.abstract_s?.[0] ? cleanWhitespace(doc.abstract_s[0]) : undefined,
            publisher: 'HAL Open Science',
          };
        })
        .filter((x): x is WorldBookResult => Boolean(x))
        .filter(hasWorkingBookLink);
    };

    if (coreKey) {
      try {
        const mapped = await tryCore();
        if (mapped.length > 0) return mapped;
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
      try {
        const doaj = await tryDoaj();
        if (doaj.length > 0) return doaj;
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
      return tryHalOpenArchive();
    }

    const [coreRes, doajRes] = await Promise.allSettled([tryCore(), tryDoaj()]);
    if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const mergedCoreAndDoaj: WorldBookResult[] = [
      ...(coreRes.status === 'fulfilled' ? coreRes.value : []),
      ...(doajRes.status === 'fulfilled' ? doajRes.value : []),
    ];
    if (mergedCoreAndDoaj.length > 0) {
      return mergedCoreAndDoaj;
    }
    try {
      return await tryHalOpenArchive();
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
    }
    if (doajRes.status === 'fulfilled') return doajRes.value;
    if (coreRes.status === 'fulfilled') return coreRes.value;
    throw doajRes.reason;
  },
};

/* -------------------------------------------------------------------------- */
/*  StoryWeaver / Pratham Books Multilingual Children's & Indian Stories      */
/* -------------------------------------------------------------------------- */

interface StoryWeaverSearchResponse {
  data?: Array<{
    id?: number;
    title?: string;
    language?: string;
    slug?: string;
    description?: string;
    readsCount?: number;
    authors?: Array<{ name?: string }>;
    coverImage?: { sizes?: Array<{ url?: string }> };
    downloadLinks?: Array<{ type?: string; href?: string }>;
  }>;
}

const ARCHIVE_LANG_NAME_TO_CODE: Record<string, string> = {
  hindi: 'hin',
  urdu: 'urd',
  sanskrit: 'san',
  bengali: 'ben',
  marathi: 'mar',
  tamil: 'tam',
  telugu: 'tel',
  kannada: 'kan',
  malayalam: 'mal',
  gujarati: 'guj',
  punjabi: 'pan',
  odia: 'ori',
  english: 'eng',
};

export const storyWeaverAdapter: DigitalLibraryAdapter = {
  id: 'storyWeaver',
  sourceName: 'StoryWeaver',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const q = (
      ctx.expansion?.isExpandedEducationQuery ? ctx.expansion.coreQuery : ctx.query
    ).trim();
    const isKidsOrIndian =
      ctx.category === 'All Books' ||
      /kids|children|indian|story|short stories|language|school|junior|primary|middle|class/i.test(
        ctx.category
      ) ||
      Boolean(ctx.expansion?.intentBuckets?.some((b) => b === 'school' || b === 'languages'));
    if (!q && !isKidsOrIndian) return [];

    const pageNum = Math.max(1, ctx.page || 1);
    const detectedLang =
      ctx.lang && ctx.lang !== 'all' && ctx.lang !== 'auto'
        ? normalizeWorldLanguageCode(ctx.lang)
        : ctx.expansion?.inferredLang || detectQueryScriptLanguage(ctx.query);

    // Query Archive's verified downloadable Pratham Books / StoryWeaver PDFs AND StoryWeaver catalog API concurrently
    const safeQ = q.replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
    const archParts = [
      `mediatype:(texts)`,
      `(publisher:("Pratham Books") OR creator:("Pratham Books") OR subject:("StoryWeaver") OR title:(StoryWeaver))`,
      `NOT access-restricted-item:true`,
      `(format:(PDF) OR format:("Text PDF") OR format:("Additional Text PDF") OR format:(EPUB))`,
    ];
    if (safeQ) archParts.push(`(title:(${safeQ})^3 OR ${safeQ})`);

    const archUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      archParts.join(' AND ')
    )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=format&fl[]=year&fl[]=imagecount&sort[]=downloads+desc&rows=20&page=${pageNum}&output=json`;

    const swTerm = q || (detectedLang === 'hi' ? 'Hindi' : detectedLang === 'ur' ? 'Urdu' : 'story');
    const swUrl = `https://storyweaver.org.in/api/v1/books-search?query=${encodeURIComponent(
      swTerm
    )}&per_page=16&page=${pageNum}`;

    const [archRes, swRes] = await Promise.allSettled([
      fetchJsonWithTimeout<{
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
      }>(archUrl, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal),
      fetchJsonWithTimeout<StoryWeaverSearchResponse>(swUrl, 5200, ctx.signal),
    ]);

    const swMetaCoverByTitle = new Map<string, { cover?: string; desc?: string; lang?: string }>();
    const results: WorldBookResult[] = [];

    if (swRes.status === 'fulfilled') {
      for (const item of swRes.value.data || []) {
        const title = cleanWhitespace(item.title);
        if (!title) continue;
        const sizes = item.coverImage?.sizes || [];
        const coverUrl = sanitizeExternalHttpUrl(sizes[sizes.length - 1]?.url || sizes[0]?.url);
        swMetaCoverByTitle.set(title.toLowerCase(), {
          cover: coverUrl,
          desc: item.description ? cleanWhitespace(item.description) : undefined,
          lang: item.language,
        });

        // Include direct StoryWeaver result ONLY if it carries a real direct downloadable URL
        const pdfHref = item.downloadLinks?.find((d) => /pdf/i.test(d.type || ''))?.href;
        const epubHref = item.downloadLinks?.find((d) => /epub/i.test(d.type || ''))?.href;
        const validPdf = sanitizeExternalHttpUrl(pdfHref);
        const validEpub = sanitizeExternalHttpUrl(epubHref);
        if (validPdf || validEpub) {
          results.push({
            id: `sw-${item.id || title}`,
            title,
            author:
              (item.authors || [])
                .map((a) => a.name)
                .filter(Boolean)
                .join(', ') || 'Pratham Books · StoryWeaver',
            subjects: ['Kids Books', 'Indian Languages', 'StoryWeaver'],
            sources: ['StoryWeaver'],
            formats: { pdf: validPdf, epub: validEpub },
            coverUrl,
            language:
              normalizeWorldLanguageCode(
                ARCHIVE_LANG_NAME_TO_CODE[(item.language || '').toLowerCase()] || item.language
              ) || 'en',
            downloadCount: Math.max(200, item.readsCount || 200),
            previewUrl: item.slug
              ? `https://storyweaver.org.in/en/stories/${encodeURIComponent(item.slug)}`
              : undefined,
            description: item.description ? cleanWhitespace(item.description) : undefined,
            publisher: 'Pratham Books · StoryWeaver',
          });
        }
      }
    }

    if (archRes.status === 'fulfilled') {
      for (const d of archRes.value.response?.docs || []) {
        if (!d.identifier || !d.title) continue;
        const id = d.identifier;
        const fmtList = Array.isArray(d.format) ? d.format.map((f) => f.toLowerCase()) : [];
        const hasEpub = fmtList.some((f) => f.includes('epub'));
        const hasTxt = fmtList.some((f) => f.includes('djvutxt') || f === 'text');
        const hasPdf = fmtList.some((f) => f.includes('pdf'));
        const authorRaw = Array.isArray(d.creator) ? d.creator[0] : d.creator;
        const subjRaw = Array.isArray(d.subject) ? d.subject : d.subject ? [d.subject] : [];
        const langRaw = Array.isArray(d.language) ? d.language[0] : d.language;
        const swHint = swMetaCoverByTitle.get(d.title.trim().toLowerCase());

        results.push({
          id: `sw-ia-${id}`,
          title: cleanWhitespace(d.title),
          author: cleanWhitespace(authorRaw) || 'Pratham Books · StoryWeaver',
          subjects: subjRaw.length
            ? subjRaw.slice(0, 5)
            : ['Kids Books', 'StoryWeaver', 'Pratham Books'],
          sources: ['StoryWeaver'],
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
          coverUrl:
            swHint?.cover ||
            sanitizeExternalHttpUrl(`https://archive.org/services/img/${encodeURIComponent(id)}`),
          language: normalizeWorldLanguageCode(langRaw) || 'en',
          downloadCount: Math.max(250, d.downloads || 250),
          iaIdentifier: id,
          pageCount: d.imagecount && d.imagecount > 0 ? d.imagecount : undefined,
          pageCountSource: d.imagecount && d.imagecount > 0 ? 'ia-imagecount' : undefined,
          publishedYear: parsePublishedYear(d.year),
          previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
          description: swHint?.desc,
          publisher: 'Pratham Books · StoryWeaver',
        });
      }
    }

    return results.filter(hasWorkingBookLink);
  },
};
