import type { WorldBookResult } from '../../types.ts';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  cleanWhitespace,
  decodeBasicEntities,
  fetchTextWithCorsFallback,
  parsePublishedYear,
  sanitizeExternalHttpUrl,
} from './httpClient.ts';
import type {
  DigitalLibraryAdapter,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
} from './types.ts';

function parseArxivEntries(xml: string): WorldBookResult[] {
  const entries = xml.split('<entry>').slice(1);
  const results: WorldBookResult[] = [];

  for (const entry of entries) {
    const idMatch = entry.match(/<id>([^<]+)<\/id>/);
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
    const publishedMatch = entry.match(/<published>([^<]+)<\/published>/);
    const authorMatches = Array.from(entry.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)).map(
      (m) => decodeBasicEntities(cleanWhitespace(m[1]))
    );
    const categoryMatches = Array.from(entry.matchAll(/<category[^>]*term="([^"]+)"/g)).map(
      (m) => m[1]
    );
    const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
    const commentMatch = entry.match(/<arxiv:comment[^>]*>([\s\S]*?)<\/arxiv:comment>/i);
    if (!idMatch || !titleMatch) continue;

    const rawAbsUrl = sanitizeExternalHttpUrl(cleanWhitespace(idMatch[1]));
    if (!rawAbsUrl) continue;
    const absUrl = rawAbsUrl.replace(/^http:\/\//i, 'https://');
    const pdfUrl = sanitizeExternalHttpUrl(`${absUrl.replace('/abs/', '/pdf/')}.pdf`);
    const cleanTitle = decodeBasicEntities(cleanWhitespace(titleMatch[1]));
    const arxivId = absUrl.split('/abs/').pop() || absUrl.split('/').pop() || cleanTitle;

    let parsedPageCount: number | undefined;
    if (commentMatch) {
      const commentText = decodeBasicEntities(cleanWhitespace(commentMatch[1]));
      const pageMatch = commentText.match(/(\d{1,5})\s*(?:pages?|pp\.?)\b/i);
      if (pageMatch) {
        const count = Number(pageMatch[1]);
        if (Number.isFinite(count) && count > 0 && count <= 50000) {
          parsedPageCount = count;
        }
      }
    }

    results.push({
      id: `arxiv-${arxivId}`,
      title: cleanTitle,
      author: authorMatches.slice(0, 3).join(', ') || 'arXiv Research',
      subjects: Array.from(new Set(['Science & Research', 'arXiv Preprint', ...categoryMatches])).slice(0, 5),
      sources: ['arXiv Open'],
      formats: { pdf: pdfUrl },
      language: 'en',
      downloadCount: 150,
      pageCount: parsedPageCount,
      metadataStatus: parsedPageCount ? 'complete' : 'missing',
      pageCountSource: parsedPageCount ? 'arxiv-comment' : undefined,
      publishedYear: parsePublishedYear(publishedMatch?.[1]),
      previewUrl: absUrl,
      description: summaryMatch
        ? decodeBasicEntities(cleanWhitespace(summaryMatch[1]))
        : undefined,
      authorDetails:
        authorMatches.length > 0 ? `Contributors: ${authorMatches.join(', ')}` : undefined,
    });
  }
  return results;
}

export const arxivAdapter: DigitalLibraryAdapter = {
  id: 'arxiv',
  sourceName: 'arXiv Open',
  supportsEmptyBrowse: false,
  search: async (ctx: LibraryQueryContext): Promise<WorldBookResult[]> => {
    if (!ctx.query.trim() && /junior|primary|class 1|kids/i.test(ctx.category)) {
      return [];
    }
    const isExpanded = Boolean(ctx.expansion?.isExpandedEducationQuery && ctx.expansion.coreQuery);
    const q = (isExpanded ? ctx.expansion!.coreQuery : ctx.query).trim();
    const cat = ctx.categoryTerm.trim();
    const expandedTerm = isExpanded
      ? (ctx.expansion!.expandedQueries[0] || q).replace(/"/g, '').trim()
      : [q, cat].filter(Boolean).join(' ').trim();
    const term = expandedTerm || [q, cat].filter(Boolean).join(' ').trim();
    if (!term) return [];

    const pageNum = Math.max(1, ctx.page || 1);
    const startOffset = (pageNum - 1) * 12;
    const catWords = cat
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3)
      .slice(0, 4);
    const catAllExpr =
      catWords.length > 1 ? `(${catWords.map((w) => `all:${encodeURIComponent(w)}`).join('+OR+')})` : `all:${encodeURIComponent(cat)}`;

    // Avoid polluting non-science/humanities empty-query browses with arXiv preprints
    const arxivUrl = q
      ? `https://export.arxiv.org/api/query?search_query=ti:${encodeURIComponent(
          q
        )}+OR+all:${encodeURIComponent(term)}&start=${startOffset}&max_results=12`
      : `https://export.arxiv.org/api/query?search_query=${catAllExpr}&start=${startOffset}&max_results=10`;

    const xml = await fetchTextWithCorsFallback(arxivUrl, DEFAULT_HTTP_TIMEOUT_MS, ctx.signal);
    return parseArxivEntries(xml);
  },
  suggest: async (ctx: LibraryQueryContext): Promise<UnifiedBookSuggestionCandidate[]> => {
    const q = ctx.query.trim();
    if (q.length < 3) return [];
    const url = `https://export.arxiv.org/api/query?search_query=ti:${encodeURIComponent(
      q
    )}&start=0&max_results=5`;
    const xml = await fetchTextWithCorsFallback(url, 2200, ctx.signal);
    return parseArxivEntries(xml).map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      category: b.subjects[1] || b.subjects[0],
      subjects: b.subjects,
      publishedYear: b.publishedYear,
      source: 'arXiv Open',
      formats: b.formats,
      previewUrl: b.previewUrl,
      language: b.language,
      pageCount: b.pageCount,
      book: b,
      popularity: b.downloadCount,
    }));
  },
};
