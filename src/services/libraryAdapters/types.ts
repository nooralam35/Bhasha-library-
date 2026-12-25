import type { QueryCorrectionInfo, WorldBookResult, WorldBookSource } from '../../types.ts';
import type { ExpandedSearchPlan } from '../searchRelevance.ts';

export type ExternalLibraryId =
  | 'gutendex'
  | 'openLibrary'
  | 'internetArchive'
  | 'loc'
  | 'oapen'
  | 'openStax'
  | 'libreTexts'
  | 'ncert'
  | 'arxiv'
  | 'ncbi'
  | 'core'
  | 'standardEbooks'
  | 'googleBooks'
  | 'wikisource'
  | 'storyWeaver'
  | 'wikimediaCommons'
  | 'globalWeb';

export interface LibraryQueryContext {
  query: string;
  category: string;
  categoryTerm: string;
  categoryKeywords: string[];
  expansion?: ExpandedSearchPlan;
  lang?: string;
  page?: number;
  signal?: AbortSignal;
}

export interface UnifiedBookSuggestionCandidate {
  id: string;
  title: string;
  author: string;
  category?: string;
  subjects: string[];
  coverUrl?: string;
  publishedYear?: number;
  source: WorldBookSource;
  iaIdentifier?: string;
  formats?: WorldBookResult['formats'];
  previewUrl?: string;
  language?: string;
  pageCount?: number;
  book?: WorldBookResult;
  popularity: number;
}

export interface UnifiedBookSuggestionItem {
  id: string;
  title: string;
  author: string;
  category?: string;
  coverUrl?: string;
  publishedYear?: number;
  source: string;
  matchType: 'exact' | 'prefix' | 'phrase' | 'partial';
  iaIdentifier?: string;
  formats?: WorldBookResult['formats'];
  previewUrl?: string;
  language?: string;
  pageCount?: number;
  book?: WorldBookResult;
}

export interface DigitalLibraryAdapter {
  readonly id: ExternalLibraryId;
  readonly sourceName: WorldBookSource;
  readonly supportsEmptyBrowse: boolean;
  search: (ctx: LibraryQueryContext) => Promise<WorldBookResult[]>;
  suggest?: (ctx: LibraryQueryContext) => Promise<UnifiedBookSuggestionCandidate[]>;
}

export interface AggregatedSearchPayload {
  results: WorldBookResult[];
  sourceStatus: Record<ExternalLibraryId, 'ok' | 'error'>;
  sourceCounts: Record<ExternalLibraryId, number>;
  queryCorrection?: QueryCorrectionInfo;
}
