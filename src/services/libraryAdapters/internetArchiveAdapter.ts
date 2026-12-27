import {
  findWorldLanguage,
  normalizeWorldLanguageCode,
  resolvePreferredBookLanguageCode,
} from '../../data/languages.ts';
import type { BookFormatKind, WorldBookResult } from '../../types.ts';
import {
  detectPartialVolumeMarker,
  extractEditionLabel,
  formatVolumeBadgeLabel,
  parseBookSearchQuery,
} from '../searchRelevance.ts';
import {
  cleanWhitespace,
  fetchJsonWithTimeout,
  parsePublishedYear,
  sanitizeExternalHttpUrl,
} from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

interface InternetArchiveRawDoc {
  identifier: string;
  title?: string;
  creator?: string | string[];
  subject?: string | string[];
  language?: string | string[];
  publisher?: string | string[];
  description?: string | string[];
  licenseurl?: string;
  rights?: string | string[];
  downloads?: number;
  format?: string[];
  year?: string | number;
  avg_rating?: string | number;
  imagecount?: number;
  volume?: string | string[] | number;
  'access-restricted-item'?: string | boolean;
}

interface InternetArchiveApiResponse {
  response?: {
    docs?: InternetArchiveRawDoc[];
  };
}

export function mapInternetArchiveDoc(
  doc: InternetArchiveRawDoc,
  preferredLang?: string
): WorldBookResult {
  const id = doc.identifier;
  const restricted =
    String(doc['access-restricted-item'] || '').toLowerCase() === 'true';
  const fmtList = Array.isArray(doc.format) ? doc.format.map((f) => f.toLowerCase()) : [];
  const hasImageCount = Boolean(doc.imagecount && doc.imagecount > 0);
  const hasScanFormat = fmtList.some(
    (f) => f.includes('djvu') || f.includes('jp2') || f.includes('scandata') || f.includes('abbyy')
  );
  const hasOcrTextFormat = fmtList.some(
    (f) =>
      f.includes('text pdf') ||
      f.includes('searchable pdf') ||
      f.includes('djvutxt') ||
      f.includes('abbyy') ||
      f.includes('hocr') ||
      f === 'text'
  );
  const hasEpub = !restricted && fmtList.some((f) => f.includes('epub'));
  const hasPdf = !restricted && (fmtList.some((f) => f.includes('pdf')) || hasImageCount || hasScanFormat);
  const hasTxt = !restricted && fmtList.some((f) => f.includes('txt') || f.includes('text'));

  const isScannedBook = hasImageCount || hasScanFormat || fmtList.some((f) => f.includes('image container pdf'));
  const hasSearchableText = Boolean(!restricted && (hasOcrTextFormat || hasTxt || hasEpub));
  const availableFormats: BookFormatKind[] = [];
  if (hasPdf) {
    availableFormats.push('pdf');
    if (isScannedBook) availableFormats.push('scanned_pdf');
    if (hasSearchableText) availableFormats.push('searchable_pdf');
  }
  if (hasEpub) availableFormats.push('epub');
  if (hasTxt) availableFormats.push('txt');

  const authorRaw = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;
  const publisherRaw = Array.isArray(doc.publisher) ? doc.publisher[0] : doc.publisher;
  const descRaw = Array.isArray(doc.description) ? doc.description.join(' ') : doc.description;
  const rightsRaw = Array.isArray(doc.rights) ? doc.rights[0] : doc.rights;
  const subjRaw = Array.isArray(doc.subject)
    ? doc.subject
    : doc.subject
    ? [doc.subject]
    : [];
  const parsedRating = doc.avg_rating ? Number(doc.avg_rating) : undefined;
  const volMeta = detectPartialVolumeMarker(doc.title, doc.volume, id);
  const formattedVol = formatVolumeBadgeLabel(volMeta.volumeLabel, doc.title, id);
  const ocrTextUrl =
    !restricted && (hasTxt || hasOcrTextFormat)
      ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}_djvu.txt`
      : undefined;
  const licenseStr = (doc.licenseurl || rightsRaw || '').trim();
  const isOpenLicense = Boolean(licenseStr && /creativecommons|cc-by|open/i.test(licenseStr));

  return {
    id: `ia-${id}`,
    title: doc.title || id,
    author: authorRaw || 'Internet Archive',
    subjects: subjRaw.slice(0, 6),
    sources: ['Internet Archive'],
    formats: {
      epub: hasEpub
        ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.epub`
        : undefined,
      pdf: hasPdf
        ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`
        : undefined,
      txt: hasTxt
        ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}_djvu.txt`
        : undefined,
    },
    availableFormats,
    scanInfo: {
      isScanned: isScannedBook,
      hasSearchableText,
      ocrAvailable: hasOcrTextFormat || hasTxt,
      ocrSource: hasOcrTextFormat || hasTxt ? 'Internet Archive OCR' : undefined,
      ocrTextUrl,
    },
    accessInfo: restricted
      ? {
          accessType: 'borrow_or_paid',
          licenseLabel: 'Controlled Lending · Internet Archive',
          isDownloadable: false,
          copyrightNote: 'Restricted lending item — preview only on Internet Archive.',
          legalAccessUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
        }
      : {
          accessType: isOpenLicense ? 'open_license' : 'free_open',
          licenseLabel: isOpenLicense ? 'Open License · Internet Archive' : 'Public Domain / Open Access',
          isDownloadable: Boolean(hasPdf || hasEpub || hasTxt),
          copyrightNote: rightsRaw ? cleanWhitespace(rightsRaw).slice(0, 220) : undefined,
          legalAccessUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
        },
    coverUrl: sanitizeExternalHttpUrl(
      `https://archive.org/services/img/${encodeURIComponent(id)}`
    ),
    language: resolvePreferredBookLanguageCode(doc.language, preferredLang, doc.title),
    downloadCount: doc.downloads || 0,
    iaIdentifier: id,
    pageCount: hasImageCount ? doc.imagecount : undefined,
    pageCountSource: hasImageCount ? 'ia-imagecount' : undefined,
    publishedYear: parsePublishedYear(doc.year),
    rating:
      parsedRating && !Number.isNaN(parsedRating)
        ? Math.round(parsedRating * 10) / 10
        : undefined,
    previewUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
    description: descRaw ? cleanWhitespace(descRaw.replace(/<[^>]+>/g, ' ')).slice(0, 700) : undefined,
    publisher: publisherRaw ? cleanWhitespace(publisherRaw).slice(0, 120) : undefined,
    edition: extractEditionLabel(doc.title),
    volumeInfo: formattedVol,
    isPartialVolume: volMeta.isPartial || undefined,
  };
}

