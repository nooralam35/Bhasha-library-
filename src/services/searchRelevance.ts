import { findWorldLanguage, normalizeWorldLanguageCode, WORLD_LANGUAGES } from '../data/languages.ts';
import type {
  BookAccessInfo,
  BookAccessType,
  BookFormatKind,
  WorldBookResult,
} from '../types.ts';

export interface CategorySearchSpec {
  upstreamQuery: string;
  keywords: string[];
}

export const CATEGORY_SEARCH_CONFIG: Record<string, CategorySearchSpec> = {
  'All Books': { upstreamQuery: '', keywords: [] },
  'Junior & Primary (Class 1–5)': {
    upstreamQuery: 'children story phonics elementary math evs primary',
    keywords: [
      'class 1',
      'class 2',
      'class 3',
      'class 4',
      'class 5',
      'primary',
      'junior',
      'kids',
      'children',
      'phonics',
      'evs',
      'alphabet',
      'counting',
      'illustrated',
      'story',
      'stories',
      'storyweaver',
      'picture book',
      'elementary',
      'fables',
      'nursery',
      'early reader',
      'math',
      'primer',
    ],
  },
  'Middle & High School (Class 6–10)': {
    upstreamQuery: 'ncert science social studies grammar mathematics school',
    keywords: [
      'ncert',
      'class 6',
      'class 7',
      'class 8',
      'class 9',
      'class 10',
      'middle school',
      'high school',
      'foundation',
      'social studies',
      'social science',
      'civics',
      'grammar',
      'state board',
      'cbse',
      'school',
      'textbook',
      'science',
      'mathematics',
      'history',
      'geography',
      'english',
      'hindi',
    ],
  },
  'Senior Secondary (Class 11–12)': {
    upstreamQuery: 'physics chemistry biology mathematics accountancy economics',
    keywords: [
      'class 11',
      'class 12',
      'senior secondary',
      'higher secondary',
      'physics',
      'chemistry',
      'biology',
      'mathematics',
      'calculus',
      'accountancy',
      'accounting',
      'economics',
      'history',
      'computer science',
      'ncert',
      'organic',
      'business studies',
      'textbook',
      'science',
      'bhautik',
      'rasayan',
      'ganit',
    ],
  },
  'Undergraduate & Postgraduate': {
    upstreamQuery: 'university textbook engineering commerce economics humanities',
    keywords: [
      'undergraduate',
      'postgraduate',
      'university',
      'college',
      'btech',
      'bsc',
      'bcom',
      'msc',
      'mba',
      'engineering',
      'manual',
      'humanities',
      'commerce',
      'economics',
      'accounting',
      'management',
      'law',
      'textbook',
      'openstax',
      'libretexts',
      'oapen',
      'doab',
      'ignou',
      'epgpathshala',
      'algorithms',
      'data structures',
      'dsa',
      'computer science',
      'programming',
      'database',
      'dbms',
      'operating systems',
      'networks',
      'circuits',
      'physics',
      'chemistry',
      'mathematics',
      'calculus',
      'biology',
    ],
  },
  'Research, PhD & Theses': {
    upstreamQuery: 'monograph thesis dissertation research methodology scholarly',
    keywords: [
      'research',
      'phd',
      'thesis',
      'dissertation',
      'monograph',
      'peer-reviewed',
      'preprint',
      'methodology',
      'symposium',
      'proceedings',
      'journal',
      'scholarly',
      'doctoral',
      'arxiv',
      'open access',
      'doab',
      'oapen',
      'core open',
      'theory',
      'analysis',
      'study',
    ],
  },
  'Competitive Exams & GK': {
    upstreamQuery: 'general knowledge aptitude upsc jee neet banking exam',
    keywords: [
      'jee',
      'neet',
      'upsc',
      'ssc',
      'banking',
      'competitive',
      'aptitude',
      'reasoning',
      'general knowledge',
      'current affairs',
      'exam',
      'preparation',
      'objective',
      'handbook',
      'guide',
      'polity',
      'constitution',
      'geography',
      'economy',
      'arithmetic',
      'quiz',
      'test',
      'indian history',
      'modern history',
      'world history',
      'history',
      'grammar',
      'science',
      'ncert',
    ],
  },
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
    upstreamQuery: 'science physics biology chemistry astronomy',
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

export const GENRE_GROUP_LEAD_CATEGORY: Record<string, string> = {
  all: 'All Books',
  education: 'Middle & High School (Class 6–10)',
  fiction: 'Classic Fiction',
  textbooks: 'School Textbooks',
  science: 'Science',
  history: 'World History',
  business: 'Business & Finance',
};

export function resolveGenreTabCategory(groupId: string): string {
  const cleanId = (groupId || 'all').trim().toLowerCase();
  return GENRE_GROUP_LEAD_CATEGORY[cleanId] || 'All Books';
}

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
  return normTitle
    .replace(/^(?:the|a|an|al|el|la|le|les|un|une|des|der|die|das|ein|eine|los|las|il|lo|i|gli)\s+/i, '')
    .replace(/^al-/i, '')
    .trim();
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

  // Detect pasted "<Book Title> by <Author Name>" across any Unicode script
  const byMatch = cleaned.match(/^(.{3,}?)\s+\bby\b\s+([\p{L}\p{N}].{1,})$/iu);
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

export type SearchIntentBucket =
  | 'school'
  | 'college'
  | 'stem'
  | 'exams'
  | 'languages'
  | 'general';

export interface ExpandedSearchPlan {
  rawQuery: string;
  cleanedQuery: string;
  coreQuery: string;
  expandedQueries: string[];
  expandedTerms: string[];
  inferredCategory?: string;
  inferredLang?: string;
  gradeLevel?: number;
  intentBuckets: SearchIntentBucket[];
  isExpandedEducationQuery: boolean;
}

const EDUCATION_DEGREE_RE =
  /\b(?:b\.?tech|b\.?e|b\.?sc|b\.?a|b\.?com|bca|bba|mca|m\.?sc|m\.?a|m\.?tech|mba|llb|mbbs|engineering|polytechnic|university|college|semester|sem\s*\d+|ignou|undergraduate|postgraduate)\b/i;
const EDUCATION_RESEARCH_RE =
  /\b(?:phd|ph\.?d|thesis|dissertation|monograph|doctoral|research methodology|peer[- ]reviewed|preprint)\b/i;
const EDUCATION_EXAM_RE =
  /\b(?:upsc|ias|ips|cse|pcs|ssc|cgl|chsl|jee|iit|neet|gate|cat|cuet|nda|cds|banking|ibps|sbi|rrb|ctet|uptet|tet|general knowledge|gk|aptitude|reasoning)\b/i;
const EDUCATION_CLASS_RE =
  /\b(?:class|std|standard|grade|kaksha)\s*[-:]?\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)(?!\s+century\b)\s*(?:class|std|standard|grade|ncert|cbse|icse|board|science|math|maths|physics|chemistry|biology|history|english|hindi|urdu|evs|sst|social|geography|economics|accountancy|accounts|computer)?\b/i;
const EDUCATION_BOARD_OR_STUDY_RE =
  /\b(?:ncert|cbse|icse|state board|epgpathshala|openstax|libretexts|textbook|syllabus|notes|study guide|solved|mcq|mcqs|phonics|grammar|evs|dsa|dbms|oops|basic)\b/i;

