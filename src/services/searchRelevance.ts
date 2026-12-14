import { findWorldLanguage, normalizeWorldLanguageCode } from '../data/languages';
import type { WorldBookResult } from '../types';

export interface CategorySearchSpec {
  upstreamQuery: string;
  keywords: string[];
}

export const CATEGORY_SEARCH_CONFIG: Record<string, CategorySearchSpec> = {
  'All Books': { upstreamQuery: '', keywords: [] },
  'Tech & Programming': {
    upstreamQuery: 'programming computer software',
    keywords: [
      'programming',
      'software',
      'computer',
      'coding',
      'code',
      'python',
      'javascript',
      'java',
      'typescript',
      'algorithm',
      'web',
      'linux',
      'database',
      'engineering',
      'tech',
      'developer',
    ],
  },
  'Business & Finance': {
    upstreamQuery: 'business finance economics management',
    keywords: [
      'business',
      'finance',
      'economics',
      'economic',
      'management',
      'marketing',
      'investment',
      'accounting',
      'entrepreneur',
      'leadership',
      'commerce',
      'trade',
      'corporate',
      'startup',
      'wealth',
      'money',
    ],
  },
  Science: {
    upstreamQuery: 'science',
    keywords: [
      'science',
      'scientific',
      'physics',
      'chemistry',
      'biology',
      'astronomy',
      'experiment',
      'research',
      'evolution',
      'laboratory',
      'theory',
      'natural',
    ],
  },
  'World History': {
    upstreamQuery: 'world history',
    keywords: [
      'history',
      'historical',
      'civilization',
      'ancient',
      'medieval',
      'empire',
      'war',
      'revolution',
      'century',
      'dynasty',
      'chronicle',
      'heritage',
      'world',
    ],
  },
  'Classic Fiction': {
    upstreamQuery: 'classic fiction literature',
    keywords: [
      'fiction',
      'novel',
      'classic',
      'literature',
      'tale',
      'tales',
      'story',
      'stories',
      'romance',
      'literary',
      'tragedy',
      'comedy',
    ],
  },
  'Self-Help': {
    upstreamQuery: 'self-help personal development habits',
    keywords: [
      'self-help',
      'self help',
      'habit',
      'habits',
      'productivity',
      'mindset',
      'success',
      'motivation',
      'personal development',
      'conduct of life',
      'wisdom',
      'happiness',
      'improvement',
    ],
  },
  'Adventure & Thrillers': {
    upstreamQuery: 'adventure thriller',
    keywords: [
      'adventure',
      'thriller',
      'expedition',
      'voyage',
      'treasure',
      'sea stories',
      'action',
      'pirate',
      'survival',
      'quest',
      'explorer',
    ],
  },
  'Arts, Cinema & Photography': {
    upstreamQuery: 'art painting cinema photography architecture',
    keywords: [
      'art',
      'arts',
      'painting',
      'cinema',
      'film',
      'photography',
      'sculpture',
      'drawing',
      'design',
      'architecture',
      'museum',
      'aesthetic',
    ],
  },
  'Kids Books': {
    upstreamQuery: 'children fairy tales juvenile',
    keywords: [
      'children',
      'kids',
      'juvenile',
      'fairy tale',
      'fairy tales',
      'fables',
      'nursery',
      'young readers',
      'picture book',
      'boys',
      'girls',
    ],
  },
  'Graphic Novels & Manga': {
    upstreamQuery: 'comic graphic novel manga illustration',
    keywords: [
      'graphic novel',
      'manga',
      'comic',
      'comics',
      'illustrated',
      'cartoon',
      'caricature',
      'storyboard',
    ],
  },
  'Mystery, Crime & Suspense': {
    upstreamQuery: 'mystery detective crime suspense',
    keywords: [
      'mystery',
      'detective',
      'crime',
      'suspense',
      'murder',
      'sherlock',
      'holmes',
      'clue',
      'investigation',
      'noir',
    ],
  },
  'Exam Preparation': {
    upstreamQuery: 'exam study guide textbook practice test',
    keywords: [
      'exam',
      'examination',
      'test',
      'preparation',
      'study guide',
      'workbook',
      'competitive',
      'quiz',
      'syllabus',
      'handbook',
      'review',
    ],
  },
  'Sci-Fi & Fantasy': {
    upstreamQuery: 'science fiction fantasy',
    keywords: [
      'science fiction',
      'sci-fi',
      'fantasy',
      'magic',
      'space',
      'mars',
      'time machine',
      'utopia',
      'dystopia',
      'dragon',
      'alien',
      'wizard',
      'future',
    ],
  },
  'World Maps & Atlases': {
    upstreamQuery: 'atlas maps geography cartography',
    keywords: [
      'atlas',
      'map',
      'maps',
      'geography',
      'cartography',
      'gazetteer',
      'topography',
      'globe',
      'continents',
    ],
  },
  'Medical Textbooks': {
    upstreamQuery: 'medical medicine anatomy physiology',
    keywords: [
      'medical',
      'medicine',
      'anatomy',
      'physiology',
      'pathology',
      'clinical',
      'surgery',
      'pharmacology',
      'nursing',
      'health',
      'disease',
      'doctor',
      'therapy',
    ],
  },
  'Spirituality & Religion': {
    upstreamQuery: 'religion theology spirituality scripture',
    keywords: [
      'religion',
      'spirituality',
      'spiritual',
      'theology',
      'quran',
      'islam',
      'islamic',
      'bible',
      'hindu',
      'buddhism',
      'prayer',
      'dua',
      'hadith',
      'god',
      'allah',
      'sacred',
      'faith',
      'devotion',
    ],
  },
  'School Textbooks': {
    upstreamQuery: 'textbook primer school reader lessons',
    keywords: [
      'textbook',
      'school',
      'primer',
      'lessons',
      'elementary',
      'grammar',
      'arithmetic',
      'reader',
      'education',
      'workbook',
      'student',
    ],
  },
  'Travel Guides': {
    upstreamQuery: 'travel guide journey voyage',
    keywords: [
      'travel',
      'guide',
      'journey',
      'voyage',
      'tour',
      'description and travel',
      'expedition',
      'itinerary',
      'tourism',
      'pilgrimage',
    ],
  },
  Philosophy: {
    upstreamQuery: 'philosophy ethics logic metaphysics',
    keywords: [
      'philosophy',
      'philosophical',
      'ethics',
      'logic',
      'metaphysics',
      'stoic',
      'plato',
      'aristotle',
      'kant',
      'reason',
      'epistemology',
      'moral',
    ],
  },
  'Biography & Memoirs': {
    upstreamQuery: 'biography autobiography memoirs life',
    keywords: [
      'biography',
      'autobiography',
      'memoir',
      'memoirs',
      'life of',
      'letters',
      'diary',
      'diaries',
      'reminiscences',
      'portrait',
    ],
  },
  Psychology: {
    upstreamQuery: 'psychology mind behavior psychoanalysis',
    keywords: [
      'psychology',
      'psychological',
      'mind',
      'mental',
      'behavior',
      'cognitive',
      'psychoanalysis',
      'freud',
      'consciousness',
      'emotion',
      'memory',
    ],
  },
  Poetry: {
    upstreamQuery: 'poetry poems verse sonnet',
    keywords: [
      'poetry',
      'poems',
      'poem',
      'verse',
      'verses',
      'sonnet',
      'ballad',
      'lyrical',
      'anthology',
      'poetic',
      'ode',
    ],
  },
  'Drama & Theatre': {
    upstreamQuery: 'drama plays theatre tragedy comedy',
    keywords: [
      'drama',
      'play',
      'plays',
      'theatre',
      'theater',
      'tragedy',
      'comedy',
      'shakespeare',
      'stage',
      'act ',
    ],
  },
  'Indian Literature': {
    upstreamQuery: 'india indian sanskrit hindi bengali literature',
    keywords: [
      'india',
      'indian',
      'sanskrit',
      'hindi',
      'urdu',
      'bengali',
      'tagore',
      'gita',
      'upanishad',
      'ramayana',
      'mahabharata',
      'panchatantra',
      'premchand',
    ],
  },
  'World Mythology': {
    upstreamQuery: 'mythology legends folklore myths',
    keywords: [
      'mythology',
      'myth',
      'myths',
      'legend',
      'legends',
      'folklore',
      'folk tale',
      'gods',
      'heroes',
      'norse',
      'greek',
      'epic',
    ],
  },
  'Physics & Astronomy': {
    upstreamQuery: 'physics astronomy astrophysics mechanics relativity',
    keywords: [
      'physics',
      'astronomy',
      'astrophysics',
      'mechanics',
      'quantum',
      'relativity',
      'optics',
      'thermodynamics',
      'electromagnetism',
      'cosmos',
      'stars',
      'gravity',
    ],
  },
  Mathematics: {
    upstreamQuery: 'mathematics algebra calculus geometry',
    keywords: [
      'mathematics',
      'mathematical',
      'math',
      'algebra',
      'calculus',
      'geometry',
      'trigonometry',
      'arithmetic',
      'theorem',
      'statistics',
      'probability',
      'equation',
    ],
  },
  'Computer Science & AI': {
    upstreamQuery: 'computer science artificial intelligence algorithms',
    keywords: [
      'computer science',
      'artificial intelligence',
      'machine learning',
      'neural network',
      'algorithm',
      'algorithms',
      'data structure',
      'compiler',
      'automata',
      'computing',
      'deep learning',
      'nlp',
    ],
  },
  'Law & Constitution': {
    upstreamQuery: 'law constitution jurisprudence legal',
    keywords: [
      'law',
      'laws',
      'constitution',
      'constitutional',
      'legal',
      'jurisprudence',
      'statute',
      'justice',
      'court',
      'rights',
      'treaty',
      'legislation',
    ],
  },
  'Political Science': {
    upstreamQuery: 'political science government democracy politics',
    keywords: [
      'political',
      'politics',
      'government',
      'democracy',
      'state',
      'republic',
      'policy',
      'parliament',
      'diplomacy',
      'governance',
      'liberty',
    ],
  },
  Sociology: {
    upstreamQuery: 'sociology society culture anthropology',
    keywords: [
      'sociology',
      'social',
      'society',
      'anthropology',
      'culture',
      'community',
      'civilization',
      'demography',
      'class',
      'customs',
    ],
  },
  'Music & Performing Arts': {
    upstreamQuery: 'music opera symphony harmony instruments',
    keywords: [
      'music',
      'musical',
      'opera',
      'symphony',
      'harmony',
      'song',
      'songs',
      'dance',
      'piano',
      'violin',
      'composer',
      'performing',
    ],
  },
  'Horror & Gothic': {
    upstreamQuery: 'horror gothic ghost supernatural',
    keywords: [
      'horror',
      'gothic',
      'ghost',
      'supernatural',
      'dracula',
      'frankenstein',
      'vampire',
      'haunted',
      'terror',
      'macabre',
      'occult',
    ],
  },
  Romance: {
    upstreamQuery: 'romance love courtship novel',
    keywords: [
      'romance',
      'love',
      'courtship',
      'marriage',
      'heart',
      'passion',
      'bride',
      'affection',
    ],
  },
  'Short Stories': {
    upstreamQuery: 'short stories tales collection',
    keywords: [
      'short story',
      'short stories',
      'tales',
      'sketches',
      'anthology',
      'novella',
      'collected stories',
    ],
  },
  'Essays & Rhetoric': {
    upstreamQuery: 'essays rhetoric speeches discourse',
    keywords: [
      'essay',
      'essays',
      'rhetoric',
      'speeches',
      'discourse',
      'oratory',
      'addresses',
      'prose',
      'criticism',
    ],
  },
  'Nature & Ecology': {
    upstreamQuery: 'nature ecology wildlife natural history',
    keywords: [
      'nature',
      'ecology',
      'natural history',
      'wildlife',
      'forest',
      'birds',
      'animals',
      'environment',
      'climate',
      'earth',
    ],
  },
  'Agriculture & Botany': {
    upstreamQuery: 'agriculture botany plants farming',
    keywords: [
      'agriculture',
      'agricultural',
      'botany',
      'botanical',
      'plant',
      'plants',
      'farming',
      'crop',
      'crops',
      'soil',
      'horticulture',
      'flora',
      'garden',
    ],
  },
  'Reference & Dictionaries': {
    upstreamQuery: 'dictionary encyclopedia glossary lexicon',
    keywords: [
      'dictionary',
      'encyclopedia',
      'encyclopaedia',
      'glossary',
      'lexicon',
      'thesaurus',
      'reference',
      'grammar',
      'manual',
      'compendium',
      'index',
    ],
  },
};