function sanitizeLuceneTerm(raw: string): string {
  return (raw || '').replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

const IA_STOPWORDS = new Set([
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
]);

function buildArchiveTitleClause(
  rawQuery: string,
  ctx?: LibraryQueryContext
): {
  strictClause: string;
  broadClause: string;
  wantsArchiveNoise: boolean;
} {
  const expansion = ctx?.expansion;
  if (expansion?.isExpandedEducationQuery && expansion.coreQuery) {
    const safeCore = sanitizeLuceneTerm(expansion.coreQuery);
    const wantsArchiveNoise = /\b(?:cia|cbfc|censor|reading room|dtic|nasa)\b/i.test(safeCore);
    const coreTokens = safeCore
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !IA_STOPWORDS.has(w.toLowerCase()));

    const clauses: string[] = [];
    if (safeCore) {
      clauses.push(`title:("${safeCore}")^14`);
      clauses.push(`subject:("${safeCore}")^10`);
    }
    if (coreTokens.length >= 2) {
      clauses.push(`(${coreTokens.map((t) => `title:(${t})`).join(' AND ')})^8`);
      clauses.push(`(${coreTokens.map((t) => `subject:(${t})`).join(' AND ')})^6`);
    } else if (coreTokens.length === 1) {
      clauses.push(`title:(${coreTokens[0]})^8`);
      clauses.push(`subject:(${coreTokens[0]})^6`);
    }

    for (const variant of expansion.expandedQueries.slice(0, 3)) {
      const safeVar = sanitizeLuceneTerm(variant);
      if (!safeVar || safeVar.toLowerCase() === safeCore.toLowerCase()) continue;
      clauses.push(`title:("${safeVar}")^6`);
      clauses.push(`subject:("${safeVar}")^4`);
    }

    const eduTag =
      expansion.gradeLevel && expansion.gradeLevel <= 12
        ? `(subject:(textbook OR NCERT OR school OR "grade ${expansion.gradeLevel}") OR title:(NCERT OR textbook OR class))`
        : `(subject:(textbook OR curriculum OR university OR lecture OR handbook) OR title:(textbook OR introduction OR handbook))`;

    const strictClause = `((${clauses.join(' OR ')}) AND (${eduTag} OR ${clauses[0] || `(${safeCore})`}))`;
    const broadClause = `(${clauses.join(' OR ')})`;
    return { strictClause, broadClause, wantsArchiveNoise };
  }

  const parsed = parseBookSearchQuery(rawQuery);
  const safeTitle = sanitizeLuceneTerm(parsed.titleQuery || parsed.cleaned);
  const safeAuthor = sanitizeLuceneTerm(parsed.authorQuery);
  const safeFull = sanitizeLuceneTerm(parsed.cleaned);
  const wantsArchiveNoise = /\b(?:cia|cbfc|censor|reading room|dtic|nasa)\b/i.test(safeFull);

  if (!safeTitle) {
    return { strictClause: '', broadClause: '', wantsArchiveNoise };
  }

  const allWords = safeTitle.split(/\s+/).filter(Boolean);
  const sigWords = allWords.filter((w) => w.length >= 2 && !IA_STOPWORDS.has(w.toLowerCase()));
  const titleTokens = sigWords.length > 0 ? sigWords : allWords;

  let strictClause: string;
  if (titleTokens.length >= 2) {
    const allInTitle = titleTokens.map((w) => `title:(${w})`).join(' AND ');
    const allInCreator = titleTokens.map((w) => `creator:(${w})`).join(' AND ');
    strictClause = `(title:("${safeTitle}")^16 OR (${allInTitle})^8 OR creator:("${safeTitle}")^8 OR (${allInCreator})^6)`;
  } else {
    strictClause = `(title:(${titleTokens[0]})^8 OR creator:(${titleTokens[0]})^6)`;
  }

  // Add ASCII-folded fallback for accented European/Turkish/Vietnamese titles (e.g. "Les Misérables")
  const foldedTitle = safeTitle.normalize('NFD').replace(/\p{M}+/gu, '');
  if (
    foldedTitle &&
    foldedTitle !== safeTitle &&
    /[a-zA-Z]{2,}/.test(foldedTitle)
  ) {
    const foldedTokens = foldedTitle
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !IA_STOPWORDS.has(w.toLowerCase()));
    const asciiClause =
      foldedTokens.length >= 2
        ? `title:("${foldedTitle}")^12 OR (${foldedTokens.map((w) => `title:(${w})`).join(' AND ')})^6`
        : `title:("${foldedTitle}")^10`;
    strictClause = `(${strictClause} OR ${asciiClause})`;
  }

  if (safeAuthor) {
    strictClause = `((${strictClause} AND ${safeAuthor})^12 OR ${strictClause})`;
  }

  const broadClause = `(title:(${safeFull})^4 OR creator:(${safeFull})^4 OR ${safeFull})`;
  return { strictClause, broadClause, wantsArchiveNoise };
}