const QUERY_LANGUAGE_SYNONYMS: Array<{ re: RegExp; code: string; tokenRe: RegExp }> = [
  { re: /(?:\bhindi(?:\s+medium)?\b|हिंदी|हिन्दी)/iu, code: 'hi', tokenRe: /(?:\bhindi(?:\s+medium)?\b|हिंदी|हिन्दी)/giu },
  { re: /(?:\burdu(?:\s+medium)?\b|اردو)/iu, code: 'ur', tokenRe: /(?:\burdu(?:\s+medium)?\b|اردو)/giu },
  { re: /(?:\bsanskrit\b|संस्कृत(?:म्)?)/iu, code: 'sa', tokenRe: /(?:\bsanskrit\b|संस्कृत(?:म्)?)/giu },
  { re: /(?:\b(?:bengali|bangla)\b|বাংলা)/iu, code: 'bn', tokenRe: /(?:\b(?:bengali|bangla)\b|বাংলা)/giu },
  { re: /(?:\btamil\b|தமிழ்)/iu, code: 'ta', tokenRe: /(?:\btamil\b|தமிழ்)/giu },
  { re: /(?:\btelugu\b|తెలుగు)/iu, code: 'te', tokenRe: /(?:\btelugu\b|తెలుగు)/giu },
  { re: /(?:\bmarathi\b|मराठी)/iu, code: 'mr', tokenRe: /(?:\bmarathi\b|मराठी)/giu },
  { re: /(?:\bgujarati\b|ગુજરાતી)/iu, code: 'gu', tokenRe: /(?:\bgujarati\b|ગુજરાતી)/giu },
  { re: /(?:\bpunjabi\b|ਪੰਜਾਬੀ)/iu, code: 'pa', tokenRe: /(?:\bpunjabi\b|ਪੰਜਾਬੀ)/giu },
  { re: /(?:\bkannada\b|ಕನ್ನಡ)/iu, code: 'kn', tokenRe: /(?:\bkannada\b|ಕನ್ನಡ)/giu },
  { re: /(?:\bmalayalam\b|മലയാളം)/iu, code: 'ml', tokenRe: /(?:\bmalayalam\b|മലയാളം)/giu },
  { re: /(?:\b(?:odia|oriya)\b|ଓଡ଼ିଆ)/iu, code: 'or', tokenRe: /(?:\b(?:odia|oriya)\b|ଓଡ଼ିଆ)/giu },
  { re: /(?:\bassamese\b|অসমীয়া)/iu, code: 'as', tokenRe: /(?:\bassamese\b|অসমীয়া)/giu },
  { re: /(?:\bnepali\b|नेपाली)/iu, code: 'ne', tokenRe: /(?:\bnepali\b|नेपाली)/giu },
  { re: /(?:\bsindhi\b|سنڌي)/iu, code: 'sd', tokenRe: /(?:\bsindhi\b|سنڌي)/giu },
  { re: /\bkashmiri\b/i, code: 'ks', tokenRe: /\bkashmiri\b/gi },
  { re: /(?:\barabic\b|العربية|عربي)/iu, code: 'ar', tokenRe: /(?:\barabic\b|العربية|عربي)/giu },
  { re: /(?:\b(?:persian|farsi)\b|فارسی)/iu, code: 'fa', tokenRe: /(?:\b(?:persian|farsi)\b|فارسی)/giu },
  { re: /(?:\bpashto\b|پښتو)/iu, code: 'ps', tokenRe: /(?:\bpashto\b|پښتو)/giu },
  { re: /(?:\bfrench\b|français)/iu, code: 'fr', tokenRe: /(?:\bfrench\b|français)/giu },
  { re: /(?:\bgerman\b|deutsch)/iu, code: 'de', tokenRe: /(?:\bgerman\b|deutsch)/giu },
  { re: /(?:\bspanish\b|español)/iu, code: 'es', tokenRe: /(?:\bspanish\b|español)/giu },
  { re: /(?:\bportuguese\b|português)/iu, code: 'pt', tokenRe: /(?:\bportuguese\b|português)/giu },
  { re: /(?:\bitalian\b|italiano)/iu, code: 'it', tokenRe: /(?:\bitalian\b|italiano)/giu },
  { re: /(?:\brussian\b|русский)/iu, code: 'ru', tokenRe: /(?:\brussian\b|русский)/giu },
  { re: /(?:\bukrainian\b|українська)/iu, code: 'uk', tokenRe: /(?:\bukrainian\b|українська)/giu },
  { re: /(?:\bturkish\b|türkçe)/iu, code: 'tr', tokenRe: /(?:\bturkish\b|türkçe)/giu },
  { re: /(?:\bjapanese\b|日本語)/iu, code: 'ja', tokenRe: /(?:\bjapanese\b|日本語)/giu },
  { re: /(?:\b(?:chinese|mandarin)\b|中文|简体中文|繁體中文)/iu, code: 'zh-CN', tokenRe: /(?:\b(?:chinese|mandarin)\b|中文|简体中文|繁體中文)/giu },
  { re: /(?:\bkorean\b|한국어)/iu, code: 'ko', tokenRe: /(?:\bkorean\b|한국어)/giu },
  { re: /(?:\bindonesian\b|bahasa\s+indonesia)/iu, code: 'id', tokenRe: /(?:\bindonesian\b|bahasa\s+indonesia)/giu },
  { re: /\bmalay\b/i, code: 'ms', tokenRe: /\bmalay\b/gi },
  { re: /(?:\bvietnamese\b|tiếng\s+việt)/iu, code: 'vi', tokenRe: /(?:\bvietnamese\b|tiếng\s+việt)/giu },
  { re: /(?:\bthai\b|ไทย)/iu, code: 'th', tokenRe: /(?:\bthai\b|ไทย)/giu },
  { re: /(?:\bdutch\b|nederlands)/iu, code: 'nl', tokenRe: /(?:\bdutch\b|nederlands)/giu },
  { re: /(?:\bpolish\b|polski)/iu, code: 'pl', tokenRe: /(?:\bpolish\b|polski)/giu },
  { re: /(?:\bswedish\b|svenska)/iu, code: 'sv', tokenRe: /(?:\bswedish\b|svenska)/giu },
  { re: /(?:\bgreek\b|ελληνικά)/iu, code: 'el', tokenRe: /(?:\bgreek\b|ελληνικά)/giu },
  { re: /(?:\bhebrew\b|עברית)/iu, code: 'he', tokenRe: /(?:\bhebrew\b|עברית)/giu },
  { re: /\blatin\b/i, code: 'la', tokenRe: /\blatin\b/gi },
  { re: /\bswahili\b/i, code: 'sw', tokenRe: /\bswahili\b/gi },
  { re: /(?:\bsinhala\b|සිංහල)/iu, code: 'si', tokenRe: /(?:\bsinhala\b|සිංහල)/giu },
];

const SUBJECT_EXPANSION_RULES: Array<{
  re: RegExp;
  replacement?: string;
  expansions: string[];
  buckets: SearchIntentBucket[];
}> = [
  {
    re: /\bdsa\b/i,
    replacement: 'data structures algorithms',
    expansions: [
      'data structures algorithms textbook',
      'algorithms computer science',
      'open data structures',
    ],
    buckets: ['college', 'stem'],
  },
  {
    re: /\bdbms\b/i,
    replacement: 'database management systems',
    expansions: ['database systems textbook', 'sql relational databases'],
    buckets: ['college', 'stem'],
  },
  {
    re: /\boops?\b/i,
    replacement: 'object oriented programming',
    expansions: ['object oriented programming textbook', 'java python programming'],
    buckets: ['college', 'stem'],
  },
  {
    re: /\bevs\b/i,
    replacement: 'environmental studies',
    expansions: ['environmental studies', 'environmental science primary', 'NCERT EVS'],
    buckets: ['school'],
  },
  {
    re: /\bsst\b/i,
    replacement: 'social studies',
    expansions: ['social science textbook', 'NCERT social studies', 'history civics geography'],
    buckets: ['school'],
  },
  {
    re: /\bphysics\b|\bphys\b/i,
    expansions: ['introduction to physics', 'physics textbook', 'NCERT physics', 'mechanics optics'],
    buckets: ['stem', 'college', 'school'],
  },
  {
    re: /\bchemistry\b|\bchem\b/i,
    expansions: ['chemistry textbook', 'general chemistry', 'organic chemistry', 'NCERT chemistry'],
    buckets: ['stem', 'college', 'school'],
  },
  {
    re: /\bbiology\b|\bbio\b/i,
    expansions: ['biology textbook', 'human anatomy physiology', 'NCERT biology', 'life sciences'],
    buckets: ['stem', 'college', 'school'],
  },
  {
    re: /\bmath(?:ematics|s)?\b/i,
    expansions: ['mathematics textbook', 'algebra geometry calculus', 'NCERT mathematics'],
    buckets: ['stem', 'school', 'college'],
  },
  {
    re: /\bscience\b/i,
    expansions: ['science textbook', 'NCERT science', 'general science'],
    buckets: ['school', 'stem'],
  },
  {
    re: /\bgrammar\b/i,
    expansions: [
      'english grammar composition',
      'fundamentals of english grammar',
      'syntax usage textbook',
    ],
    buckets: ['school', 'languages'],
  },
  {
    re: /\bphonics\b/i,
    expansions: ['phonics reading primer', 'alphabet early reader', 'illustrated children'],
    buckets: ['school', 'languages'],
  },
  {
    re: /\bhistory\b/i,
    expansions: ['indian history textbook', 'modern indian history', 'NCERT history', 'world history'],
    buckets: ['school', 'college', 'exams'],
  },
  {
    re: /\bpolity\b/i,
    expansions: ['indian constitution polity', 'political science textbook', 'NCERT political science'],
    buckets: ['exams', 'college'],
  },
  {
    re: /\bgeography\b/i,
    expansions: ['geography textbook', 'physical geography india', 'NCERT geography'],
    buckets: ['school', 'exams'],
  },
  {
    re: /\beconomics?\b|\becon\b|\beconomy\b/i,
    expansions: ['principles of economics', 'indian economy textbook', 'NCERT economics'],
    buckets: ['college', 'exams', 'school'],
  },
  {
    re: /\baccount(?:ancy|ing|s)\b/i,
    expansions: ['principles of accounting', 'financial accountancy textbook', 'NCERT accountancy'],
    buckets: ['college', 'school'],
  },
  {
    re: /\b(?:computer|programming|coding|python|java|algorithms?|data structures)\b/i,
    expansions: ['computer science textbook', 'programming algorithms', 'OpenStax'],
    buckets: ['stem', 'college'],
  },
];

const CASUAL_STUDY_STRIP_RE =
  /\b(?:notes|note|handwritten|solved|mcq|mcqs|syllabus|question paper|sample paper|important questions|summary|revision|chapter wise|chapterwise|basic|basics|b\.?tech|b\.?e|b\.?sc|b\.?a|b\.?com|bca|bba|mca|m\.?sc|m\.?a|m\.?tech|mba|ncert|cbse|icse|class\s*\d{1,2}|grade\s*\d{1,2}|std\s*\d{1,2}|standard\s*\d{1,2}|kaksha\s*\d{1,2}|\d{1,2}(?:st|nd|rd|th)(?!\s+century)|upsc|ias|ips|ssc|cgl|jee|iit|neet|banking|ibps)\b/gi;

