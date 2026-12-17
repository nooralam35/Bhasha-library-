import { findWorldLanguage, normalizeWorldLanguageCode, WORLD_LANGUAGES } from '../data/languages.ts';
import type { WorldBookResult } from '../types.ts';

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
      'financial',
      'economics',
      'economic',
      'management',
      'marketing',
      'investment',
      'investing',
      'accounting',
      'entrepreneur',
      'leadership',
      'commerce',
      'trade',
      'corporate',
      'startup',
      'wealth',
      'money',
      'banking',
      'enterprise',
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

const QUERY_STOPWORDS = new Set([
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
  'into',
  'at',
  'as',
  'is',
  'introduction',
]);

const GENERIC_PLACEHOLDER_AUTHOR_RE =
  /^(?:internet archive|open library author|public domain author|google books open|wikisource archive|unknown|anonymous|various)$/i;

const NON_BOOK_ARCHIVE_NOISE_RE =
  /\b(?:central board of film certification|cbfc|cia reading room|cia-rdp\d+|lok sabha secretariat|incident of fire|defense technical information center|dtic ada\d+|nasa technical reports server)\b/i;

const ACADEMIC_PAPER_SUBTITLE_RE =
  /\b(?:toward|towards|framework|modeling|ferroptosis|carcinoma|pancreatic|malignancies|genetic insights|systematic review|meta-analysis|empirical|clinical trial|study guide|summary|cliffs?notes|workbook|companion|adaptation)\b/i;

export interface ParsedBookQuery {
  cleaned: string;
  titleQuery: string;
  authorQuery: string;
}