function buildArchiveCategoryOrClause(ctx: LibraryQueryContext): string {
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const kw of ctx.categoryKeywords || []) {
    const clean = sanitizeLuceneTerm(kw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(/\s/.test(clean) ? `"${clean}"` : clean);
    if (candidates.length >= 6) break;
  }
  const fallbackWords = sanitizeLuceneTerm(ctx.categoryTerm).split(/\s+/).filter(Boolean);
  for (const w of fallbackWords) {
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(w);
    if (candidates.length >= 8) break;
  }
  if (candidates.length === 0) return '';
  if (candidates.length === 1) return candidates[0];
  return `(${candidates.join(' OR ')})`;
}

function buildArchiveLanguageClause(lang?: string): string {
  if (!lang || lang === 'all' || lang === 'auto') return '';
  const norm = normalizeWorldLanguageCode(lang);
  const short = norm.split('-')[0];
  const meta = findWorldLanguage(norm);
  const tokens = Array.from(
    new Set(
      [meta?.ocrLang, meta?.name?.replace(/\s*\(.*\)$/, ''), short, norm].filter(
        (t): t is string => Boolean(t && !/\s/.test(t))
      )
    )
  );
  if (tokens.length === 0) return '';
  return `language:(${tokens.join(' OR ')})`;
}

