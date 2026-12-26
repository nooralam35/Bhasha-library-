export type AppTab = 'welcome' | 'world' | 'reader' | 'library' | 'export' | 'quran' | 'store';

export type ReaderSubTab = 'original' | 'translated' | 'chapters' | 'converter';

export type TranslationMode = 'free' | 'tutor' | 'literal' | 'literary' | 'transliterate';

export interface LiteraryStyleAnalysis {
  tone: string;
  sentenceStructure: string;
  emotionalDepth: string;
  authorVoice: string;
  cadenceNotes?: string;
}

export interface LiteraryRewriteResult {
  analysis: LiteraryStyleAnalysis;
  rewrittenText: string;
  sourceLang?: string;
  targetLang?: string;
}

export type VoiceMode = 'neural' | 'system';

export type SleepTimerOption = 'off' | 'chapter' | `${number}`;

export type StudioVoiceCategory = 'teacher' | 'narrator' | 'energetic';
export type StudioTone = 'calm' | 'balanced' | 'teacher';
export type NeuralVoiceModel =
  | 'Achernar'
  | 'Achird'
  | 'Algenib'
  | 'Algieba'
  | 'Alnilam'
  | 'Aoede'
  | 'Autonoe'
  | 'Callirrhoe'
  | 'Charon'
  | 'Despina'
  | 'Enceladus'
  | 'Erinome'
  | 'Fenrir'
  | 'Gacrux'
  | 'Iapetus'
  | 'Kore'
  | 'Laomedeia'
  | 'Leda'
  | 'Orus'
  | 'Puck'
  | 'Pulcherrima'
  | 'Rasalgethi'
  | 'Sadachbia'
  | 'Sadaltager'
  | 'Schedar'
  | 'Sulafat'
  | 'Umbriel'
  | 'Vindemiatrix'
  | 'Zephyr'
  | 'Zubenelgenubi';

export interface VoicePersona {
  id: string;
  name?: string;
  label: string;
  nativeBadge?: string;
  roleTag?: string;
  studioCategory?: StudioVoiceCategory;
  defaultTone?: StudioTone;
  neuralVoiceName?: NeuralVoiceModel;
  fallbackVoiceName?: NeuralVoiceModel;
  modulationStyle?: string;
  tags?: string[];
  description?: string;
  gender: 'female' | 'male';
  pitchOffset: number;
  rateMultiplier: number;
  defaultPitch?: number;
  defaultVolume?: number;
  preferredLangCode?: string;
  isCustom?: boolean;
}

export interface DockModuleConfig {
  showTimeline: boolean;
  showSpeed: boolean;
  showPitch: boolean;
  showVolume: boolean;
  showPersona: boolean;
  showVoiceModeToggle: boolean;
  showVoiceSelector: boolean;
  showCounter: boolean;
  showAudioDownload: boolean;
  showSleepTimer: boolean;
  showVoiceTranslator: boolean;
  showAmbientMixer: boolean;
}

export interface AmbientSoundSettings {
  enabled: boolean;
  onlyDuringNarration: boolean;
  rain: number;
  library: number;
  fireplace: number;
}

export interface LanguageOption {
  code: string;
  name: string;
  label: string;
  shortLabel: string;
  speechLang: string;
  rtl?: boolean;
  ocrLang?: string;
  isIndian?: boolean;
}

export const WORLD_BOOK_CATEGORIES: string[] = [
  'All Books',
  'Junior & Primary (Class 1–5)',
  'Middle & High School (Class 6–10)',
  'Senior Secondary (Class 11–12)',
  'Undergraduate & Postgraduate',
  'Research, PhD & Theses',
  'Competitive Exams & GK',
  'Tech & Programming',
  'Business & Finance',
  'Science',
  'World History',
  'Classic Fiction',
  'Self-Help',
  'Adventure & Thrillers',
  'Arts, Cinema & Photography',
  'Kids Books',
  'Graphic Novels & Manga',
  'Mystery, Crime & Suspense',
  'Exam Preparation',
  'Sci-Fi & Fantasy',
  'World Maps & Atlases',
  'Medical Textbooks',
  'Spirituality & Religion',
  'School Textbooks',
  'Travel Guides',
  'Philosophy',
  'Biography & Memoirs',
  'Psychology',
  'Poetry',
  'Drama & Theatre',
  'Indian Literature',
  'World Mythology',
  'Physics & Astronomy',
  'Mathematics',
  'Computer Science & AI',
  'Law & Constitution',
  'Political Science',
  'Sociology',
  'Music & Performing Arts',
  'Horror & Gothic',
  'Romance',
  'Short Stories',
  'Essays & Rhetoric',
  'Nature & Ecology',
  'Agriculture & Botany',
  'Reference & Dictionaries',
];

export interface GenreGroup {
  id: string;
  label: string;
  categories: string[];
}