function inferEducationCategoryIntents(category?: string): SearchIntentBucket[] {
  const cat = (category || '').toLowerCase();
  if (!cat || cat === 'all books') return [];
  if (cat.includes('junior') || cat.includes('primary') || cat.includes('kids') || cat.includes('middle') || cat.includes('high school') || cat.includes('school textbooks')) {
    return ['school', 'languages'];
  }
  if (cat.includes('senior secondary')) return ['school', 'college', 'stem'];
  if (cat.includes('undergraduate') || cat.includes('postgraduate')) return ['college', 'stem'];
  if (cat.includes('research') || cat.includes('phd')) return ['college', 'stem'];
  if (cat.includes('competitive') || cat.includes('exam')) return ['exams', 'school', 'college'];
  if (cat.includes('science') || cat.includes('physics') || cat.includes('math') || cat.includes('medical') || cat.includes('tech') || cat.includes('computer')) {
    return ['stem', 'college'];
  }
  if (cat.includes('indian') || cat.includes('language') || cat.includes('sanskrit') || cat.includes('poetry')) {
    return ['languages'];
  }
  return [];
}

export function expandStudentSearchQuery(
  rawQuery: string,
  selectedCategory = 'All Books'
): ExpandedSearchPlan {
  const cleaned = cleanBookSearchInput(rawQuery);
  const categoryBuckets = inferEducationCategoryIntents(selectedCategory);

  if (!cleaned) {
    return {
      rawQuery,
      cleanedQuery: '',
      coreQuery: '',
      expandedQueries: [],
      expandedTerms: [],
      intentBuckets: categoryBuckets.length > 0 ? categoryBuckets : ['general'],
      isExpandedEducationQuery: false,
    };
  }

  const classMatch = cleaned.match(EDUCATION_CLASS_RE);
  const gradeNumRaw = classMatch?.[1] || classMatch?.[2];
  const gradeLevel = gradeNumRaw ? Number(gradeNumRaw) : undefined;
  const hasValidGrade = typeof gradeLevel === 'number' && gradeLevel >= 1 && gradeLevel <= 12;

  const isDegree = EDUCATION_DEGREE_RE.test(cleaned);
  const isResearch = EDUCATION_RESEARCH_RE.test(cleaned);
  const isExam = EDUCATION_EXAM_RE.test(cleaned);
  const hasStudyCue = EDUCATION_BOARD_OR_STUDY_RE.test(cleaned);

  let inferredCategory: string | undefined;
  const bucketSet = new Set<SearchIntentBucket>(categoryBuckets);

  if (hasValidGrade && gradeLevel) {
    if (gradeLevel <= 5) {
      inferredCategory = 'Junior & Primary (Class 1–5)';
      bucketSet.add('school');
      bucketSet.add('languages');
    } else if (gradeLevel <= 10) {
      inferredCategory = 'Middle & High School (Class 6–10)';
      bucketSet.add('school');
    } else {
      inferredCategory = 'Senior Secondary (Class 11–12)';
      bucketSet.add('school');
      bucketSet.add('college');
      bucketSet.add('stem');
    }
  } else if (isResearch) {
    inferredCategory = 'Research, PhD & Theses';
    bucketSet.add('college');
    bucketSet.add('stem');
  } else if (isExam) {
    inferredCategory = 'Competitive Exams & GK';
    bucketSet.add('exams');
    bucketSet.add('school');
    bucketSet.add('college');
  } else if (isDegree) {
    inferredCategory = 'Undergraduate & Postgraduate';
    bucketSet.add('college');
    bucketSet.add('stem');
  }

  // Extract optional spoken language hints (e.g. "12th physics hindi", "urdu grammar")
  let inferredLang: string | undefined;
  let workingText = cleaned;
  for (const langRule of QUERY_LANGUAGE_SYNONYMS) {
    if (langRule.re.test(workingText)) {
      inferredLang = langRule.code;
      bucketSet.add('languages');
      if (hasValidGrade || isDegree || isExam || isResearch || hasStudyCue) {
        workingText = workingText.replace(langRule.tokenRe, ' ').replace(/\s+/g, ' ').trim();
      }
      break;
    }
  }

  // Check if a study category OR any student/subject cue warrants query expansion
  const isEduCategoryActive = categoryBuckets.length > 0;
  let matchedRuleCount = 0;
  const expansionCandidates: string[] = [];

  for (const rule of SUBJECT_EXPANSION_RULES) {
    if (rule.re.test(workingText)) {
      matchedRuleCount++;
      for (const b of rule.buckets) bucketSet.add(b);
      if (rule.replacement) {
        workingText = workingText.replace(rule.re, rule.replacement);
      }
      expansionCandidates.push(...rule.expansions);
    }
  }

  // Determine whether Think & Search academic expansion should activate
  const isExpandedEducationQuery = Boolean(
    hasValidGrade ||
      isDegree ||
      isResearch ||
      isExam ||
      hasStudyCue ||
      inferredLang ||
      (isEduCategoryActive && matchedRuleCount > 0) ||
      /\b(?:grammar|phonics|dsa|dbms|evs|sst|calculus|algebra)\b/i.test(cleaned)
  );

  if (!isExpandedEducationQuery) {
    return {
      rawQuery,
      cleanedQuery: cleaned,
      coreQuery: cleaned,
      expandedQueries: [],
      expandedTerms: [],
      inferredCategory,
      inferredLang,
      gradeLevel: hasValidGrade ? gradeLevel : undefined,
      intentBuckets: bucketSet.size > 0 ? Array.from(bucketSet) : ['general'],
      isExpandedEducationQuery: false,
    };
  }

  // Distill core subject query by stripping casual student wrappers ("BTech", "12th", "notes", "basic")
  const strippedCore = workingText
    .replace(CASUAL_STUDY_STRIP_RE, ' ')
    .replace(/\b(?:for|in|of|and|medium)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let coreQuery = strippedCore.length >= 2 ? strippedCore : workingText.trim();
  if (isExam && /^history$/i.test(coreQuery) && /\bupsc\b|\bias\b|\bssc\b/i.test(cleaned)) {
    coreQuery = 'indian history';
  }

  const orderedExpandedQueries: string[] = [];
  const seenQueries = new Set<string>();
  const pushQueryVariant = (val: string) => {
    const cleanVal = val.replace(/\s+/g, ' ').trim();
    if (!cleanVal) return;
    const key = cleanVal.toLowerCase();
    if (seenQueries.has(key)) return;
    seenQueries.add(key);
    orderedExpandedQueries.push(cleanVal);
  };

  if (hasValidGrade && gradeLevel) {
    pushQueryVariant(`"${coreQuery} textbook" grade ${gradeLevel}`);
    pushQueryVariant(`NCERT ${coreQuery} class ${gradeLevel}`);
    pushQueryVariant(`NCERT ${coreQuery}`);
  }
  if (isDegree) {
    pushQueryVariant(`${coreQuery} textbook`);
    pushQueryVariant(`introduction to ${coreQuery}`);
    pushQueryVariant(`${coreQuery} engineering university`);
  }
  if (isExam) {
    pushQueryVariant(`${coreQuery} textbook`);
    pushQueryVariant(`NCERT ${coreQuery}`);
  }
  for (const cand of expansionCandidates) {
    pushQueryVariant(cand);
  }
  pushQueryVariant(`${coreQuery} textbook`);
  pushQueryVariant(`NCERT ${coreQuery}`);
  pushQueryVariant(coreQuery);

  const termSet = new Set<string>();
  for (const token of coreQuery.toLowerCase().split(/\s+/)) {
    if (token.length >= 2) termSet.add(token);
  }
  for (const qv of orderedExpandedQueries) {
    const noQuotes = qv.replace(/"/g, '').trim();
    if (noQuotes) termSet.add(noQuotes.toLowerCase());
    for (const token of noQuotes.toLowerCase().split(/\s+/)) {
      if (token.length >= 3 && !QUERY_STOPWORDS.has(token)) {
        termSet.add(token);
      }
    }
  }
  if (inferredLang === 'hi') {
    termSet.add('hindi');
    if (/\bphysics\b/i.test(coreQuery)) termSet.add('bhautik');
    if (/\bchemistry\b/i.test(coreQuery)) termSet.add('rasayan');
    if (/\bmath/i.test(coreQuery)) termSet.add('ganit');
  }

  return {
    rawQuery,
    cleanedQuery: cleaned,
    coreQuery,
    expandedQueries: orderedExpandedQueries.slice(0, 6),
    expandedTerms: Array.from(termSet).slice(0, 20),
    inferredCategory,
    inferredLang,
    gradeLevel: hasValidGrade ? gradeLevel : undefined,
    intentBuckets: bucketSet.size > 0 ? Array.from(bucketSet) : ['school', 'college'],
    isExpandedEducationQuery: true,
  };
}

function getSignificantTokens(tokens: string[]): string[] {
  const sig = tokens.filter((t) => t.length >= 2 && !QUERY_STOPWORDS.has(t));
  if (sig.length > 0) return sig;
  const min2 = tokens.filter((t) => t.length >= 2);
  return min2.length > 0 ? min2 : tokens;
}

const PHONETIC_BOOK_SPELLINGS: Record<string, string> = {
  sherlok: 'sherlock',
  shrlock: 'sherlock',
  sherloc: 'sherlock',
  homles: 'holmes',
  holme: 'holmes',
  homs: 'holmes',
  godan: 'godaan',
  godaan: 'godaan',
  premchnad: 'premchand',
  premchnd: 'premchand',
  premcahnd: 'premchand',
  munshi: 'munshi',
  bhagwat: 'bhagavad',
  bhagwad: 'bhagavad',
  bhagvad: 'bhagavad',
  geeta: 'gita',
  ramayan: 'ramayana',
  mahabharat: 'mahabharata',
  physcis: 'physics',
  physisc: 'physics',
  physic: 'physics',
  quantam: 'quantum',
  bhautik: 'bhautik',
  chemstry: 'chemistry',
  chemisty: 'chemistry',
  chemestry: 'chemistry',
  chemisry: 'chemistry',
  calculas: 'calculus',
  mathmatics: 'mathematics',
  mathemetics: 'mathematics',
  mathamatics: 'mathematics',
  histroy: 'history',
  histry: 'history',
  biografy: 'biography',
  biograpy: 'biography',
  alchmist: 'alchemist',
  alchemsit: 'alchemist',
  grammer: 'grammar',
  dictonary: 'dictionary',
  dictnary: 'dictionary',
  encycopedia: 'encyclopedia',
  encyclopdia: 'encyclopedia',
  pyhton: 'python',
  pythn: 'python',
  javscript: 'javascript',
  javasript: 'javascript',
  typesript: 'typescript',
  clas: 'class',
  kabeer: 'kabir',
  tagor: 'tagore',
  galib: 'ghalib',
  shakespear: 'shakespeare',
  shakespere: 'shakespeare',
  dostoyevsky: 'dostoevsky',
  dostoevski: 'dostoevsky',
  frankestien: 'frankenstein',
  frankenstien: 'frankenstein',
  odysey: 'odyssey',
  oddessey: 'odyssey',
  atomik: 'atomic',
  habbits: 'habits',
  constituton: 'constitution',
  constituiton: 'constitution',
  philosofy: 'philosophy',
  philosphy: 'philosophy',
  pschology: 'psychology',
  psychlogy: 'psychology',
  econmics: 'economics',
  economcs: 'economics',
  astronmy: 'astronomy',
  biologi: 'biology',
  biogy: 'biology',
  medicin: 'medicine',
  litrature: 'literature',
  literatur: 'literature',
  noval: 'novel',
  poetery: 'poetry',
  scienc: 'science',
  scince: 'science',
  geografy: 'geography',
  geogaphy: 'geography',
  algorithims: 'algorithms',
  algoritms: 'algorithms',
  algoritm: 'algorithm',
  machne: 'machine',
  progrmming: 'programming',
  programing: 'programming',
  engneering: 'engineering',
  enginearing: 'engineering',
  sansrit: 'sanskrit',
  arabik: 'arabic',
  urdhu: 'urdu',
  hinde: 'hindi',
  englishh: 'english',
  englsh: 'english',
  textbok: 'textbook',
  txtbook: 'textbook',
};

function canonicalPhoneticToken(token: string): string {
  const lower = (token || '').toLowerCase();
  if (!lower) return '';
  if (PHONETIC_BOOK_SPELLINGS[lower]) {
    return PHONETIC_BOOK_SPELLINGS[lower];
  }
  return lower
    .replace(/ph/g, 'f')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/([bcdfghjklmnpqrstvwxyz])\1+/g, '$1');
}

export function damerauLevenshteinDistance(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  if (a === b) return 0;
  if (Math.abs(la - lb) > 3) return Math.abs(la - lb);

  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array<number>(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[la][lb];
}

function applyMatchingCase(original: string, target: string): string {
  if (!original) return target;
  if (original === original.toUpperCase() && /[A-Z]/.test(original)) {
    return target.toUpperCase();
  }
  if (/^[A-Z]/.test(original)) {
    return target.charAt(0).toUpperCase() + target.slice(1);
  }
  return target;
}

export function autocorrectBookSearchQuery(rawQuery: string): {
  corrected: string;
  changed: boolean;
  replacements: Array<{ from: string; to: string }>;
} {
  const cleaned = (rawQuery || '').replace(/\s+/g, ' ').trim();
  if (!cleaned || /^https?:\/\//i.test(cleaned) || /^www\./i.test(cleaned)) {
    return { corrected: cleaned, changed: false, replacements: [] };
  }

  const tokens = cleaned.split(' ');
  const replacements: Array<{ from: string; to: string }> = [];
  const correctedTokens = tokens.map((tok) => {
    const match = tok.match(/^([^A-Za-z]*)([A-Za-z]{3,})([^A-Za-z]*)$/);
    if (!match) return tok;
    const [, prefix, core, suffix] = match;
    const lower = core.toLowerCase();
    const mapped = PHONETIC_BOOK_SPELLINGS[lower];
    if (mapped && mapped !== lower) {
      const cased = applyMatchingCase(core, mapped);
      replacements.push({ from: core, to: cased });
      return `${prefix}${cased}${suffix}`;
    }
    return tok;
  });

  const corrected = correctedTokens.join(' ');
  return {
    corrected,
    changed: replacements.length > 0 && corrected.toLowerCase() !== cleaned.toLowerCase(),
    replacements,
  };
}

function fuzzyTokenMatchAgainstWords(
  qt: string,
  targetWords: string[]
): { matched: boolean; penalty: number } {
  if (!qt || targetWords.length === 0) return { matched: false, penalty: 0 };
  const qtCanon = canonicalPhoneticToken(qt);

  for (const tw of targetWords) {
    if (!tw) continue;
    if (tw === qt || tw.startsWith(qt)) return { matched: true, penalty: 0 };
    const twCanon = canonicalPhoneticToken(tw);
    if (qtCanon && twCanon && qtCanon === twCanon) {
      return { matched: true, penalty: 1 };
    }
    if (qt.length < 4 || tw.length < 4) continue;
    if (Math.abs(qt.length - tw.length) > 2) continue;

    const dist = damerauLevenshteinDistance(qt, tw);
    const maxDist = qt.length <= 5 ? 1 : 2;
    if (dist <= maxDist) {
      // Guard short 4-char tokens against unrelated swaps (e.g. "book" vs "look")
      if (qt.length === 4 && qt[0] !== tw[0] && !(qt[0] === tw[1] && qt[1] === tw[0])) {
        continue;
      }
      return { matched: true, penalty: dist };
    }
  }
  return { matched: false, penalty: 0 };
}

export function normalizeAuthorNameForMatch(author: string): {
  normalized: string;
  reversed: string;
  dedupKey: string;
  words: string[];
  isGeneric: boolean;
} {
  const cleanRaw = (author || '')
    .normalize('NFKC')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d{4}\s*[-–]?\s*(?:\d{4})?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanRaw || GENERIC_PLACEHOLDER_AUTHOR_RE.test(cleanRaw)) {
    return { normalized: '', reversed: '', dedupKey: 'generic', words: [], isGeneric: true };
  }

  // Split multi-author strings on ";", "&", "and" first, avoiding breaking single "Last, First"
  const primarySegment = cleanRaw.split(/\s*(?:;|&|\band\b)\s*/i)[0].trim();

  let forward = primarySegment;
  let swapped = primarySegment;
  const commaParts = primarySegment
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (commaParts.length >= 2) {
    const leftTokens = normalizeSearchText(commaParts[0]).split(' ').filter(Boolean);
    const rightTokens = normalizeSearchText(commaParts[1]).split(' ').filter(Boolean);
    // "Last, First" typically has 1-2 tokens before comma and 1-3 given-name tokens after
    if (leftTokens.length >= 1 && leftTokens.length <= 2 && rightTokens.length >= 1 && rightTokens.length <= 3) {
      swapped = `${commaParts[1]} ${commaParts[0]}`;
      forward = commaParts[0];
    } else {
      forward = commaParts[0];
      swapped = commaParts[0];
    }
  }

  const normalized = normalizeSearchText(forward);
  const reversed = normalizeSearchText(swapped);
  const canonicalTokens = (reversed || normalized).split(' ').filter(Boolean);

  // Drop single-character middle initials when >= 3 tokens so "Samuel J. Ling" == "Samuel Ling"
  // while "R. K. Sharma" ("r sharma") stays distinct from "B. S. Sharma" ("b sharma").
  const compactTokens =
    canonicalTokens.length >= 3
      ? [
          canonicalTokens[0],
          ...canonicalTokens.slice(1, -1).filter((t) => t.length > 1),
          canonicalTokens[canonicalTokens.length - 1],
        ]
      : canonicalTokens;
  const dedupKey = compactTokens.join(' ') || 'generic';

  const wordSet = new Set<string>([
    ...normalizeSearchText(cleanRaw).split(' ').filter(Boolean),
    ...normalized.split(' ').filter(Boolean),
    ...reversed.split(' ').filter(Boolean),
  ]);

  return {
    normalized,
    reversed,
    dedupKey,
    words: Array.from(wordSet),
    isGeneric: false,
  };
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
  const nParent = normalizeSearchText(extractParentBookTitle(cleanCandidateTitle));
  const nParentNoArticle = stripLeadingArticle(nParent);

  const authInfo = normalizeAuthorNameForMatch(author);
  const na = authInfo.normalized;
  const naRev = authInfo.reversed;
  const hasRealAuthor = !authInfo.isGeneric && Boolean(na || naRev);

  const isDerivative =
    /\b(adaptation|summary|study guide|workbook|companion|cliff\s?notes|comic)\b/i.test(title) &&
    !/\b(adaptation|summary|study guide|workbook|companion|cliff\s?notes|comic)\b/i.test(query);

  // Explicit "Title by Author" match
  if (nqAuthorHint && hasRealAuthor && (nt === nq || ntNoArticle === nqNoArticle || nMain === nq || nParent === nq)) {
    const authorTokens = nqAuthorHint.split(' ').filter(Boolean);
    const authorMatches =
      na.includes(nqAuthorHint) ||
      naRev.includes(nqAuthorHint) ||
      (authorTokens.length > 0 &&
        authorTokens.every((t) => authInfo.words.includes(t) || naRev.includes(t) || na.includes(t)));
    if (authorMatches) {
      return { matchType: 'exact', score: 112_000 };
    }
  }

  // Exact full-title matches (full title, sans leading article, or legitimate book subtitle)
  if (nt === nq || (nqNoArticle.length >= 2 && ntNoArticle === nqNoArticle)) {
    return { matchType: 'exact', score: nt === nq ? 108_000 : 104_000 };
  }

  // Exact parent-title match for numbered multi-volume / multi-part editions (e.g. "The Mahabharata (Vol. 1)")
  if (
    !isDerivative &&
    nParent &&
    nParent !== nt &&
    (nParent === nq || (nqNoArticle.length >= 2 && nParentNoArticle === nqNoArticle))
  ) {
    const bloatPenalty = Math.min(800, Math.max(0, nt.length - nq.length) * 5);
    return { matchType: 'exact', score: 97_000 - bloatPenalty };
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

  // Compute author-match signals early so searching an author name ("Munshi Premchand", "Jane Austen", "Tagore")
  // ranks works authored by them above commentaries/biographies written about them.
  const rawTokens = nqFull.split(' ').filter(Boolean);
  const qTokens = getSignificantTokens(rawTokens);
  const titleWords = nt.split(' ').filter(Boolean);
  const authorWords = hasRealAuthor ? authInfo.words : [];

  const exactAuthorStringMatch =
    hasRealAuthor &&
    (na === nqFull ||
      naRev === nqFull ||
      authInfo.dedupKey === nqFull ||
      (nqFull.length >= 5 && (naRev.includes(nqFull) || na.includes(nqFull))));

  const allTokensMatchAuthor =
    hasRealAuthor &&
    !isDerivative &&
    qTokens.length > 0 &&
    qTokens.every(
      (qt) =>
        authorWords.includes(qt) ||
        (qt.length >= 4 && authorWords.some((aw) => aw.startsWith(qt)))
    );

  // Tier 4: Title starts cleanly with query prefix
  if (
    nt.startsWith(`${nq} `) ||
    (nq.length >= 4 && nt.startsWith(nq)) ||
    nMain.startsWith(`${nq} `) ||
    (nqNoArticle.length >= 2 &&
      (ntNoArticle.startsWith(`${nqNoArticle} `) || (nqNoArticle.length >= 4 && ntNoArticle.startsWith(nqNoArticle))))
  ) {
    const lenPenalty = Math.min(1800, Math.max(0, nt.length - nq.length) * 10);
    const authorWrittenBoost = exactAuthorStringMatch || allTokensMatchAuthor ? 22_000 : 0;
    return { matchType: 'prefix', score: 68_000 - lenPenalty + authorWrittenBoost };
  }

  // Author-written book match: books BY the searched author rank competitively above third-party studies
  if (exactAuthorStringMatch && !isDerivative) {
    return {
      matchType: 'exact',
      score: 84_000 - Math.min(600, nt.length * 3),
    };
  }

  if (allTokensMatchAuthor) {
    const isMultiTokenAuthor = qTokens.length >= 2;
    const exactSingleWordAuthor = qTokens.length === 1 && authorWords.includes(qTokens[0]);
    if (isMultiTokenAuthor || exactSingleWordAuthor) {
      return {
        matchType: isMultiTokenAuthor ? 'exact' : 'phrase',
        score: (isMultiTokenAuthor ? 78_000 : 72_000) - Math.min(600, nt.length * 3),
      };
    }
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
  if (qTokens.length === 0) return { matchType: 'none', score: 0 };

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
      (authorWords.includes(qt) ||
        authorWords.some((aw) => aw.startsWith(qt)) ||
        (qt.length >= 4 && (naRev.includes(qt) || na.includes(qt))))
    ) {
      matchedTitleOrAuthorTokens++;
    }
  }

  // Combined "Title + Author" match (e.g. "Atomic Habits James Clear", "Godaan Premchand", "Middlemarch George Eliot")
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

  const authorPhrase = hasRealAuthor && (naRev.includes(nq) || na.includes(nq));
  const authorTokenHits = hasRealAuthor
    ? qTokens.filter((qt) => authorWords.includes(qt) || naRev.includes(qt) || na.includes(qt)).length
    : 0;

  // Fuzzy rescue when 1+ tokens matched literally and remaining tokens match with minor typos
  const allCombinedWords = hasRealAuthor ? [...titleWords, ...authorWords] : titleWords;
  let fuzzyCombinedMatched = 0;
  let fuzzyPenaltySum = 0;
  for (const qt of qTokens) {
    if (
      titleWords.includes(qt) ||
      titleWords.some((tw) => tw.startsWith(qt)) ||
      (qt.length >= 4 && nt.includes(qt)) ||
      (hasRealAuthor && (authorWords.includes(qt) || authorWords.some((aw) => aw.startsWith(qt))))
    ) {
      fuzzyCombinedMatched++;
    } else {
      const fz = fuzzyTokenMatchAgainstWords(qt, allCombinedWords);
      if (fz.matched) {
        fuzzyCombinedMatched++;
        fuzzyPenaltySum += fz.penalty;
      }
    }
  }

  if (matchedPrefixTokens > 0 || authorPhrase || authorTokenHits > 0) {
    if (fuzzyCombinedMatched === qTokens.length && fuzzyPenaltySum > 0) {
      return {
        matchType: 'phrase',
        score: Math.max(18_000, 34_000 - fuzzyPenaltySum * 2_200 - Math.min(800, nt.length * 4)),
      };
    }
    const titleRatio = matchedPrefixTokens / qTokens.length;
    const authorBonus = authorPhrase ? 16_000 : (authorTokenHits / qTokens.length) * 6_500;
    return {
      matchType: 'partial',
      score: Math.round(titleRatio * 12_000 + matchedWordTokens * 600 + authorBonus),
    };
  }

  const requiredFuzzy = qTokens.length <= 2 ? qTokens.length : Math.ceil(qTokens.length * 0.75);
  if (fuzzyCombinedMatched >= requiredFuzzy && fuzzyCombinedMatched > 0) {
    const ratio = fuzzyCombinedMatched / qTokens.length;
    return {
      matchType: 'partial',
      score: Math.max(3_500, Math.round(14_500 * ratio - fuzzyPenaltySum * 1_600)),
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
  /(?:\b(?:vol(?:ume)?s?|v|pt|part|tome|bk|book|bhag|khand|kanda|parva|jild|hissa|teil|band|fasc(?:icle)?)\s*\.?\s*(?:xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})\b|(?:भाग|खण्ड|खंड|पर्व|अध्याय|جلد|حصہ|باب)\s*[-–:.]?\s*(?:[०-९]{1,3}|[۰-۹]{1,3}|[٠-٩]{1,3}|\d{1,3}))/i;

const ROMAN_VOLUME_MAP: Record<string, string> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
  xvii: '17',
  xviii: '18',
  xix: '19',
  xx: '20',
};

function normalizeIndicDigitsToAscii(raw: string): string {
  return (raw || '')
    .replace(/[\u0966-\u096f]/g, (ch) => String(ch.charCodeAt(0) - 0x0966))
    .replace(/[\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

function normalizeVolumeUnitPrefix(prefix: string): string {
  const clean = (prefix || '').toLowerCase().replace(/[.:\s-]+/g, '');
  if (!clean || clean === 'v' || clean === 'vol' || clean === 'volume' || clean === 'volumes' || clean === 'tome' || clean === 'band' || clean === 'teil') {
    return 'vol';
  }
  if (clean === 'pt' || clean === 'part' || clean === 'fasc' || clean === 'fascicle' || clean === 'hissa' || prefix === 'حصہ') {
    return 'part';
  }
  if (clean === 'bk' || clean === 'book') return 'book';
  if (clean === 'bhag' || prefix === 'भाग') return 'bhag';
  if (clean === 'khand' || clean === 'kanda' || prefix === 'खण्ड' || prefix === 'खंड') return 'khand';
  if (clean === 'parva' || prefix === 'पर्व') return 'parva';
  if (clean === 'jild' || prefix === 'جلد') return 'jild';
  if (prefix === 'अध्याय') return 'chapter';
  if (prefix === 'باب') return 'bab';
  return clean;
}

function normalizeVolumeNumberToken(numRaw: string): string {
  const ascii = normalizeIndicDigitsToAscii((numRaw || '').trim().toLowerCase());
  if (!ascii) return '';
  if (ROMAN_VOLUME_MAP[ascii]) return ROMAN_VOLUME_MAP[ascii];
  const parsedInt = Number.parseInt(ascii, 10);
  if (!Number.isNaN(parsedInt) && String(parsedInt) === ascii.replace(/^0+/, '') || /^\d+$/.test(ascii)) {
    return String(Number.parseInt(ascii, 10));
  }
  return ascii;
}

/**
 * Extracts a canonical volume/part identity key such as "vol-1", "part-2", "bhag-3"
 * so multi-volume works stay distinct across searches while duplicate copies of the
 * exact same volume ("Vol. I" vs "Vol. 1") still merge cleanly.
 */
export function extractNormalizedVolumeKey(
  title?: string,
  volume?: string | string[] | number,
  iaId?: string
): string {
  const rawVol = Array.isArray(volume) ? volume[0] : volume !== undefined ? String(volume) : '';
  const cleanVol = normalizeIndicDigitsToAscii(rawVol).trim();
  if (
    cleanVol &&
    !EXPLICIT_MULTI_VOLUME_COMPLETE_RE.test(cleanVol) &&
    !/^\d+\s*[-–]\s*\d+$/.test(cleanVol) &&
    !/^all$/i.test(cleanVol)
  ) {
    const bareNumMatch = cleanVol.match(/^(xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})$/i);
    if (bareNumMatch) {
      return `vol-${normalizeVolumeNumberToken(bareNumMatch[1])}`;
    }
    const latinVolMatch = cleanVol.match(
      /(?:^|\b)(vol(?:ume)?s?|v|pt|part|tome|bk|book|bhag|khand|kanda|parva|jild|hissa|teil|band|fasc(?:icle)?)\s*\.?\s*(xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})\b/i
    );
    if (latinVolMatch) {
      return `${normalizeVolumeUnitPrefix(latinVolMatch[1])}-${normalizeVolumeNumberToken(latinVolMatch[2])}`;
    }
    const indicVolMatch = rawVol.match(
      /(भाग|खण्ड|खंड|पर्व|अध्याय|جلد|حصہ|باب)\s*[-–:.]?\s*([०-९]{1,3}|[۰-۹]{1,3}|[٠-٩]{1,3}|\d{1,3})/u
    );
    if (indicVolMatch) {
      return `${normalizeVolumeUnitPrefix(indicVolMatch[1])}-${normalizeVolumeNumberToken(indicVolMatch[2])}`;
    }
  }

  const rawTitle = (title || '').trim();
  if (rawTitle && !EXPLICIT_MULTI_VOLUME_COMPLETE_RE.test(rawTitle)) {
    const latinTitleMatch = rawTitle.match(
      /\b(vol(?:ume)?s?|v|pt|part|tome|bk|book|bhag|khand|kanda|parva|jild|hissa|teil|band|fasc(?:icle)?)\s*\.?\s*(xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})\b/i
    );
    if (latinTitleMatch) {
      return `${normalizeVolumeUnitPrefix(latinTitleMatch[1])}-${normalizeVolumeNumberToken(latinTitleMatch[2])}`;
    }
    const indicTitleMatch = rawTitle.match(
      /(भाग|खण्ड|खंड|पर्व|अध्याय|جلد|حصہ|باب)\s*[-–:.]?\s*([०-९]{1,3}|[۰-۹]{1,3}|[٠-٩]{1,3}|\d{1,3})/u
    );
    if (indicTitleMatch) {
      return `${normalizeVolumeUnitPrefix(indicTitleMatch[1])}-${normalizeVolumeNumberToken(indicTitleMatch[2])}`;
    }
  }

  const cleanIa = (iaId || '').trim();
  if (cleanIa) {
    const iaVolMatch = cleanIa.match(
      /(?:^|[_-])(vol|pt|part|v|tome|bk|bhag|khand|jild)[._-]?(\d{1,3}|xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3})(?:$|[_-])/i
    );
    if (iaVolMatch) {
      return `${normalizeVolumeUnitPrefix(iaVolMatch[1])}-${normalizeVolumeNumberToken(iaVolMatch[2])}`;
    }
  }

  return '';
}

export function formatVolumeBadgeLabel(
  volumeInfo?: string,
  title?: string,
  iaId?: string
): string | undefined {
  const cleanVol = (volumeInfo || '').trim();
  if (cleanVol) {
    if (/^\d{1,3}$/.test(cleanVol)) return `Vol. ${cleanVol}`;
    if (/^(?:i{1,3}|iv|vi{0,3}|x|xi{0,3})$/i.test(cleanVol)) return `Vol. ${cleanVol.toUpperCase()}`;
    return cleanVol;
  }
  const key = extractNormalizedVolumeKey(title, undefined, iaId);
  if (!key) return undefined;
  const [unit, num] = key.split('-');
  if (!num) return undefined;
  const labelMap: Record<string, string> = {
    vol: 'Vol.',
    part: 'Part',
    book: 'Book',
    bhag: 'Bhag',
    khand: 'Khand',
    parva: 'Parva',
    jild: 'Jild',
    chapter: 'Chapter',
    bab: 'Bab',
  };
  return `${labelMap[unit] || 'Vol.'} ${num}`;
}

/**
 * Strips trailing/bracketed volume, part, bhag, khand, or jild descriptors from a title
 * so all installments of a multi-volume work group cleanly under one canonical parent title.
 */
export function extractParentBookTitle(title?: string): string {
  const raw = (title || '').replace(/\.(pdf|epub|txt|djvu)\b/gi, '').trim();
  if (!raw) return 'Untitled Work';

  if (EXPLICIT_MULTI_VOLUME_COMPLETE_RE.test(raw)) {
    return raw.replace(/\s+/g, ' ').trim();
  }

  let stripped = raw
    // Bracketed or parenthesized volume designations: "(Vol. 2)", "[Part III]"
    .replace(
      /\s*[\[(]\s*(?:(?:vol(?:ume)?s?|v|pt|part|tome|bk|book|bhag|khand|kanda|parva|jild|hissa|teil|band|fasc(?:icle)?)\s*\.?\s*(?:xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})|(?:भाग|खण्ड|खंड|पर्व|अध्याय|جلد|حصہ|باب)\s*[-–:.]?\s*(?:[०-९]{1,3}|[۰-۹]{1,3}|[٠-٩]{1,3}|\d{1,3}))\s*[\])]/giu,
      ''
    )
    // Delimited or trailing volume segments: ": Vol. I", "- Part 3", "भाग ४"
    .replace(
      /\s*[,;:|–—-]?\s*(?:\b(?:vol(?:ume)?s?|v|pt|part|tome|bk|book|bhag|khand|kanda|parva|jild|hissa|teil|band|fasc(?:icle)?)\s*\.?\s*(?:xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3}|\d{1,3})\b|(?:भाग|खण्ड|खंड|पर्व|अध्याय|جلد|حصہ|باب)\s*[-–:.]?\s*(?:[०-९]{1,3}|[۰-۹]{1,3}|[٠-٩]{1,3}|\d{1,3}))\s*(?:of\s+\d+\s*)?$/iu,
      ''
    )
    .replace(/[\s,:;|–—-]+$/g, '')
    .trim();

  if (!stripped || stripped.length < 2) {
    stripped = raw;
  }
  return stripped.replace(/\s+/g, ' ');
}

