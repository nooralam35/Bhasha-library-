import type { WorldBookResult } from '../../types.ts';
import {
  classifyTitleMatch,
  cleanBookSearchInput,
  computeCategoryScore,
  expandStudentSearchQuery,
  extractNormalizedEditionKey,
  extractNormalizedVolumeKey,
  getCategoryMatchKeywords,
  getCategoryUpstreamTerm,
  normalizeAuthorNameForMatch,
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
import { DEFAULT_HTTP_TIMEOUT_MS, filterVerifiedWorkingResults } from './httpClient.ts';
import { internetArchiveAdapter } from './internetArchiveAdapter.ts';
import { locAdapter } from './locAdapter.ts';
import {
  libreTextsAdapter,
  ncertAdapter,
  openStaxAdapter,
} from './openEducationAdapters.ts';
import { openLibraryAdapter } from './openLibraryAdapter.ts';
import {
  coreAdapter,
  ncbiAdapter,
  storyWeaverAdapter,
} from './scienceAndStoriesAdapters.ts';
import { wikimediaCommonsAdapter } from './wikimediaCommonsAdapter.ts';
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
  locAdapter,
  oapenAdapter,
  openStaxAdapter,
  libreTextsAdapter,
  ncertAdapter,
  arxivAdapter,
  ncbiAdapter,
  coreAdapter,
  storyWeaverAdapter,
  googleBooksAdapter,
  wikisourceAdapter,
  wikimediaCommonsAdapter,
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
  const cleaned = cleanBookSearchInput(query);
  const expansion = expandStudentSearchQuery(cleaned, category);
  return {
    query: cleaned,
    category,
    categoryTerm: getCategoryUpstreamTerm(category),
    categoryKeywords: getCategoryMatchKeywords(category),
    expansion,
    lang: (lang || 'all').trim() || 'all',
    page: Math.max(1, page),
    signal,
  };
}

export const REPOSITORY_TIMEOUT_MS = DEFAULT_HTTP_TIMEOUT_MS;

export async function runWithIndependentTimeout<T>(
  task: (isolatedSignal: AbortSignal) => Promise<T>,
  timeoutMs = REPOSITORY_TIMEOUT_MS,
  parentSignal?: AbortSignal
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const controller = new AbortController();
  const effectiveMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(timeoutMs, REPOSITORY_TIMEOUT_MS)
      : REPOSITORY_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('Repository request timed out', 'AbortError'));
    };
    if (controller.signal.aborted) {
      onAbort();
      return;
    }
    controller.signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      controller.abort();
    }, effectiveMs);
  });

  try {
    return await Promise.race([task(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export async function aggregateWorldBookSearch(
  query: string,
  rawCategory = 'All Books',
  signal?: AbortSignal,
  adapters: readonly DigitalLibraryAdapter[] = defaultLibraryRegistry.list(),
  page = 1,
  lang = 'all',
  perAdapterTimeoutMs = REPOSITORY_TIMEOUT_MS,
  onAdapterSettled?: (partial: AggregatedSearchPayload, adapterId: ExternalLibraryId) => void
): Promise<AggregatedSearchPayload> {
  const ctx = buildQueryContext(query, rawCategory, signal, page, lang);

  const combined: WorldBookResult[] = [];
  const sourceStatus: Record<ExternalLibraryId, 'ok' | 'error'> = {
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
  };
  const sourceCounts: Record<ExternalLibraryId, number> = {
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
  };

  await Promise.allSettled(
    adapters.map(async (adapter) => {
      try {
        const rawResults = await runWithIndependentTimeout(
          (isolatedSignal) => adapter.search({ ...ctx, signal: isolatedSignal }),
          perAdapterTimeoutMs,
          signal
        );
        const verified = filterVerifiedWorkingResults(rawResults, ctx.category);
        sourceStatus[adapter.id] = 'ok';
        sourceCounts[adapter.id] = verified.length;
        if (verified.length > 0) {
          combined.push(...verified);
          if (onAdapterSettled && !signal?.aborted) {
            onAdapterSettled(
              {
                results: [...combined],
                sourceStatus: { ...sourceStatus },
                sourceCounts: { ...sourceCounts },
              },
              adapter.id
            );
          }
        }
      } catch {
        sourceStatus[adapter.id] = 'error';
        sourceCounts[adapter.id] = 0;
      }
    })
  );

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
    const isStrongTitleMatch =
      matchType === 'exact' || matchType === 'prefix' || matchType === 'phrase';
    const catBonus =
      category && category !== 'All Books'
        ? catEval.matches
          ? 12_000 + catEval.score
          : isStrongTitleMatch
          ? 0
          : -9_000
        : 0;
    const popBonus = Math.min(
      1_200,
      Math.round(Math.log10(1 + Math.max(0, cand.popularity)) * 180)
    );
    const hasDirectBookOrFile = Boolean(
      cand.book || cand.formats?.pdf || cand.formats?.epub || cand.formats?.txt
    );
    const resolvableBonus = hasDirectBookOrFile
      ? 6_500
      : cand.iaIdentifier
      ? 1_400
      : -3_500;
    const totalScore = titleScore + catBonus + popBonus + resolvableBonus;

    const normTitleKey = normalizeSearchText(cand.title).split(' ').slice(0, 8).join(' ');
    const authDedup = normalizeAuthorNameForMatch(cand.author || '').dedupKey;
    const volKey = extractNormalizedVolumeKey(cand.title, undefined, cand.iaIdentifier);
    const edKey = extractNormalizedEditionKey(cand.title);
    const langKey = (cand.language || 'en').split('-')[0].toLowerCase();
    const key = `${normTitleKey}::${authDedup}::${langKey}${volKey ? `::${volKey}` : ''}${
      edKey ? `::${edKey}` : ''
    }`;
    const prev = dedup.get(key);
    const prevHasBook = Boolean(
      prev?.book || prev?.formats?.pdf || prev?.formats?.epub || prev?.formats?.txt
    );
    if (!prev || (hasDirectBookOrFile && !prevHasBook) || (hasDirectBookOrFile === prevHasBook && totalScore > prev.score)) {
      dedup.set(key, {
        ...cand,
        matchType,
        score: totalScore,
        catMatch: catEval.matches || isStrongTitleMatch,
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

  return ranked.slice(0, 16).map((r) => ({
    id: r.id,
    title: r.title,
    author: r.author,
    category: r.category,
    coverUrl: r.coverUrl,
    publishedYear: r.publishedYear,
    source: r.source === 'Gutendex' ? 'Project Gutenberg' : r.source,
    matchType: r.matchType,
    iaIdentifier: r.iaIdentifier,
    formats: r.formats,
    previewUrl: r.previewUrl,
    language: r.language,
    pageCount: r.pageCount,
    book: r.book,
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
    suggestAdapters.map((adapter) =>
      runWithIndependentTimeout(
        (isolatedSignal) => adapter.suggest!({ ...ctx, signal: isolatedSignal }),
        Math.min(3500, REPOSITORY_TIMEOUT_MS),
        signal
      )
    )
  );

  const candidates: UnifiedBookSuggestionCandidate[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      candidates.push(...res.value);
    }
  }

  return rankSuggestionCandidates(candidates, ctx.query, ctx.category);
}