export const WORLD_BOOK_GENRE_GROUPS: GenreGroup[] = [
  { id: 'all', label: 'All Genres', categories: WORLD_BOOK_CATEGORIES },
  {
    id: 'education',
    label: 'Education & Study',
    categories: [
      'Junior & Primary (Class 1–5)',
      'Middle & High School (Class 6–10)',
      'Senior Secondary (Class 11–12)',
      'Undergraduate & Postgraduate',
      'Research, PhD & Theses',
      'Competitive Exams & GK',
      'School Textbooks',
      'Exam Preparation',
      'Medical Textbooks',
      'Law & Constitution',
      'Mathematics',
      'Reference & Dictionaries',
    ],
  },
  {
    id: 'fiction',
    label: 'Fiction & Stories',
    categories: [
      'Classic Fiction',
      'Adventure & Thrillers',
      'Mystery, Crime & Suspense',
      'Sci-Fi & Fantasy',
      'Kids Books',
      'Graphic Novels & Manga',
      'Poetry',
      'Drama & Theatre',
      'Horror & Gothic',
      'Romance',
      'Short Stories',
      'Indian Literature',
      'World Mythology',
    ],
  },
  {
    id: 'textbooks',
    label: 'Textbooks & Exams',
    categories: [
      'Exam Preparation',
      'Competitive Exams & GK',
      'School Textbooks',
      'Middle & High School (Class 6–10)',
      'Senior Secondary (Class 11–12)',
      'Undergraduate & Postgraduate',
      'Medical Textbooks',
      'Law & Constitution',
      'Reference & Dictionaries',
      'Mathematics',
    ],
  },
  {
    id: 'science',
    label: 'Science & Tech',
    categories: [
      'Tech & Programming',
      'Science',
      'Computer Science & AI',
      'Physics & Astronomy',
      'Mathematics',
      'Research, PhD & Theses',
      'Nature & Ecology',
      'Agriculture & Botany',
    ],
  },
  {
    id: 'history',
    label: 'History, Arts & Travel',
    categories: [
      'World History',
      'Arts, Cinema & Photography',
      'World Maps & Atlases',
      'Travel Guides',
      'Spirituality & Religion',
      'Philosophy',
      'Biography & Memoirs',
      'Music & Performing Arts',
      'Political Science',
      'Sociology',
      'Essays & Rhetoric',
    ],
  },
  {
    id: 'business',
    label: 'Business & Self-Help',
    categories: ['Business & Finance', 'Self-Help', 'Psychology'],
  },
];

export interface BookChapter {
  index: number;
  title: string;
  paragraphs: string[];
  wordCount: number;
  startPage?: number;
  endPage?: number;
}

export type DocumentMetadataStatus = 'complete' | 'estimated' | 'missing';

export interface BookRecord {
  id: string;
  title: string;
  author: string;
  language: string;
  category: string;
  format: 'pdf' | 'epub' | 'txt' | 'web';
  coverBlob?: Blob;
  coverSvgDataUrl?: string;
  rawPdfBlob?: Blob;
  directPrintNoOcr?: boolean;
  totalPages?: number;
  metadataStatus?: DocumentMetadataStatus;
  pageCountSource?: string;
  pageParagraphs?: string[][];
  chapters: BookChapter[];
  totalWords: number;
  sourceUrl?: string;
  createdAt: number;
}

export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  sentenceIndex: number;
  pageNumber?: number;
  percentage: number;
  updatedAt: number;
  targetLang?: string;
  translationMode?: TranslationMode;
  keepTechTerms?: boolean;
  simpleOutput?: boolean;
  readerSubTab?: 'original' | 'translated';
  isDualPane?: boolean;
  isTranslatedAudio?: boolean;
}

export interface BookmarkRecord {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  sentenceIndex: number;
  pageNumber?: number;
  excerpt: string;
  createdAt: number;
}

export interface VocabularyRecord {
  id: string;
  bookId: string;
  bookTitle: string;
  word: string;
  translation: string;
  sourceLang: string;
  targetLang: string;
  contextSentence: string;
  mastered: boolean;
  createdAt: number;
}

export interface WorldBookFormats {
  epub?: string;
  txt?: string;
  pdf?: string;
}

export type BookFormatKind =
  | 'pdf'
  | 'scanned_pdf'
  | 'searchable_pdf'
  | 'epub'
  | 'txt'
  | 'djvu'
  | 'html';

export interface BookScanInfo {
  isScanned: boolean;
  hasSearchableText: boolean;
  ocrAvailable: boolean;
  ocrSource?: string;
  ocrTextUrl?: string;
  textSnippet?: string;
}

export type BookAccessType =
  | 'free_open'
  | 'open_license'
  | 'preview_only'
  | 'borrow_or_paid';