export function extractVolumeSortOrder(
  title?: string,
  volume?: string | string[] | number,
  iaId?: string
): number {
  const key = extractNormalizedVolumeKey(title, volume, iaId);
  if (!key) return 0;
  const parts = key.split('-');
  const n = Number.parseInt(parts[parts.length - 1] || '', 10);
  return Number.isNaN(n) ? 0 : n;
}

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
    const asciiVol = normalizeIndicDigitsToAscii(cleanVol);
    const isCompleteRange =
      EXPLICIT_MULTI_VOLUME_COMPLETE_RE.test(asciiVol) ||
      /^\d+\s*[-–]\s*\d+$/.test(asciiVol) ||
      /^all$/i.test(asciiVol);
    if (
      !isCompleteRange &&
      (/^(?:\d{1,3}|xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|x|ix|i{1,3}|iv|vi{0,3})$/i.test(asciiVol) ||
        PARTIAL_VOLUME_RE.test(cleanVol))
    ) {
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
    const iaVolMatch = cleanIa.match(
      /(?:^|[_-])(?:vol|pt|part|v|tome|bk|bhag|khand|jild)[._-]?(\d{1,3}|i{1,3}|iv|vi{0,3})(?:$|[_-])/i
    );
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

export function scoreDirectFormatLinkQuality(
  url?: string,
  kind: 'pdf' | 'epub' | 'txt' = 'pdf'
): number {
  if (!url) return -50_000;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();
    let score = 0;

    score += parsed.protocol === 'https:' ? 600 : 100;

    // Fast, direct, unthrottled open-access CDNs
    if (
      host.includes('standardebooks.org') ||
      host.includes('assets.openstax.org') ||
      host.includes('gutenberg.org') ||
      host.includes('arxiv.org')
    ) {
      score += 1_200;
    } else if (
      host.includes('downloads.libretexts.org') ||
      host.includes('library.oapen.org') ||
      host.includes('directory.doabooks.org') ||
      host.includes('storyweaver.org.in') ||
      host.includes('core.ac.uk') ||
      host.includes('archives-ouvertes.fr')
    ) {
      score += 1_050;
    } else if (host.includes('archive.org') && pathLower.startsWith('/download/')) {
      score += 950;
    } else if (host.includes('ncbi.nlm.nih.gov') || host.includes('ebi.ac.uk')) {
      score += 800;
    } else if (host.includes('books.google.') || host.includes('googleusercontent.com')) {
      score -= 8_000;
    }

    if (kind === 'pdf' && /\.pdf(?:$|\?)/i.test(pathLower)) {
      score += 800;
    } else if (kind === 'epub' && /\.epub(?:\.|$)/i.test(pathLower)) {
      score += 800;
    } else if (kind === 'txt' && /(?:\.txt|_djvu\.txt|\.utf-8)(?:$|\?)/i.test(pathLower)) {
      score += 650;
    }

    if (parsed.search && !host.includes('wikisource.org') && !host.includes('ncbi.nlm.nih.gov')) {
      score -= 150;
    }

    return score;
  } catch {
    return -50_000;
  }
}

