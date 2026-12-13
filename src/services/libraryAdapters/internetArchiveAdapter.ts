import { findWorldLanguage, normalizeWorldLanguageCode } from '../../data/languages.ts';
import type { WorldBookResult } from '../../types.ts';
import { detectPartialVolumeMarker } from '../searchRelevance.ts';
import {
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

export function mapInternetArchiveDoc(doc: InternetArchiveRawDoc): WorldBookResult {
  const id = doc.identifier;
  const restricted =
    String(doc['access-restricted-item'] || '').toLowerCase() === 'true';
  const fmtList = Array.isArray(doc.format) ? doc.format.map((f) => f.toLowerCase()) : [];
  const hasEpub = !restricted && fmtList.some((f) => f.includes('epub'));
  const hasPdf = !restricted && fmtList.some((f) => f.includes('pdf'));
  const hasTxt = !restricted && fmtList.some((f) => f.includes('txt') || f.includes('text'));

  const authorRaw = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;
  const subjRaw = Array.isArray(doc.subject)
    ? doc.subject
    : doc.subject
    ? [doc.subject]
    : [];
  const langRaw = Array.isArray(doc.language) ? doc.language[0] : doc.language;
  const parsedRating = doc.avg_rating ? Number(doc.avg_rating) : undefined;
  const hasImageCount = Boolean(doc.imagecount && doc.imagecount > 0);
  const volMeta = detectPartialVolumeMarker(doc.title, doc.volume, id);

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
    coverUrl: sanitizeExternalHttpUrl(
      `https://archive.org/services/img/${encodeURIComponent(id)}`
    ),
    language: normalizeWorldLanguageCode(langRaw) || 'en',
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
    volumeInfo: volMeta.volumeLabel,
    isPartialVolume: volMeta.isPartial || undefined,
  };
}

function sanitizeLuceneTerm(raw: string): string {
  return (raw || '').replace(/[()":^{}[\]~*?\\]/g, ' ').replace(/\s+/g, ' ').trim();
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
    const cleanQuery = sanitizeLuceneTerm(ctx.query);
    const cleanCat = sanitizeLuceneTerm(ctx.categoryTerm);
    const langClause = buildArchiveLanguageClause(ctx.lang);
    const fmtClause = `NOT access-restricted-item:true AND (format:(PDF) OR format:("Text PDF") OR format:("Image Container PDF") OR format:(EPUB) OR format:(DjVuTXT))`;

    const parts = [`mediatype:(texts)`];
    if (cleanQuery) {
      parts.push(`(title:(${cleanQuery})^4 OR ${cleanQuery})`);
    }
    if (cleanCat) {
      parts.push(`(${cleanCat})`);
    }
    if (langClause) {
      parts.push(langClause);
    }
    parts.push(fmtClause);
    const qClause = parts.join(' AND ');

    const pageNum = Math.max(1, ctx.page || 1);
    const sortPart = cleanQuery ? '' : '&sort[]=downloads+desc';
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      qClause
    )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=language&fl[]=downloads&fl[]=format&fl[]=year&fl[]=avg_rating&fl[]=imagecount&fl[]=volume&fl[]=access-restricted-item${sortPart}&rows=32&page=${pageNum}&output=json`;

    const data = await fetchJsonWithTimeout<InternetArchiveApiResponse>(url, 4500, ctx.signal);
    return (data.response?.docs || [])
      .filter((d) => d.identifier && d.title && String(d['access-restricted-item'] || '').toLowerCase() !== 'true')
      .map(mapInternetArchiveDoc);
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const cleanQ = sanitizeLuceneTerm(ctx.query);
    if (!cleanQ) return [];
    const cleanCat = sanitizeLuceneTerm(ctx.categoryTerm);
    const langClause = buildArchiveLanguageClause(ctx.lang);
    const parts = [`mediatype:(texts)`, `title:(${cleanQ})`];
    if (cleanCat) parts.push(`(${cleanCat})`);
    if (langClause) parts.push(langClause);
    const iaQ = parts.join(' AND ');

    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      iaQ
    )}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=downloads&fl[]=year&rows=8&page=1&output=json`;

    const data = await fetchJsonWithTimeout<InternetArchiveApiResponse>(url, 2400, ctx.signal);
    return (data.response?.docs || [])
      .filter((d) => d.identifier && d.title)
      .map((d) => {
        const creator = Array.isArray(d.creator) ? d.creator[0] : d.creator;
        const subjs = Array.isArray(d.subject) ? d.subject : d.subject ? [d.subject] : [];
        return {
          id: `ia-${d.identifier}`,
          title: d.title!,
          author: creator || 'Internet Archive',
          category: subjs[0],
          subjects: subjs,
          coverUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
          publishedYear: parsePublishedYear(d.year),
          source: 'Internet Archive',
          iaIdentifier: d.identifier,
          popularity: d.downloads || 100,
        };
      });
  },
};