export const internetArchiveAdapter: DigitalLibraryAdapter = {
  id: 'internetArchive',
  sourceName: 'Internet Archive',
  supportsEmptyBrowse: true,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    const { strictClause, broadClause, wantsArchiveNoise } = buildArchiveTitleClause(ctx.query, ctx);
    const catClause = ctx.expansion?.isExpandedEducationQuery ? '' : buildArchiveCategoryOrClause(ctx);
    const langClause = buildArchiveLanguageClause(ctx.lang);
    const noiseFilter = wantsArchiveNoise
      ? ''
      : ` AND NOT collection:(cia_reading_room) AND NOT creator:("Central Board of Film Certification")`;
    const fmtClause = `NOT access-restricted-item:true${noiseFilter} AND (format:(PDF) OR format:("Text PDF") OR format:("Image Container PDF") OR format:(EPUB) OR format:(DjVuTXT) OR format:(DjVu) OR format:("Single Page Processed JP2 ZIP") OR format:(Scandata))`;
    const pageNum = Math.max(1, ctx.page || 1);

    const buildUrl = (queryClause: string, rows = 36) => {
      const parts = [`mediatype:(texts)`];
      if (queryClause) parts.push(queryClause);
      if (catClause) parts.push(catClause);
      if (langClause) parts.push(langClause);
      parts.push(fmtClause);
      return `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
        parts.join(' AND ')
      )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=publisher&fl[]=description&fl[]=licenseurl&fl[]=rights&fl[]=downloads&fl[]=format&fl[]=year&fl[]=avg_rating&fl[]=imagecount&fl[]=volume&fl[]=access-restricted-item&sort[]=downloads+desc&rows=${rows}&page=${pageNum}&output=json`;
    };

    const primaryData = await fetchJsonWithTimeout<InternetArchiveApiResponse>(
      buildUrl(strictClause, strictClause ? 64 : 36),
      6000,
      ctx.signal
    );
    const primaryDocs = (primaryData.response?.docs || []).filter(
      (d) =>
        d.identifier &&
        d.title &&
        String(d['access-restricted-item'] || '').toLowerCase() !== 'true'
    );

    if (strictClause && broadClause && primaryDocs.length < 12 && pageNum === 1) {
      const cleanRawQ = sanitizeLuceneTerm(ctx.query);
      const ocrTextClause =
        cleanRawQ && cleanRawQ.length >= 3
          ? `(${broadClause} OR creator:(${cleanRawQ})^4 OR text:("${cleanRawQ}")^3)`
          : broadClause;
      try {
        const fallbackData = await fetchJsonWithTimeout<InternetArchiveApiResponse>(
          buildUrl(ocrTextClause, 30),
          3500,
          ctx.signal
        );
        const seen = new Set(primaryDocs.map((d) => d.identifier));
        for (const doc of fallbackData.response?.docs || []) {
          if (
            doc.identifier &&
            doc.title &&
            !seen.has(doc.identifier) &&
            String(doc['access-restricted-item'] || '').toLowerCase() !== 'true'
          ) {
            seen.add(doc.identifier);
            primaryDocs.push(doc);
          }
        }
      } catch {
        // Keep primary matches if fallback times out
      }
    }

    return primaryDocs.map((doc) => mapInternetArchiveDoc(doc, ctx.lang));
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const { strictClause, wantsArchiveNoise } = buildArchiveTitleClause(ctx.query);
    if (!strictClause) return [];
    const catClause = buildArchiveCategoryOrClause(ctx);
    const langClause = buildArchiveLanguageClause(ctx.lang);
    const parts = [
      `mediatype:(texts)`,
      strictClause,
      `NOT access-restricted-item:true`,
    ];
    if (!wantsArchiveNoise) {
      parts.push(`NOT collection:(cia_reading_room)`);
      parts.push(`NOT creator:("Central Board of Film Certification")`);
    }
    if (catClause) parts.push(catClause);
    if (langClause) parts.push(langClause);
    const iaQ = parts.join(' AND ');

    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      iaQ
    )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=format&fl[]=year&fl[]=imagecount&fl[]=volume&fl[]=access-restricted-item&sort[]=downloads+desc&rows=10&page=1&output=json`;

    const data = await fetchJsonWithTimeout<InternetArchiveApiResponse>(url, 2600, ctx.signal);
    return (data.response?.docs || [])
      .filter(
        (d) =>
          d.identifier &&
          d.title &&
          String(d['access-restricted-item'] || '').toLowerCase() !== 'true'
      )
      .map((d) => {
        const mapped = mapInternetArchiveDoc(d, ctx.lang);
        return {
          id: mapped.id,
          title: mapped.title,
          author: mapped.author,
          category: mapped.subjects[0],
          subjects: mapped.subjects,
          coverUrl: mapped.coverUrl,
          publishedYear: mapped.publishedYear,
          source: 'Internet Archive',
          iaIdentifier: mapped.iaIdentifier,
          formats: mapped.formats,
          previewUrl: mapped.previewUrl,
          language: mapped.language,
          pageCount: mapped.pageCount,
          book: mapped.formats.pdf || mapped.formats.epub || mapped.formats.txt ? mapped : undefined,
          popularity: mapped.downloadCount || 100,
        };
      });
  },
};