export function cleanBookSearchInput(raw: string): string {
  let s = (raw || '')
    .normalize('NFKC')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[“”"«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  // Strip pasted file extensions like "Rich Dad Poor Dad.pdf"
  const withoutExt = s.replace(/\.(pdf|epub|txt|djvu|mobi)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (withoutExt.length >= 2) s = withoutExt;

  // Strip common pasted search suffix noise ("free pdf download", "book pdf", "ebook download")
  const withoutNoise = s
    .replace(
      /\b(?:free\s+pdf\s+download|pdf\s+free\s+download|full\s+book\s+pdf|free\s+download|pdf\s+download|ebook\s+download|read\s+online|full\s+book|pdf\s+book|book\s+pdf|in\s+pdf|ebook)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (withoutNoise.length >= 2) s = withoutNoise;

  return s;
}

export function parseBookSearchQuery(raw: string): ParsedBookQuery {
  const cleaned = cleanBookSearchInput(raw);
  if (!cleaned) return { cleaned: '', titleQuery: '', authorQuery: '' };

  // Detect pasted "<Book Title> by <Author Name>"
  const byMatch = cleaned.match(/^(.{3,}?)\s+\bby\b\s+([A-Za-z\u0900-\u097F\u0600-\u06FF].{1,})$/i);
  if (byMatch) {
    const titlePart = byMatch[1].trim();
    const authorPart = byMatch[2].trim();
    // Guard against titles like "Step by Step" or "Day by Day"
    if (titlePart.toLowerCase() !== authorPart.toLowerCase() && !/^(step|day|side|one)$/i.test(titlePart)) {
      return {
        cleaned: `${titlePart} ${authorPart}`.replace(/\s+/g, ' ').trim(),
        titleQuery: titlePart,
        authorQuery: authorPart,
      };
    }
  }

  return { cleaned, titleQuery: cleaned, authorQuery: '' };
}

function getSignificantTokens(tokens: string[]): string[] {
  const sig = tokens.filter((t) => t.length >= 2 && !QUERY_STOPWORDS.has(t));
  if (sig.length > 0) return sig;
  const min2 = tokens.filter((t) => t.length >= 2);
  return min2.length > 0 ? min2 : tokens;
}

export function classifyTitleMatch(
  title: string,
  author: string,
  query: string
): { matchType: TitleMatchType; score: number } {
  const parsedQ = parseBookSearchQuery(query);
  const nq = normalizeSearchText(parsedQ.titleQuery || parsedQ.cleaned);
  const nqFull = normalizeSearchText(parsedQ.cleaned);
  const nqAuthorHint = normalizeSearchText(parsedQ.authorQuery);
  if (!nq) return { matchType: 'none', score: 0 };

  const cleanCandidateTitle = (title || '').replace(/\.(pdf|epub|txt|djvu)\b/gi, ' ');
  const nt = normalizeSearchText(cleanCandidateTitle);
  const ntNoArticle = stripLeadingArticle(nt);
  const nqNoArticle = stripLeadingArticle(nq);
  const nMain = normalizeSearchText(stripSubtitlePart(cleanCandidateTitle));
  const nMainNoArticle = stripLeadingArticle(nMain);
  const na = normalizeSearchText(author);
  const hasRealAuthor = Boolean(author && !GENERIC_PLACEHOLDER_AUTHOR_RE.test(author.trim()));

  const isDerivative =
    /\b(adaptation|summary|study guide|workbook|companion|cliff\s?notes|comic)\b/i.test(title) &&
    !/\b(adaptation|summary|study guide|workbook|companion|cliff\s?notes|comic)\b/i.test(query);

  // Explicit "Title by Author" match
  if (nqAuthorHint && hasRealAuthor && (nt === nq || ntNoArticle === nqNoArticle || nMain === nq)) {
    const authorMatches = na.includes(nqAuthorHint) || nqAuthorHint.split(' ').every((t) => na.includes(t));
    if (authorMatches) {
      return { matchType: 'exact', score: 112_000 };
    }
  }

  // Exact full-title matches (full title, sans leading article, or legitimate book subtitle)
  if (nt === nq || (nqNoArticle.length >= 2 && ntNoArticle === nqNoArticle)) {
    return { matchType: 'exact', score: nt === nq ? 108_000 : 104_000 };
  }

  if (
    !isDerivative &&
    (nMain === nq || (nqNoArticle.length >= 2 && nMainNoArticle === nqNoArticle))
  ) {
    const subtitlePart = (cleanCandidateTitle || '').slice(stripSubtitlePart(cleanCandidateTitle).length);
    const looksLikeUnrelatedPaper =
      ACADEMIC_PAPER_SUBTITLE_RE.test(subtitlePart) ||
      (nt.length > nq.length * 2.7 + 12 && !nt.includes(nqFull));
    if (!looksLikeUnrelatedPaper) {
      const bloatPenalty = Math.min(1_200, Math.max(0, nt.length - nq.length) * 8);
      return { matchType: 'exact', score: 94_000 - bloatPenalty };
    }
    return {
      matchType: 'phrase',
      score: 38_000 - Math.min(800, nt.length * 4),
    };
  }

  // Tier 4: Title starts cleanly with query prefix
  if (
    nt.startsWith(`${nq} `) ||
    (nq.length >= 4 && nt.startsWith(nq)) ||
    nMain.startsWith(`${nq} `) ||
    (nqNoArticle.length >= 2 &&
      (ntNoArticle.startsWith(`${nqNoArticle} `) || (nqNoArticle.length >= 4 && ntNoArticle.startsWith(nqNoArticle))))
  ) {
    const lenPenalty = Math.min(1800, Math.max(0, nt.length - nq.length) * 10);
    return { matchType: 'prefix', score: 68_000 - lenPenalty };
  }

  // Tier 3: Exact query phrase appears inside title
  const phraseIdx = nt.indexOf(nq);
  if (phraseIdx >= 0) {
    return {
      matchType: 'phrase',
      score: 44_000 - Math.min(3000, phraseIdx * 45) - Math.min(800, nt.length * 4),
    };
  }

  // Tier 2 & 1: Stopword-aware token coverage across title + author
  const rawTokens = nqFull.split(' ').filter(Boolean);
  const qTokens = getSignificantTokens(rawTokens);
  if (qTokens.length === 0) return { matchType: 'none', score: 0 };

  const titleWords = nt.split(' ').filter(Boolean);
  const authorWords = hasRealAuthor ? na.split(' ').filter(Boolean) : [];
  let matchedWordTokens = 0;
  let matchedPrefixTokens = 0;
  let matchedTitleOrAuthorTokens = 0;

  for (const qt of qTokens) {
    if (titleWords.includes(qt)) {
      matchedWordTokens++;
      matchedPrefixTokens++;
      matchedTitleOrAuthorTokens++;
    } else if (titleWords.some((tw) => tw.startsWith(qt)) || (qt.length >= 4 && nt.includes(qt))) {
      matchedPrefixTokens++;
      matchedTitleOrAuthorTokens++;
    } else if (
      hasRealAuthor &&
      (authorWords.includes(qt) || authorWords.some((aw) => aw.startsWith(qt)) || (qt.length >= 4 && na.includes(qt)))
    ) {
      matchedTitleOrAuthorTokens++;
    }
  }

  // Combined "Title + Author" match (e.g. "Atomic Habits James Clear", "Godaan Premchand")
  if (
    hasRealAuthor &&
    matchedPrefixTokens >= 1 &&
    matchedPrefixTokens < qTokens.length &&
    matchedTitleOrAuthorTokens === qTokens.length
  ) {
    return {
      matchType: 'exact',
      score: 88_000 + matchedWordTokens * 600 - Math.min(800, nt.length * 4),
    };
  }

  if (matchedPrefixTokens === qTokens.length) {
    return {
      matchType: 'tokens',
      score: 26_000 + matchedWordTokens * 1_100 - Math.min(800, nt.length * 4),
    };
  }

  const authorPhrase = hasRealAuthor && na.includes(nq);
  const authorTokenHits = hasRealAuthor ? qTokens.filter((qt) => na.includes(qt)).length : 0;

  if (matchedPrefixTokens > 0 || authorPhrase || authorTokenHits > 0) {
    const titleRatio = matchedPrefixTokens / qTokens.length;
    const authorBonus = authorPhrase ? 12_000 : (authorTokenHits / qTokens.length) * 4_500;
    return {
      matchType: 'partial',
      score: Math.round(titleRatio * 12_000 + matchedWordTokens * 600 + authorBonus),
    };
  }

  return { matchType: 'none', score: 0 };
}

export function computeCategoryScore(
  book: { title?: string; subjects?: string[]; description?: string; category?: string },
  category: string
): { matches: boolean; score: number } {
  if (!category || category === 'All Books') {
    return { matches: true, score: 0 };
  }

  if (
    book.category &&
    normalizeSearchText(book.category) === normalizeSearchText(category)
  ) {
    return { matches: true, score: 18_000 };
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

export function filterBooksStrictlyByGenre<
  T extends { title?: string; subjects?: string[]; description?: string; category?: string },
>(books: T[], genre: string): T[] {
  if (!genre || genre === 'All Books') return books;
  return books.filter((book) => computeCategoryScore(book, genre).matches);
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
    (book.formats.pdf && !isWeakExternalPdfUrl(book.formats.pdf) ? 450 : book.formats.pdf ? 50 : 0) +
    (book.formats.epub ? 300 : 0) +
    (book.formats.txt ? 150 : 0);
  const partialPenalty = isPartialVolumeBook(book, query) ? -4_500 : 0;
  const popularityScore = Math.min(
    3_500,
    Math.round(Math.log10(1 + Math.max(0, book.downloadCount)) * 600)
  );
  const hasRealAuthor = Boolean(book.author && !GENERIC_PLACEHOLDER_AUTHOR_RE.test(book.author.trim()));
  const authorScore = hasRealAuthor ? 1_400 : 0;
  const spamFilenamePenalty = /\.(pdf|epub|txt)\b|pdfdrive/i.test(book.title || '') ? -3_500 : 0;
  const isNonBookArchiveNoise =
    (NON_BOOK_ARCHIVE_NOISE_RE.test(book.author || '') ||
      NON_BOOK_ARCHIVE_NOISE_RE.test(book.title || '')) &&
    !NON_BOOK_ARCHIVE_NOISE_RE.test(query || '');
  const nonBookPenalty = isNonBookArchiveNoise ? -45_000 : 0;
  const sourceCountBonus = Math.min(1_200, (book.sources?.length || 1) * 300);

  return (
    titleScore +
    categoryScore +
    formatScore +
    partialPenalty +
    authorScore +
    spamFilenamePenalty +
    nonBookPenalty +
    sourceCountBonus +
    popularityScore
  );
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

const DIRECT_URL_WITH_SCHEME_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const DIRECT_URL_WWW_RE = /^www\.[a-z0-9-]+(\.[a-z0-9-]+)+([/?#][^\s]*)?$/i;
const DIRECT_FILE_HOST_RE =
  /^[a-z0-9-]+(\.[a-z0-9-]+)+\/[^\s]*\.(pdf|epub|txt|html?|djvu)(\?[^\s]*)?$/i;

export function detectDirectBookUrl(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  if (DIRECT_URL_WITH_SCHEME_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      return null;
    }
  }

  if (DIRECT_URL_WWW_RE.test(trimmed) || DIRECT_FILE_HOST_RE.test(trimmed)) {
    try {
      return new URL(`https://${trimmed}`).toString();
    } catch {
      return null;
    }
  }

  return null;
}

const GENRE_CONNECTOR_STOPWORDS = new Set(['and', 'or', 'of', 'the', 'books', 'book']);

function normalizeGenrePhrase(text: string): string {
  const norm = normalizeSearchText(text);
  if (!norm) return '';
  const tokens = norm.split(/\s+/).filter((t) => t && !GENRE_CONNECTOR_STOPWORDS.has(t));
  return tokens.length > 0 ? tokens.join(' ') : norm;
}

function scoreMatchingCategories(
  query: string,
  categories: readonly string[]
): Array<{ category: string; score: number }> {
  const nqRaw = normalizeSearchText(query);
  const nq = normalizeGenrePhrase(query);
  if (!nq || nq.length < 2) return [];
  const qTokens = nq.split(/\s+/).filter((t) => t.length >= 2);
  if (qTokens.length === 0) return [];

  const scored: Array<{ category: string; score: number }> = [];

  for (const cat of categories) {
    if (cat === 'All Books') continue;
    const normCat = normalizeGenrePhrase(cat);
    const spec = CATEGORY_SEARCH_CONFIG[cat];
    const keywordList = (spec?.keywords || [])
      .map((k) => normalizeSearchText(k))
      .filter(Boolean);

    let score = 0;
    if (normCat === nq || normalizeSearchText(cat) === nqRaw) {
      score = 1000;
    } else if (normCat.includes(nq) && nq.length >= 4) {
      score = 650;
    } else if (keywordList.some((kw) => kw === nq || kw === nqRaw)) {
      score = 500;
    } else {
      const catMatches = qTokens.filter((t) => normCat.includes(t)).length;
      const kwExactMatches = qTokens.filter((t) => keywordList.some((kw) => kw === t)).length;
      const kwPartialMatches = qTokens.filter((t) =>
        keywordList.some((kw) => kw === t || (t.length >= 4 && kw.includes(t)))
      ).length;

      if (catMatches === qTokens.length) {
        score = 800;
      } else if (kwExactMatches === qTokens.length) {
        score = 550;
      } else if (catMatches > 0 || kwPartialMatches === qTokens.length) {
        score = catMatches * 160 + kwPartialMatches * 110;
      } else if (kwPartialMatches > 0) {
        score = kwPartialMatches * 70;
      }
    }

    if (score > 0) {
      scored.push({ category: cat, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

export function resolveMatchingCategories(
  query: string,
  categories: readonly string[]
): string[] {
  return scoreMatchingCategories(query, categories).map((entry) => entry.category);
}

export interface PrimaryGenreResolution {
  primaryGenre: string;
  source: 'selected' | 'query' | 'all';
}

export function identifyPrimaryGenreDetails(
  query: string,
  selectedCategory: string,
  categories: readonly string[]
): PrimaryGenreResolution {
  const cleanSelected = (selectedCategory || '').trim();
  const hasValidSelected =
    Boolean(cleanSelected) &&
    cleanSelected !== 'All Books' &&
    categories.includes(cleanSelected);

  const cleanQuery = cleanBookSearchInput(query);
  if (cleanQuery && !detectDirectBookUrl(cleanQuery)) {
    const scored = scoreMatchingCategories(cleanQuery, categories);
    const top = scored[0];
    if (top) {
      // Exact or multi-word category phrase overrides default 'All Books' (or switches if query explicitly names another genre)
      if (top.score >= 900) {
        return { primaryGenre: top.category, source: 'query' };
      }
      if (!hasValidSelected && top.score >= 450) {
        return { primaryGenre: top.category, source: 'query' };
      }
    }
  }

  if (hasValidSelected) {
    return { primaryGenre: cleanSelected, source: 'selected' };
  }

  return { primaryGenre: 'All Books', source: 'all' };
}

export function identifyPrimaryGenre(
  query: string,
  selectedCategory: string,
  categories: readonly string[]
): string {
  return identifyPrimaryGenreDetails(query, selectedCategory, categories).primaryGenre;
}

export function buildUnifiedGenreOptions(options: {
  allCategories: readonly string[];
  groupCategories: readonly string[];
  matchedCategories?: readonly string[];
  activeCategory?: string;
}): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];

  const pushUnique = (cat: string) => {
    const clean = (cat || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    merged.push(clean);
  };

  pushUnique('All Books');

  if (options.activeCategory && options.allCategories.includes(options.activeCategory)) {
    pushUnique(options.activeCategory);
  }

  for (const matched of options.matchedCategories || []) {
    if (options.allCategories.includes(matched)) {
      pushUnique(matched);
    }
  }

  for (const cat of options.groupCategories) {
    pushUnique(cat);
  }

  return merged;
}

export function resolveLanguageCodeFromQuery(query: string): string | null {
  const nq = normalizeSearchText(query);
  if (!nq) return null;
  for (const lang of WORLD_LANGUAGES) {
    if (
      normalizeSearchText(lang.code) === nq ||
      normalizeSearchText(lang.name) === nq ||
      normalizeSearchText(lang.shortLabel) === nq
    ) {
      return lang.code;
    }
  }
  return null;
}