export function getCategoryUpstreamTerm(category: string): string {
  if (!category || category === 'All Books') return '';
  const spec = CATEGORY_SEARCH_CONFIG[category];
  if (spec) return spec.upstreamQuery;
  return category.replace(/&/g, '').replace(/\s+/g, ' ').trim();
}

export function getCategoryMatchKeywords(category: string): string[] {
  if (!category || category === 'All Books') return [];
  const spec = CATEGORY_SEARCH_CONFIG[category];
  if (spec && spec.keywords.length > 0) return spec.keywords;
  return category
    .toLowerCase()
    .replace(/&/g, ' ')
    .split(/[\s,/]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
}

export function normalizeSearchText(text: string): string {
  return (text || '')
    .normalize('NFKC')
    .replace(/[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+/g, (latinToken) =>
      latinToken.normalize('NFD').replace(/\p{M}+/gu, '')
    )
    .toLowerCase()
    .replace(/['’`ʻ]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripSubtitlePart(title: string): string {
  return (title || '').split(/[:(\[]/)[0].trim();
}

function stripLeadingArticle(normTitle: string): string {
  return normTitle.replace(/^(the|a|an|al|el|la|le|les)\s+/i, '').trim();
}

export type TitleMatchType = 'exact' | 'prefix' | 'phrase' | 'tokens' | 'partial' | 'none';

export function classifyTitleMatch(
  title: string,
  author: string,
  query: string
): { matchType: TitleMatchType; score: number } {
  const nq = normalizeSearchText(query);
  if (!nq) return { matchType: 'none', score: 0 };

  const nt = normalizeSearchText(title);
  const ntNoArticle = stripLeadingArticle(nt);
  const nqNoArticle = stripLeadingArticle(nq);
  const nMain = normalizeSearchText(stripSubtitlePart(title));
  const nMainNoArticle = stripLeadingArticle(nMain);

  const isDerivative =
    /\b(adaptation|summary|study guide|workbook|companion|cliff\s?notes|comic)\b/i.test(title) &&
    !/\b(adaptation|summary|study guide|workbook|companion|cliff\s?notes|comic)\b/i.test(query);

  // Tier 5: Exact title matches (full title, main title before subtitle, or sans leading article)
  if (
    nt === nq ||
    (nqNoArticle.length >= 2 && ntNoArticle === nqNoArticle) ||
    (!isDerivative &&
      (nMain === nq || (nqNoArticle.length >= 2 && nMainNoArticle === nqNoArticle)))
  ) {
    const exactBonus = nt === nq ? 100_000 : nMain === nq ? 96_000 : 92_000;
    const bloatPenalty = Math.min(800, Math.max(0, nt.length - nq.length) * 6);
    return { matchType: 'exact', score: exactBonus - bloatPenalty };
  }

  // Tier 4: Title starts cleanly with query prefix
  if (
    nt.startsWith(`${nq} `) ||
    nt.startsWith(nq) ||
    nMain.startsWith(`${nq} `) ||
    (nqNoArticle.length >= 2 &&
      (ntNoArticle.startsWith(`${nqNoArticle} `) || ntNoArticle.startsWith(nqNoArticle)))
  ) {
    const lenPenalty = Math.min(1200, Math.max(0, nt.length - nq.length) * 8);
    return { matchType: 'prefix', score: 68_000 - lenPenalty };
  }

  // Tier 3: Exact query phrase appears inside title
  const phraseIdx = nt.indexOf(nq);
  if (phraseIdx >= 0) {
    return {
      matchType: 'phrase',
      score: 42_000 - Math.min(3000, phraseIdx * 45) - Math.min(800, nt.length * 4),
    };
  }

  // Tier 2 & 1: Token coverage across title and author
  const rawTokens = nq.split(' ').filter(Boolean);
  const qTokens =
    rawTokens.filter((t) => t.length >= 2).length > 0
      ? rawTokens.filter((t) => t.length >= 2)
      : rawTokens;

  if (qTokens.length === 0) return { matchType: 'none', score: 0 };

  const titleWords = nt.split(' ').filter(Boolean);
  let matchedWordTokens = 0;
  let matchedPrefixTokens = 0;

  for (const qt of qTokens) {
    if (titleWords.includes(qt)) {
      matchedWordTokens++;
      matchedPrefixTokens++;
    } else if (titleWords.some((tw) => tw.startsWith(qt)) || nt.includes(qt)) {
      matchedPrefixTokens++;
    }
  }

  if (matchedPrefixTokens === qTokens.length) {
    return {
      matchType: 'tokens',
      score: 22_000 + matchedWordTokens * 900 - Math.min(800, nt.length * 3),
    };
  }

  const na = normalizeSearchText(author);
  const authorPhrase = na.includes(nq);
  const authorTokenHits = qTokens.filter((qt) => na.includes(qt)).length;

  if (matchedPrefixTokens > 0 || authorPhrase || authorTokenHits > 0) {
    const titleRatio = matchedPrefixTokens / qTokens.length;
    const authorBonus = authorPhrase ? 6_000 : (authorTokenHits / qTokens.length) * 3_500;
    return {
      matchType: 'partial',
      score: Math.round(titleRatio * 12_000 + matchedWordTokens * 600 + authorBonus),
    };
  }

  return { matchType: 'none', score: 0 };
}

export function computeCategoryScore(
  book: { title?: string; subjects?: string[]; description?: string },
  category: string
): { matches: boolean; score: number } {
  if (!category || category === 'All Books') {
    return { matches: true, score: 0 };
  }

  const keywords = getCategoryMatchKeywords(category);
  if (keywords.length === 0) return { matches: true, score: 0 };

  const subjectsText = normalizeSearchText((book.subjects || []).join(' '));
  const titleText = normalizeSearchText(book.title || '');
  const descText = normalizeSearchText((book.description || '').slice(0, 400));

  let subjectHits = 0;
  let titleHits = 0;
  let descHits = 0;

  for (const rawKw of keywords) {
    const kw = normalizeSearchText(rawKw);
    if (!kw) continue;
    const escapedKw = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matcher =
      kw.length <= 4 ? new RegExp(`(?:^|\\s)${escapedKw}(?:\\s|$)`, 'u') : null;
    const inSubj = matcher ? matcher.test(subjectsText) : subjectsText.includes(kw);
    const inTitle = matcher ? matcher.test(titleText) : titleText.includes(kw);
    const inDesc = matcher ? matcher.test(descText) : descText.includes(kw);
    if (inSubj) subjectHits++;
    if (inTitle) titleHits++;
    if (inDesc) descHits++;
  }

  const matches = subjectHits > 0 || titleHits > 0 || descHits >= 2;
  if (!matches) {
    return { matches: false, score: -8_000 };
  }

  const score = Math.min(24_000, subjectHits * 7_500 + titleHits * 6_500 + descHits * 2_000);
  return { matches: true, score };
}

const EXPLICIT_MULTI_VOLUME_COMPLETE_RE =
  /\b(?:complete\s+in\s+(?:one|1)|all\s+\d+\s+volumes?|volumes?\s+1\s*[-–&to]+\s*\d+|vols?\.?\s*i+\s*[-–&]\s*(?:ii|iii|iv)|single[- ]volume)\b/i;

const PARTIAL_VOLUME_RE =
  /\b(?:vol(?:ume)?|v|pt|part|tome|bk|book)\s*\.?\s*(?:i{1,3}|iv|vi{0,3}|\d{1,2})\b/i;

export function detectPartialVolumeMarker(
  title?: string,
  volume?: string | string[] | number,
  iaId?: string,
  query = ''
): { isPartial: boolean; volumeLabel?: string } {
  const qNorm = (query || '').toLowerCase();
  const queryWantsVolume = PARTIAL_VOLUME_RE.test(qNorm);

  const rawVol = Array.isArray(volume) ? volume[0] : volume !== undefined ? String(volume) : '';
  const cleanVol = rawVol.trim();
  if (cleanVol) {
    const isCompleteRange =
      EXPLICIT_MULTI_VOLUME_COMPLETE_RE.test(cleanVol) ||
      /^\d+\s*[-–]\s*\d+$/.test(cleanVol) ||
      /^all$/i.test(cleanVol);
    if (!isCompleteRange && (/^(?:\d{1,2}|i{1,3}|iv|vi{0,3})$/i.test(cleanVol) || PARTIAL_VOLUME_RE.test(cleanVol))) {
      return {
        isPartial: !queryWantsVolume,
        volumeLabel: cleanVol,
      };
    }
  }

  const rawTitle = (title || '').trim();
  if (rawTitle && !EXPLICIT_MULTI_VOLUME_COMPLETE_RE.test(rawTitle)) {
    const titleMatch = rawTitle.match(PARTIAL_VOLUME_RE);
    if (titleMatch) {
      return {
        isPartial: !queryWantsVolume,
        volumeLabel: titleMatch[0],
      };
    }
  }

  const cleanIa = (iaId || '').trim();
  if (cleanIa) {
    const iaVolMatch = cleanIa.match(/(?:^|[_-])(?:vol|pt|part|v)[._-]?(\d{1,2}|i{1,3}|iv)(?:$|[_-])/i);
    if (iaVolMatch) {
      return {
        isPartial: !queryWantsVolume,
        volumeLabel: `Vol. ${iaVolMatch[1]}`,
      };
    }
  }

  return { isPartial: false };
}

export function isPartialVolumeBook(
  book: Pick<WorldBookResult, 'title' | 'volumeInfo' | 'isPartialVolume' | 'iaIdentifier'>,
  query = ''
): boolean {
  if (book.isPartialVolume) {
    const qWantsVol = PARTIAL_VOLUME_RE.test((query || '').toLowerCase());
    return !qWantsVol;
  }
  return detectPartialVolumeMarker(book.title, book.volumeInfo, book.iaIdentifier, query).isPartial;
}

export function isWeakExternalPdfUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.includes('books.google.') || host.includes('googleusercontent.com');
  } catch {
    return false;
  }
}

export function scorePdfEditionQuality(book: WorldBookResult, query = ''): number {
  const hasPdf = Boolean(book.formats?.pdf);
  const hasIa = Boolean(book.iaIdentifier);
  if (!hasPdf && !hasIa) return -50_000;

  let score = hasPdf ? 4_000 : 1_500;
  if (isWeakExternalPdfUrl(book.formats?.pdf)) {
    score -= 8_000;
  }
  if (isPartialVolumeBook(book, query)) {
    score -= 12_000;
  } else {
    score += 10_000;
  }

  if (book.iaIdentifier && /^bwb_/i.test(book.iaIdentifier)) {
    score -= 2_500;
  }

  if (book.pageCountSource === 'pdf-header' || book.pageCountSource === 'pdfjs' || book.pageCountSource === 'pdf-bytes') {
    score += 1_500;
  } else if (book.pageCountSource === 'ia-imagecount' || book.pageCountSource === 'ia-metadata') {
    score += 1_000;
  }

  if (typeof book.pageCount === 'number' && book.pageCount > 0) {
    score += Math.min(1_500, book.pageCount);
  }

  return score;
}

export function scoreWorldBookRelevance(
  book: WorldBookResult,
  query: string,
  category: string
): number {
  const { score: titleScore } = classifyTitleMatch(book.title, book.author, query);
  const { score: categoryScore } = computeCategoryScore(book, category);
  const isStreamable = Boolean(
    book.formats.pdf || book.formats.epub || book.formats.txt || book.iaIdentifier
  );
  const formatScore =
    (isStreamable ? 900 : 0) +
    (book.formats.pdf && !isWeakExternalPdfUrl(book.formats.pdf) ? 350 : book.formats.pdf ? 50 : 0) +
    (book.formats.epub ? 250 : 0) +
    (book.formats.txt ? 120 : 0);
  const partialPenalty = isPartialVolumeBook(book, query) ? -4_500 : 0;
  const popularityScore = Math.min(
    500,
    Math.round(Math.log10(1 + Math.max(0, book.downloadCount)) * 75)
  );
  const sourceCountBonus = Math.min(400, (book.sources?.length || 1) * 120);

  return titleScore + categoryScore + formatScore + partialPenalty + sourceCountBonus + popularityScore;
}

export type BookSearchScope = 'all' | 'title' | 'author' | 'language';

export interface FilterableBookFields {
  title?: string;
  author?: string;
  language?: string;
  category?: string;
  subjects?: string[];
  chapterTitles?: string[];
}

export function buildLanguageSearchTerms(languageCode?: string | null): string {
  const raw = (languageCode || '').trim();
  if (!raw) return 'en english';
  const normalized = normalizeWorldLanguageCode(raw);
  const meta = findWorldLanguage(normalized);
  const parts = new Set<string>([raw, normalized]);
  if (meta) {
    parts.add(meta.code);
    parts.add(meta.name);
    parts.add(meta.label);
    parts.add(meta.shortLabel);
  }
  return Array.from(parts).filter(Boolean).join(' ');
}

function textMatchesNormalizedTokens(haystack: string, nq: string, qTokens: string[]): boolean {
  if (!haystack) return false;
  if (haystack.includes(nq)) return true;
  return qTokens.length > 0 && qTokens.every((t) => haystack.includes(t));
}

export function matchesBookFilterQuery(
  item: FilterableBookFields,
  query: string,
  scope: BookSearchScope = 'all'
): boolean {
  const nq = normalizeSearchText(query);
  if (!nq) return true;
  const qTokens = nq.split(/\s+/).filter(Boolean);
  if (qTokens.length === 0) return true;

  if (scope === 'title') {
    return textMatchesNormalizedTokens(normalizeSearchText(item.title || ''), nq, qTokens);
  }
  if (scope === 'author') {
    return textMatchesNormalizedTokens(normalizeSearchText(item.author || ''), nq, qTokens);
  }
  if (scope === 'language') {
    return textMatchesNormalizedTokens(
      normalizeSearchText(buildLanguageSearchTerms(item.language)),
      nq,
      qTokens
    );
  }

  const combined = normalizeSearchText(
    [
      item.title || '',
      item.author || '',
      buildLanguageSearchTerms(item.language),
      item.category || '',
      ...(item.subjects || []),
      ...(item.chapterTitles || []),
    ].join(' ')
  );
  return textMatchesNormalizedTokens(combined, nq, qTokens);
}
