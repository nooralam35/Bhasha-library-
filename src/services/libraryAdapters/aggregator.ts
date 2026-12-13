import type { WorldBookResult } from '../../types.ts';
import {
  classifyTitleMatch,
  computeCategoryScore,
  getCategoryMatchKeywords,
  getCategoryUpstreamTerm,
  normalizeSearchText,
} from '../searchRelevance.ts';
import {
  googleBooksAdapter,
  oapenAdapter,
  standardEbooksAdapter,
  wikisourceAdapter,
} from './academicAndCuratedAdapters.ts';
import { arxivAdapter } from './arxivAdapter.ts';
import { gutendexAdapter } from './gutendexAdapter.ts';
import { internetArchiveAdapter } from './internetArchiveAdapter.ts';
import { openLibraryAdapter } from './openLibraryAdapter.ts';
import type {
  AggregatedSearchPayload,
  DigitalLibraryAdapter,
  ExternalLibraryId,
  LibraryQueryContext,
  UnifiedBookSuggestionCandidate,
  UnifiedBookSuggestionItem,
} from './types.ts';

export const DEFAULT_LIBRARY_ADAPTERS: readonly DigitalLibraryAdapter[] = [
  gutendexAdapter,
  standardEbooksAdapter,
  internetArchiveAdapter,
  openLibraryAdapter,
  oapenAdapter,
  arxivAdapter,
  googleBooksAdapter,
  wikisourceAdapter,
];

export class LibraryAdapterRegistry {
  private readonly adapters = new Map<ExternalLibraryId, DigitalLibraryAdapter>();

  constructor(initialAdapters: readonly DigitalLibraryAdapter[] = DEFAULT_LIBRARY_ADAPTERS) {
    for (const adapter of initialAdapters) {
      this.adapters.set(adapter.id, adapter);
    }
  }

  register(adapter: DigitalLibraryAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  list(): DigitalLibraryAdapter[] {
    return Array.from(this.adapters.values());
  }
}

export const defaultLibraryRegistry = new LibraryAdapterRegistry();

function buildQueryContext(
  query: string,
  rawCategory: string,
  signal?: AbortSignal,
  page = 1,
  lang = 'all'
): LibraryQueryContext {
  const category = (rawCategory || 'All Books').trim() || 'All Books';
  return {
    query: (query || '').trim(),
    category,
    categoryTerm: getCategoryUpstreamTerm(category),
    categoryKeywords: getCategoryMatchKeywords(category),
    lang: (lang || 'all').trim() || 'all',
    page: Math.max(1, page),
    signal,
  };
}

export async function aggregateWorldBookSearch(
  query: string,
  rawCategory = 'All Books',
  signal?: AbortSignal,
  adapters: readonly DigitalLibraryAdapter[] = defaultLibraryRegistry.list(),
  page = 1,
  lang = 'all'
): Promise<AggregatedSearchPayload> {
  const ctx = buildQueryContext(query, rawCategory, signal, page, lang);

  const settled = await Promise.allSettled(
    adapters.map((adapter) => adapter.search(ctx))
  );

  const combined: WorldBookResult[] = [];
  const sourceStatus: Record<ExternalLibraryId, 'ok' | 'error'> = {
    gutendex: 'ok',
    openLibrary: 'ok',
    internetArchive: 'ok',
    oapen: 'ok',
    arxiv: 'ok',
    standardEbooks: 'ok',
    googleBooks: 'ok',
    wikisource: 'ok',
  };
  const sourceCounts: Record<ExternalLibraryId, number> = {
    gutendex: 0,
    openLibrary: 0,
    internetArchive: 0,
    oapen: 0,
    arxiv: 0,
    standardEbooks: 0,
    googleBooks: 0,
    wikisource: 0,
  };

  adapters.forEach((adapter, idx) => {
    const res = settled[idx];
    if (res && res.status === 'fulfilled') {
      sourceStatus[adapter.id] = 'ok';
      sourceCounts[adapter.id] = res.value.length;
      combined.push(...res.value);
    } else {
      sourceStatus[adapter.id] = 'error';
      sourceCounts[adapter.id] = 0;
    }
  });

  return {
    results: combined,
    sourceStatus,
    sourceCounts,
  };
}

export function rankSuggestionCandidates(
  candidates: UnifiedBookSuggestionCandidate[],
  query: string,
  category: string
): UnifiedBookSuggestionItem[] {
  const dedup = new Map<
    string,
    UnifiedBookSuggestionCandidate & {
      matchType: 'exact' | 'prefix' | 'phrase' | 'partial';
      score: number;
      catMatch: boolean;
    }
  >();

  for (const cand of candidates) {
    const { matchType: rawMatchType, score: titleScore } = classifyTitleMatch(
      cand.title,
      cand.author,
      query
    );
    if (titleScore <= 0) continue;

    const matchType: UnifiedBookSuggestionItem['matchType'] =
      rawMatchType === 'exact' || rawMatchType === 'prefix' || rawMatchType === 'phrase'
        ? rawMatchType
        : 'partial';

    const catEval = computeCategoryScore(
      { title: cand.title, subjects: cand.subjects },
      category
    );
    const catBonus =
      category && category !== 'All Books'
        ? catEval.matches
          ? 12_000 + catEval.score
          : -9_000
        : 0;
    const popBonus = Math.min(
      400,
      Math.round(Math.log10(1 + Math.max(0, cand.popularity)) * 60)
    );
    const totalScore = titleScore + catBonus + popBonus;

    const key = normalizeSearchText(cand.title).split(' ').slice(0, 8).join(' ');
    const prev = dedup.get(key);
    if (!prev || totalScore > prev.score) {
      dedup.set(key, {
        ...cand,
        matchType,
        score: totalScore,
        catMatch: catEval.matches,
      });
    }
  }

  let ranked = Array.from(dedup.values()).sort((a, b) => b.score - a.score);
  if (category && category !== 'All Books') {
    const catFiltered = ranked.filter((r) => r.catMatch);
    if (catFiltered.length > 0) {
      ranked = catFiltered;
    }
  }

  return ranked.slice(0, 8).map((r) => ({
    id: r.id,
    title: r.title,
    author: r.author,
    category: r.category,
    coverUrl: r.coverUrl,
    publishedYear: r.publishedYear,
    source: r.source === 'Gutendex' ? 'Project Gutenberg' : r.source,
    matchType: r.matchType,
    iaIdentifier: r.iaIdentifier,
  }));
}

export async function aggregateBookTitleSuggestions(
  query: string,
  rawCategory = 'All Books',
  signal?: AbortSignal,
  adapters: readonly DigitalLibraryAdapter[] = defaultLibraryRegistry.list(),
  lang = 'all'
): Promise<UnifiedBookSuggestionItem[]> {
  const ctx = buildQueryContext(query, rawCategory, signal, 1, lang);
  if (ctx.query.length < 2) return [];

  const suggestAdapters = adapters.filter((a) => typeof a.suggest === 'function');
  const settled = await Promise.allSettled(
    suggestAdapters.map((adapter) => adapter.suggest!(ctx))
  );

  const candidates: UnifiedBookSuggestionCandidate[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      candidates.push(...res.value);
    }
  }

  return rankSuggestionCandidates(candidates, ctx.query, ctx.category);
}