export function scorePdfEditionQuality(book: WorldBookResult, query = ''): number {
  const hasPdf = Boolean(book.formats?.pdf);
  const hasIa = Boolean(book.iaIdentifier);
  if (!hasPdf && !hasIa) return -50_000;

  let score = hasPdf ? 4_000 : 1_500;
  if (hasPdf) {
    score += Math.round(scoreDirectFormatLinkQuality(book.formats.pdf, 'pdf') * 0.45);
  }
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

const EDUCATION_TIER_SOURCE_AFFINITY: Record<string, readonly string[]> = {
  'Junior & Primary (Class 1–5)': ['StoryWeaver', 'NCERT Books', 'Internet Archive', 'Wikisource'],
  'Middle & High School (Class 6–10)': ['NCERT Books', 'Internet Archive', 'Open Library', 'Wikisource', 'StoryWeaver'],
  'Senior Secondary (Class 11–12)': ['NCERT Books', 'OpenStax', 'LibreTexts', 'Internet Archive'],
  'Undergraduate & Postgraduate': ['OpenStax', 'LibreTexts', 'OAPEN / DOAB', 'CORE Open', 'Internet Archive'],
  'Research, PhD & Theses': ['arXiv Open', 'CORE Open', 'OAPEN / DOAB', 'NCBI / Europe PMC'],
  'Competitive Exams & GK': ['NCERT Books', 'Internet Archive', 'Open Library', 'Wikisource'],
};

const CORE_EDUCATION_LANGUAGES = new Set(['hi', 'ur', 'sa', 'en']);

export function scoreWorldBookRelevance(
  book: WorldBookResult,
  query: string,
  category: string,
  preferredLang = 'all'
): number {
  const expansion = expandStudentSearchQuery(query, category);
  const scoringQuery = expansion.isExpandedEducationQuery ? expansion.coreQuery : query;
  const { score: titleScore } = classifyTitleMatch(book.title, book.author, scoringQuery);
  const catEval = computeCategoryScore(book, category);
  const categoryScore = catEval.score;
  const isStreamable = Boolean(
    book.formats.pdf || book.formats.epub || book.formats.txt || book.iaIdentifier
  );
  const formatScore =
    (isStreamable ? 900 : 0) +
    (book.formats.pdf && !isWeakExternalPdfUrl(book.formats.pdf) ? 450 : book.formats.pdf ? 50 : 0) +
    (book.formats.epub ? 300 : 0) +
    (book.formats.txt ? 150 : 0);
  const partialPenalty = isPartialVolumeBook(book, scoringQuery) ? -4_500 : 0;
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

  // Boost books matching Think & Search expanded textbook/subject concepts
  let expansionBonus = 0;
  if (expansion.isExpandedEducationQuery) {
    const titleLower = normalizeSearchText(book.title || '');
    const subjLower = normalizeSearchText((book.subjects || []).join(' '));
    const descLower = normalizeSearchText((book.description || '').slice(0, 300));
    const hay = `${titleLower} ${subjLower} ${descLower}`;
    for (const term of expansion.expandedTerms.slice(0, 10)) {
      const nt = normalizeSearchText(term);
      if (!nt) continue;
      if (titleLower.includes(nt)) expansionBonus += 3_200;
      else if (subjLower.includes(nt)) expansionBonus += 1_800;
      else if (hay.includes(nt)) expansionBonus += 600;
    }
    expansionBonus = Math.min(24_000, expansionBonus);
  }

  // Boost results matching selected Education Level & high-yield educational repositories
  let educationLevelBonus = 0;
  const activeEduTier =
    category && EDUCATION_TIER_SOURCE_AFFINITY[category]
      ? category
      : expansion.inferredCategory && EDUCATION_TIER_SOURCE_AFFINITY[expansion.inferredCategory]
      ? expansion.inferredCategory
      : '';
  if (activeEduTier) {
    const tierCatMatches =
      activeEduTier === category
        ? catEval.matches
        : computeCategoryScore(book, activeEduTier).matches;
    const bookTagsTier =
      book.category === activeEduTier ||
      (book.subjects || []).some((s) => normalizeSearchText(s) === normalizeSearchText(activeEduTier));
    if (tierCatMatches || bookTagsTier) {
      educationLevelBonus += 6_500;
    }
    const preferredSources = EDUCATION_TIER_SOURCE_AFFINITY[activeEduTier] || [];
    if ((book.sources || []).some((s) => preferredSources.includes(s))) {
      educationLevelBonus += 2_200;
    }
  }

  // Boost results matching explicitly selected or query-inferred Language (Hindi, English, Urdu, Sanskrit, etc.)
  let languageBonus = 0;
  const bookLang = normalizeWorldLanguageCode(book.language || '');
  const rawPreferred = (preferredLang || 'all').trim().toLowerCase();
  const explicitLang = rawPreferred && rawPreferred !== 'all' ? normalizeWorldLanguageCode(rawPreferred) : '';
  const inferredLang = expansion.inferredLang ? normalizeWorldLanguageCode(expansion.inferredLang) : '';

  if (explicitLang && explicitLang !== 'all') {
    const langMatches =
      bookLang === explicitLang ||
      (explicitLang.startsWith('zh') && bookLang.startsWith('zh'));
    languageBonus += langMatches ? 8_500 : -1_500;
  } else if (inferredLang && inferredLang !== 'all') {
    const inferredMatches =
      bookLang === inferredLang ||
      (inferredLang.startsWith('zh') && bookLang.startsWith('zh'));
    languageBonus += inferredMatches ? 7_500 : 0;
  } else if (CORE_EDUCATION_LANGUAGES.has(bookLang)) {
    languageBonus += bookLang === 'en' ? 350 : activeEduTier ? 650 : 450;
  }

  return (
    titleScore +
    categoryScore +
    expansionBonus +
    educationLevelBonus +
    languageBonus +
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
  edition?: string;
  volumeInfo?: string;
  partInfo?: string;
  publisher?: string;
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
    const authMatch = normalizeAuthorNameForMatch(item.author || '');
    const authorHay = normalizeSearchText(
      [item.author || '', authMatch.reversed, authMatch.normalized, authMatch.dedupKey].join(' ')
    );
    return textMatchesNormalizedTokens(authorHay, nq, qTokens);
  }
  if (scope === 'language') {
    return textMatchesNormalizedTokens(
      normalizeSearchText(buildLanguageSearchTerms(item.language)),
      nq,
      qTokens
    );
  }

  const authMatch = normalizeAuthorNameForMatch(item.author || '');
  const combined = normalizeSearchText(
    [
      item.title || '',
      item.author || '',
      authMatch.reversed,
      buildLanguageSearchTerms(item.language),
      item.category || '',
      item.edition || '',
      item.volumeInfo || '',
      item.partInfo || '',
      item.publisher || '',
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
    if (top && top.score >= 900) {
      return { primaryGenre: top.category, source: 'query' };
    }
    if (!hasValidSelected) {
      const expanded = expandStudentSearchQuery(cleanQuery, 'All Books');
      if (expanded.inferredCategory && categories.includes(expanded.inferredCategory)) {
        return { primaryGenre: expanded.inferredCategory, source: 'query' };
      }
      if (top && top.score >= 450) {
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

const EDITION_LABEL_RE =
  /\b(\d+(?:st|nd|rd|th)\s+ed(?:ition)?|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|revised|enlarged|expanded|updated|annotated|illustrated|critical|complete|abridged|unabridged|new|standard|student|centenary|definitive|collector'?s|bilingual|pocket|original|classic)\s+ed(?:ition)?|complete\s+works)\b/i;

export function extractEditionLabel(title?: string, rawEdition?: string): string | undefined {
  const cleanRaw = (rawEdition || '').trim();
  if (cleanRaw && !/^\d+\s+editions$/i.test(cleanRaw)) return cleanRaw;
  const m = (title || '').match(EDITION_LABEL_RE);
  if (m) return m[1];
  return cleanRaw || undefined;
}

const ORDINAL_EDITION_WORD_MAP: Record<string, string> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
};

export function extractNormalizedEditionKey(title?: string, rawEdition?: string): string {
  const cleanRaw = (rawEdition || '').trim();
  const candidate =
    cleanRaw && !/^\d+\s+editions$/i.test(cleanRaw)
      ? cleanRaw
      : (title || '').match(EDITION_LABEL_RE)?.[1] || '';
  if (!candidate) return '';

  const lower = normalizeSearchText(candidate)
    .replace(/\beditions?\b/g, 'ed')
    .replace(/\bed\b/g, '')
    .trim();
  if (!lower) return '';

  const numMatch = lower.match(/^(\d+)(?:st|nd|rd|th)?$/);
  if (numMatch) return `ed-${Number.parseInt(numMatch[1], 10)}`;

  if (ORDINAL_EDITION_WORD_MAP[lower]) {
    return `ed-${ORDINAL_EDITION_WORD_MAP[lower]}`;
  }

  return `ed-${lower.replace(/\s+/g, '-')}`;
}

export function classifyBookFormats(
  book: Pick<
    WorldBookResult,
    'formats' | 'iaIdentifier' | 'availableFormats' | 'scanInfo' | 'subjects' | 'sources' | 'pageCountSource'
  >
): {
  availableFormats: BookFormatKind[];
  isScanned: boolean;
  hasSearchableText: boolean;
} {
  const fmts = new Set<BookFormatKind>(book.availableFormats || []);
  const hasPdf = Boolean(book.formats?.pdf || book.iaIdentifier);
  const hasEpub = Boolean(book.formats?.epub);
  const hasTxt = Boolean(book.formats?.txt);

  const subjText = (book.subjects || []).join(' ').toLowerCase();
  const inferredScanned =
    Boolean(book.scanInfo?.isScanned) ||
    book.pageCountSource === 'ia-imagecount' ||
    book.sources?.includes('Wikimedia Commons') ||
    book.sources?.includes('Library of Congress') ||
    subjText.includes('scanned book') ||
    subjText.includes('original scan');

  const hasSearchableText =
    book.scanInfo?.hasSearchableText ??
    Boolean(
      hasTxt ||
        hasEpub ||
        (hasPdf && !inferredScanned) ||
        book.scanInfo?.ocrAvailable
    );

  if (hasPdf) {
    fmts.add('pdf');
    if (inferredScanned) {
      fmts.add('scanned_pdf');
    }
    if (hasSearchableText) {
      fmts.add('searchable_pdf');
    }
  }
  if (hasEpub) fmts.add('epub');
  if (hasTxt) fmts.add('txt');

  return {
    availableFormats: Array.from(fmts),
    isScanned: inferredScanned,
    hasSearchableText,
  };
}

export function resolveBookAccessInfo(
  book: Pick<WorldBookResult, 'sources' | 'formats' | 'previewUrl' | 'accessInfo' | 'subjects'>
): BookAccessInfo {
  if (book.accessInfo) return book.accessInfo;
  const hasDirectFile = Boolean(book.formats?.pdf || book.formats?.epub || book.formats?.txt);
  const primarySource = book.sources?.[0] || '';
  const isOpenLicenseRepo =
    primarySource === 'OpenStax' ||
    primarySource === 'LibreTexts' ||
    primarySource === 'OAPEN / DOAB' ||
    primarySource === 'arXiv Open' ||
    primarySource === 'NCBI / Europe PMC' ||
    primarySource === 'CORE Open' ||
    primarySource === 'StoryWeaver';

  const isPublicDomainRepo =
    primarySource === 'Gutendex' ||
    primarySource === 'Standard Ebooks' ||
    primarySource === 'Wikisource' ||
    primarySource === 'Wikimedia Commons' ||
    primarySource === 'Library of Congress';

  const accessType: BookAccessType = hasDirectFile
    ? isOpenLicenseRepo
      ? 'open_license'
      : 'free_open'
    : book.previewUrl
    ? 'preview_only'
    : 'borrow_or_paid';

  const licenseLabel = isPublicDomainRepo
    ? `Public Domain · ${primarySource}`
    : isOpenLicenseRepo
    ? `Open Access License · ${primarySource}`
    : hasDirectFile
    ? `Free Legal Access · ${primarySource || 'Open Archive'}`
    : 'Preview Only · Publisher Rights';

  return {
    accessType,
    licenseLabel,
    isDownloadable: hasDirectFile,
    legalAccessUrl:
      book.formats?.pdf || book.formats?.epub || book.formats?.txt || book.previewUrl,
  };
}

export type GranularFormatFilter =
  | 'all'
  | 'pdf'
  | 'searchable_pdf'
  | 'scanned_pdf'
  | 'epub'
  | 'txt'
  | 'epub_txt';

export type YearPresetFilter = 'all' | 'recent_5' | '2000_plus' | '1950_1999' | 'pre_1950';
export type PageCountRangeFilter = 'all' | 'short' | 'medium' | 'long';
export type VolumeModeFilter = 'all' | 'multi_volume' | 'single_volume';
export type AccessFilterMode = 'all' | 'free_open' | 'open_license' | 'preview_only';
export type AvailabilityFilterMode = 'all' | 'downloadable' | 'online_readable' | 'ocr_searchable';

export interface WorldBooksAdvancedFilters {
  authorQuery?: string;
  subjectQuery?: string;
  publisherQuery?: string;
  yearPreset?: YearPresetFilter;
  yearFrom?: number;
  yearTo?: number;
  granularFormat?: GranularFormatFilter;
  pageCountRange?: PageCountRangeFilter;
  volumeMode?: VolumeModeFilter;
  volumeQuery?: string;
  accessType?: AccessFilterMode;
  availability?: AvailabilityFilterMode;
}

export function filterWorldBooksAdvanced(
  books: WorldBookResult[],
  filters: WorldBooksAdvancedFilters
): WorldBookResult[] {
  const cleanAuthor = normalizeSearchText(filters.authorQuery || '');
  const cleanSubject = normalizeSearchText(filters.subjectQuery || '');
  const cleanPublisher = normalizeSearchText(filters.publisherQuery || '');
  const cleanVol = normalizeSearchText(filters.volumeQuery || '');
  const yearPreset = filters.yearPreset || 'all';
  const granularFormat = filters.granularFormat || 'all';
  const pageCountRange = filters.pageCountRange || 'all';
  const volumeMode = filters.volumeMode || 'all';
  const accessType = filters.accessType || 'all';
  const availability = filters.availability || 'all';

  const currentYear = new Date().getUTCFullYear();

  return books.filter((book) => {
    if (cleanAuthor) {
      const authHay = normalizeSearchText(`${book.author || ''} ${book.authorDetails || ''}`);
      if (!authHay.includes(cleanAuthor)) return false;
    }

    if (cleanSubject) {
      const subjHay = normalizeSearchText(
        `${(book.subjects || []).join(' ')} ${book.category || ''} ${book.title || ''}`
      );
      if (!subjHay.includes(cleanSubject)) return false;
    }

    if (cleanPublisher) {
      const pubHay = normalizeSearchText(`${book.publisher || ''} ${(book.sources || []).join(' ')}`);
      if (!pubHay.includes(cleanPublisher)) return false;
    }

    if (yearPreset !== 'all' || filters.yearFrom !== undefined || filters.yearTo !== undefined) {
      const yr = book.publishedYear;
      if (!yr) return false;
      if (filters.yearFrom !== undefined && yr < filters.yearFrom) return false;
      if (filters.yearTo !== undefined && yr > filters.yearTo) return false;
      if (yearPreset === 'recent_5' && yr < currentYear - 5) return false;
      if (yearPreset === '2000_plus' && yr < 2000) return false;
      if (yearPreset === '1950_1999' && (yr < 1950 || yr > 1999)) return false;
      if (yearPreset === 'pre_1950' && yr >= 1950) return false;
    }

    const fmtSummary = classifyBookFormats(book);
    if (granularFormat !== 'all') {
      if (granularFormat === 'pdf') {
        if (!book.formats?.pdf && !book.iaIdentifier) return false;
      } else if (granularFormat === 'epub_txt') {
        if (!book.formats?.epub && !book.formats?.txt) return false;
      } else if (!fmtSummary.availableFormats.includes(granularFormat)) {
        return false;
      }
    }

    if (pageCountRange !== 'all') {
      const pages = book.pageCount;
      if (!pages || pages <= 0) return false;
      if (pageCountRange === 'short' && pages >= 100) return false;
      if (pageCountRange === 'medium' && (pages < 100 || pages > 300)) return false;
      if (pageCountRange === 'long' && pages <= 300) return false;
    }

    const volKey = extractNormalizedVolumeKey(book.title, book.volumeInfo, book.iaIdentifier);
    const hasVol = Boolean(volKey || book.volumeInfo || book.partInfo || book.isPartialVolume);
    if (volumeMode === 'multi_volume' && !hasVol) return false;
    if (volumeMode === 'single_volume' && hasVol) return false;
    if (cleanVol) {
      const volHay = normalizeSearchText(
        `${book.volumeInfo || ''} ${book.partInfo || ''} ${volKey} ${book.title || ''}`
      );
      if (!volHay.includes(cleanVol)) return false;
    }

    const access = resolveBookAccessInfo(book);
    if (accessType !== 'all' && access.accessType !== accessType) {
      return false;
    }

    if (availability === 'downloadable') {
      if (!access.isDownloadable) return false;
    } else if (availability === 'online_readable') {
      if (!access.isDownloadable && !book.previewUrl && !book.iaIdentifier) return false;
    } else if (availability === 'ocr_searchable') {
      if (!fmtSummary.hasSearchableText && !book.scanInfo?.ocrAvailable) return false;
    }

    return true;
  });
}