export interface BookAccessInfo {
  accessType: BookAccessType;
  licenseLabel?: string;
  isDownloadable: boolean;
  copyrightNote?: string;
  legalAccessUrl?: string;
}

export interface QueryCorrectionInfo {
  originalQuery: string;
  correctedQuery: string;
  wasAutoCorrected: boolean;
  didYouMean?: string[];
  reason?: string;
}

export type WorldBookSource =
  | 'Gutendex'
  | 'Open Library'
  | 'Internet Archive'
  | 'Library of Congress'
  | 'OAPEN / DOAB'
  | 'OpenStax'
  | 'LibreTexts'
  | 'NCERT Books'
  | 'arXiv Open'
  | 'NCBI / Europe PMC'
  | 'CORE Open'
  | 'Standard Ebooks'
  | 'Google Books'
  | 'Wikisource'
  | 'StoryWeaver'
  | 'Wikimedia Commons'
  | 'Global Web Scan'
  | 'Direct Web';

export interface NormalizedWorldBook {
  id: string;
  title: string;
  author: string;
  language: string;
  year: number | null;
  pages: number | null;
  coverUrl: string | null;
  sourceName: string;
  category: string;
  pdfUrl: string | null;
  epubUrl: string | null;
  textUrl: string | null;
}

export interface WorldBookResult {
  id: string;
  title: string;
  author: string;
  subjects: string[];
  sources: WorldBookSource[];
  formats: WorldBookFormats;
  coverUrl?: string;
  language: string;
  downloadCount: number;
  iaIdentifier?: string;
  pageCount?: number;
  metadataStatus?: DocumentMetadataStatus;
  pageCountSource?: string;
  publishedYear?: number;
  rating?: number;
  previewUrl?: string;
  description?: string;
  authorDetails?: string;
  publisher?: string;
  edition?: string;
  volumeInfo?: string;
  partInfo?: string;
  isPartialVolume?: boolean;
  parentTitle?: string;
  seriesGroupKey?: string;
  volumeSortOrder?: number;
  category?: string;
  availableFormats?: BookFormatKind[];
  scanInfo?: BookScanInfo;
  accessInfo?: BookAccessInfo;
  normalized?: NormalizedWorldBook;
}

export interface AggregatedBookGroup {
  groupKey: string;
  parentTitle: string;
  author: string;
  primaryBook: WorldBookResult;
  installments: WorldBookResult[];
  isMultiVolume: boolean;
  totalDownloads: number;
}

export interface WordLookupState {
  word: string;
  contextSentence: string;
  sourceLang: string;
  targetLang: string;
  translation: string;
  loading: boolean;
  error?: string;
  x: number;
  y: number;
}

export type AffiliatePlatformId =
  | 'amazon'
  | 'flipkart'
  | 'meesho'
  | 'snapdeal'
  | 'bookswagon'
  | 'sapnaonline'
  | 'kitabwala'
  | 'google_play'
  | 'kindle'
  | 'whatsapp'
  | 'upi';

export type StoreCategory =
  | 'All Books'
  | 'School & NCERT (Class 1–12)'
  | 'Competitive Exams (JEE/NEET/UPSC)'
  | 'Self-Help & Business'
  | 'Literature & Classics'
  | 'Hindi & Urdu Books'
  | 'Tech & Coding'
  | 'Kids Books';

export interface StoreBook {
  id: string;
  title: string;
  author: string;
  isbn?: string;
  category: Exclude<StoreCategory, 'All Books'>;
  coverUrl?: string;
  mrp: number;
  price: number;
  badgeText?: string;
  description: string;
  inStock: boolean;
  rating?: number;
  language?: string;
  pages?: number;
  edition?: string;
  isBestSeller?: boolean;
  createdAt: number;
  customBuyUrls?: Partial<Record<Exclude<AffiliatePlatformId, 'whatsapp' | 'upi'>, string>>;
  directOrderUrl?: string;
}

export type ProPlanTier = 'free' | 'monthly' | 'yearly';

export interface ProSubscriptionState {
  isProUser: boolean;
  plan: ProPlanTier;
  activatedAt: number | null;
  paymentRef?: string;
}

export interface FeaturedStudyPick {
  id: string;
  title: string;
  author: string;
  subtitle: string;
  category: string;
  priceLabel: string;
  searchQuery: string;
  affiliateQuery: string;
  badgeText?: string;
  sponsored?: boolean;
}

export type RevenueEventType =
  | 'upgrade_click'
  | 'affiliate_click'
  | 'ad_impression'
  | 'direct_order_click';

export interface RevenueAnalyticsEvent {
  id: string;
  type: RevenueEventType;
  platform?: AffiliatePlatformId;
  bookId?: string;
  bookTitle?: string;
  source?: string;
  plan?: ProPlanTier;
  timestamp: number;
}

