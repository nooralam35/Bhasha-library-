import { safeStorage } from './safeStorage';
import type {
  AffiliatePlatformId,
  FeaturedStudyPick,
  ProPlanTier,
  ProSubscriptionState,
  RevenueAnalyticsEvent,
  RevenueEventType,
  StoreBook,
  StoreCategory,
} from '../types';

export interface AffiliateConfig {
  amazonTag: string;
  flipkartAffId: string;
  meeshoPartnerId: string;
  snapdealAffId: string;
  bookswagonAffId: string;
  sapnaOnlineRef: string;
  kitabWalaRef: string;
  googlePlayAffToken: string;
  ownerWhatsApp: string;
  upiId: string;
  upiPayeeName: string;
  razorpayKeyId: string;
  adSenseClientId: string;
  adSenseSlotId: string;
  storeAdminPin: string;
}

/**
 * Central editable affiliate, direct-sale, UPI, Razorpay, and AdSense configuration.
 * Owner can update defaults directly here or via the Store Admin -> Config panel (persisted in SafeStorage).
 */
export const AFFILIATE_CONFIG: AffiliateConfig = {
  amazonTag: 'bhashalibrary-21',
  flipkartAffId: 'bhashalibrary',
  meeshoPartnerId: 'bhashalib',
  snapdealAffId: 'bhashalib',
  bookswagonAffId: 'bhashalib',
  sapnaOnlineRef: 'bhashalib',
  kitabWalaRef: 'bhashalib',
  googlePlayAffToken: 'bhashalib',
  ownerWhatsApp: '919999999999',
  upiId: 'bhashalibrary@upi',
  upiPayeeName: 'Bhasha Library Store',
  razorpayKeyId: '', // Drop in live Razorpay Key ID (e.g. rzp_live_...) when activating gateway
  adSenseClientId: 'ca-pub-1854091458611995',
  adSenseSlotId: '', // Numeric AdSense Display Unit Slot ID (e.g. '1234567890') when manual in-page units are created
  storeAdminPin: '1234',
};

const STORAGE_KEYS = {
  proState: 'bhasha_pro_subscription_v1',
  storeBooks: 'bhasha_store_catalog_v1',
  affiliateConfig: 'bhasha_affiliate_config_v1',
  adBannerDismissed: 'bhasha_ad_banner_dismissed_v1',
  adminUnlocked: 'bhasha_store_admin_unlocked_v1',
  analytics: 'bhasha_revenue_analytics_v1',
} as const;

export const STORE_CATEGORIES: StoreCategory[] = [
  'All Books',
  'School & NCERT (Class 1–12)',
  'Competitive Exams (JEE/NEET/UPSC)',
  'Self-Help & Business',
  'Literature & Classics',
  'Hindi & Urdu Books',
  'Tech & Coding',
  'Kids Books',
];

export interface AffiliatePlatformLink {
  id: Exclude<AffiliatePlatformId, 'whatsapp' | 'upi'>;
  name: string;
  shortLabel: string;
  url: string;
  kind: 'print' | 'ebook';
  isCustom: boolean;
}

export function sanitizeExternalHttpUrl(rawUrl?: string | null): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveNumericAdSenseSlot(
  overrideSlot?: string | null,
  configuredSlot?: string | null
): string | null {
  for (const candidate of [overrideSlot, configuredSlot]) {
    const clean = String(candidate || '').trim();
    if (/^\d{6,16}$/.test(clean)) {
      return clean;
    }
  }
  return null;
}

export function getAffiliateConfig(): AffiliateConfig {
  const stored = safeStorage.getJson<Partial<AffiliateConfig> | null>(
    STORAGE_KEYS.affiliateConfig,
    null
  );
  if (!stored || typeof stored !== 'object') {
    return { ...AFFILIATE_CONFIG };
  }
  return {
    ...AFFILIATE_CONFIG,
    ...stored,
    adSenseClientId: String(stored.adSenseClientId || AFFILIATE_CONFIG.adSenseClientId).trim() || AFFILIATE_CONFIG.adSenseClientId,
    adSenseSlotId: String(stored.adSenseSlotId || AFFILIATE_CONFIG.adSenseSlotId).replace(/[^\d]/g, '').slice(0, 16),
    ownerWhatsApp: String(stored.ownerWhatsApp || AFFILIATE_CONFIG.ownerWhatsApp).replace(/[^\d]/g, '') || AFFILIATE_CONFIG.ownerWhatsApp,
    storeAdminPin: String(stored.storeAdminPin || AFFILIATE_CONFIG.storeAdminPin).trim() || AFFILIATE_CONFIG.storeAdminPin,
  };
}

export function updateAffiliateConfig(patch: Partial<AffiliateConfig>): AffiliateConfig {
  const current = getAffiliateConfig();
  const next: AffiliateConfig = {
    ...current,
    ...patch,
  };
  if (patch.adSenseClientId !== undefined) {
    next.adSenseClientId = String(patch.adSenseClientId).trim() || AFFILIATE_CONFIG.adSenseClientId;
  }
  if (patch.adSenseSlotId !== undefined) {
    next.adSenseSlotId = String(patch.adSenseSlotId).replace(/[^\d]/g, '').slice(0, 16);
  }
  if (patch.ownerWhatsApp !== undefined) {
    next.ownerWhatsApp = String(patch.ownerWhatsApp).replace(/[^\d]/g, '') || AFFILIATE_CONFIG.ownerWhatsApp;
  }
  if (patch.storeAdminPin !== undefined) {
    next.storeAdminPin = String(patch.storeAdminPin).trim() || AFFILIATE_CONFIG.storeAdminPin;
  }
  safeStorage.setJson(STORAGE_KEYS.affiliateConfig, next);
  return next;
}

export function buildAffiliatePlatformLinks(params: {
  title: string;
  author?: string;
  isbn?: string;
  customUrls?: StoreBook['customBuyUrls'];
  configOverride?: AffiliateConfig;
}): AffiliatePlatformLink[] {
  const cfg = params.configOverride || getAffiliateConfig();
  const cleanTitle = (params.title || '').trim();
  const cleanAuthor = (params.author || '').trim();
  const cleanIsbn = (params.isbn || '').replace(/[^0-9Xx-]/g, '').trim();
  const searchPhrase = [cleanTitle, cleanAuthor].filter(Boolean).join(' ').trim() || cleanIsbn || 'Books';
  const encodedQuery = encodeURIComponent(searchPhrase);
  const encodedIsbnOrQuery = encodeURIComponent(cleanIsbn || searchPhrase);

  const custom = params.customUrls || {};
  const pickUrl = (
    key: Exclude<AffiliatePlatformId, 'whatsapp' | 'upi'>,
    fallbackUrl: string
  ): { url: string; isCustom: boolean } => {
    const safeCustom = sanitizeExternalHttpUrl(custom[key]);
    if (safeCustom) return { url: safeCustom, isCustom: true };
    return { url: fallbackUrl, isCustom: false };
  };

  const amazon = pickUrl(
    'amazon',
    `https://www.amazon.in/s?k=${encodedIsbnOrQuery}&i=stripbooks&tag=${encodeURIComponent(cfg.amazonTag)}`
  );
  const flipkart = pickUrl(
    'flipkart',
    `https://www.flipkart.com/search?q=${encodedQuery}&marketplace=FLIPKART&affid=${encodeURIComponent(cfg.flipkartAffId)}`
  );
  const meesho = pickUrl(
    'meesho',
    `https://www.meesho.com/search?q=${encodedQuery}&utm_source=affiliate&utm_medium=${encodeURIComponent(cfg.meeshoPartnerId)}`
  );
  const snapdeal = pickUrl(
    'snapdeal',
    `https://www.snapdeal.com/search?keyword=${encodedQuery}&utm_source=aff_prog&aff_id=${encodeURIComponent(cfg.snapdealAffId)}`
  );
  const bookswagon = pickUrl(
    'bookswagon',
    `https://www.bookswagon.com/search-books/${encodeURIComponent(searchPhrase.replace(/\s+/g, '-'))}?ref=${encodeURIComponent(cfg.bookswagonAffId)}`
  );
  const sapnaonline = pickUrl(
    'sapnaonline',
    `https://www.sapnaonline.com/search?keyword=${encodedQuery}&ref=${encodeURIComponent(cfg.sapnaOnlineRef)}`
  );
  const kitabwala = pickUrl(
    'kitabwala',
    `https://kitabwala.store/search?q=${encodedQuery}&ref=${encodeURIComponent(cfg.kitabWalaRef)}`
  );
  const googlePlay = pickUrl(
    'google_play',
    `https://play.google.com/store/search?q=${encodedQuery}&c=books&utm_source=${encodeURIComponent(cfg.googlePlayAffToken)}`
  );
  const kindle = pickUrl(
    'kindle',
    `https://www.amazon.in/s?k=${encodedQuery}&i=digital-text&tag=${encodeURIComponent(cfg.amazonTag)}`
  );

  return [
    { id: 'amazon', name: 'Amazon India', shortLabel: 'Amazon', url: amazon.url, kind: 'print', isCustom: amazon.isCustom },
    { id: 'flipkart', name: 'Flipkart', shortLabel: 'Flipkart', url: flipkart.url, kind: 'print', isCustom: flipkart.isCustom },
    { id: 'meesho', name: 'Meesho', shortLabel: 'Meesho', url: meesho.url, kind: 'print', isCustom: meesho.isCustom },
    { id: 'bookswagon', name: 'Bookswagon', shortLabel: 'Bookswagon', url: bookswagon.url, kind: 'print', isCustom: bookswagon.isCustom },
    { id: 'sapnaonline', name: 'SapnaOnline', shortLabel: 'SapnaOnline', url: sapnaonline.url, kind: 'print', isCustom: sapnaonline.isCustom },
    { id: 'snapdeal', name: 'Snapdeal', shortLabel: 'Snapdeal', url: snapdeal.url, kind: 'print', isCustom: snapdeal.isCustom },
    { id: 'kitabwala', name: 'KitabWala', shortLabel: 'KitabWala', url: kitabwala.url, kind: 'print', isCustom: kitabwala.isCustom },
    { id: 'google_play', name: 'Google Play Books', shortLabel: 'Play Books', url: googlePlay.url, kind: 'ebook', isCustom: googlePlay.isCustom },
    { id: 'kindle', name: 'Amazon Kindle', shortLabel: 'Kindle', url: kindle.url, kind: 'ebook', isCustom: kindle.isCustom },
  ];
}

export function buildWhatsAppOrderUrl(params: {
  bookTitle: string;
  bookAuthor?: string;
  isbn?: string;
  unitPrice: number;
  quantity: number;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  paymentMethod?: 'UPI' | 'COD';
  configOverride?: AffiliateConfig;
}): string {
  const cfg = params.configOverride || getAffiliateConfig();
  const total = Math.max(1, params.quantity) * Math.max(0, params.unitPrice);
  const lines = [
    'Namaste! I want to order a book from Bhasha Library Store:',
    `Book: ${params.bookTitle}${params.bookAuthor ? ` by ${params.bookAuthor}` : ''}`,
    params.isbn ? `ISBN: ${params.isbn}` : '',
    `Quantity: ${Math.max(1, params.quantity)}`,
    `Total Amount: ₹${total}`,
    `Preferred Payment: ${params.paymentMethod || 'UPI'}`,
    params.customerName ? `Name: ${params.customerName}` : '',
    params.customerPhone ? `Phone: ${params.customerPhone}` : '',
    params.customerAddress ? `Delivery Address: ${params.customerAddress}` : '',
  ].filter(Boolean);
  return `https://wa.me/${cfg.ownerWhatsApp}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function buildUpiDeepLink(params: {
  amountInr: number;
  note: string;
  txnRef?: string;
  configOverride?: AffiliateConfig;
}): string {
  const cfg = params.configOverride || getAffiliateConfig();
  const amount = Math.max(1, Math.round(params.amountInr * 100) / 100).toFixed(2);
  const search = new URLSearchParams({
    pa: cfg.upiId,
    pn: cfg.upiPayeeName,
    am: amount,
    cu: 'INR',
    tn: params.note.slice(0, 80),
  });
  if (params.txnRef) {
    search.set('tr', params.txnRef);
  }
  return `upi://pay?${search.toString()}`;
}

export const DEFAULT_STORE_BOOKS: StoreBook[] = [
  {
    id: 'store-ncert-10-sci',
    title: 'NCERT Science Textbook for Class 10 (Latest Rationalised Edition)',
    author: 'NCERT Academic Council',
    isbn: '9788174506368',
    category: 'School & NCERT (Class 1–12)',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9788174506368-L.jpg?default=false',
    mrp: 195,
    price: 165,
    badgeText: 'Board Essential',
    description:
      'Complete CBSE Class 10 Science print edition covering Chemical Reactions, Life Processes, Electricity, Magnetism, and Our Environment with diagrams and exercise banks.',
    inStock: true,
    rating: 4.9,
    language: 'English',
    pages: 292,
    edition: '2025–26 Print',
    isBestSeller: true,
    createdAt: 1735000010000,
  },
  {
    id: 'store-ncert-12-phy',
    title: 'NCERT Physics Part 1 & 2 Combo — Class 12',
    author: 'NCERT Physics Panel',
    isbn: '9788174506313',
    category: 'School & NCERT (Class 1–12)',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9788174506313-L.jpg?default=false',
    mrp: 350,
    price: 299,
    badgeText: '15% Off Combo',
    description:
      'Official Class 12 Physics twin-volume paperback set covering Electrostatics, Current Electricity, Optics, Dual Nature of Matter, and Semiconductor Electronics.',
    inStock: true,
    rating: 4.8,
    language: 'English',
    pages: 540,
    edition: '2025–26 Print',
    isBestSeller: true,
    createdAt: 1735000009000,
  },
  {
    id: 'store-upsc-polity',
    title: 'Indian Polity for Civil Services & State Examinations (7th Edition)',
    author: 'M. Laxmikanth',
    isbn: '9789355325396',
    category: 'Competitive Exams (JEE/NEET/UPSC)',
    coverUrl: 'https://covers.openlibrary.org/b/id/14433425-L.jpg?default=false',
    mrp: 945,
    price: 689,
    badgeText: 'UPSC Best Seller',
    description:
      'Comprehensive constitutional law and governance reference for UPSC CSE Prelims & Mains, State PCS, and Judiciary aspirants, updated with recent amendments.',
    inStock: true,
    rating: 4.9,
    language: 'English',
    pages: 960,
    edition: '7th Revised',
    isBestSeller: true,
    createdAt: 1735000008000,
  },
  {
    id: 'store-neet-bio',
    title: 'Objective NCERT at Your Fingertips — Biology for NEET',
    author: 'MTG Editorial Board',
    isbn: '9789355559234',
    category: 'Competitive Exams (JEE/NEET/UPSC)',
    coverUrl: 'https://covers.openlibrary.org/b/id/11456192-L.jpg?default=false',
    mrp: 850,
    price: 575,
    badgeText: '32% Savings',
    description:
      'Line-by-line NCERT Class 11 & 12 Biology MCQ compendium with chapterwise HD notes, assertion-reason drills, and past 10 years NEET papers.',
    inStock: true,
    rating: 4.8,
    language: 'English',
    pages: 780,
    edition: 'Latest NEET Print',
    isBestSeller: true,
    createdAt: 1735000007500,
  },
  {
    id: 'store-jee-physics',
    title: 'Concepts of Physics — Volume 1 & 2 Paperback Set',
    author: 'H.C. Verma',
    isbn: '9788177091878',
    category: 'Competitive Exams (JEE/NEET/UPSC)',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9788177091878-L.jpg?default=false',
    mrp: 998,
    price: 790,
    badgeText: 'JEE Classic',
    description:
      'Timeless two-volume physics text building conceptual clarity from mechanics and waves through electromagnetism and modern physics for JEE Main & Advanced.',
    inStock: true,
    rating: 5.0,
    language: 'English',
    pages: 924,
    edition: 'Bharati Bhawan',
    isBestSeller: true,
    createdAt: 1735000007000,
  },
  {
    id: 'store-atomic-habits',
    title: 'Atomic Habits: Tiny Changes, Remarkable Results',
    author: 'James Clear',
    isbn: '9781847941831',
    category: 'Self-Help & Business',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9781847941831-L.jpg?default=false',
    mrp: 799,
    price: 449,
    badgeText: 'Top Rated',
    description:
      'Practical framework for building good habits and breaking bad ones through small, compounding 1% daily systems backed by behavioral psychology.',
    inStock: true,
    rating: 4.9,
    language: 'English',
    pages: 320,
    edition: 'International Paperback',
    isBestSeller: true,
    createdAt: 1735000006500,
  },
  {
    id: 'store-psychology-money',
    title: 'The Psychology of Money: Timeless Lessons on Wealth & Happiness',
    author: 'Morgan Housel',
    isbn: '9789390166268',
    category: 'Self-Help & Business',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9789390166268-L.jpg?default=false',
    mrp: 399,
    price: 265,
    description:
      'Nineteen short stories exploring the strange ways people think about investing, greed, patience, compounding, and financial freedom.',
    inStock: true,
    rating: 4.8,
    language: 'English',
    pages: 252,
    edition: 'Jaico Print',
    isBestSeller: true,
    createdAt: 1735000006000,
  },
  {
    id: 'store-godan-premchand',
    title: 'गोदान (Godaan) — Munshi Premchand Collector Hindi Print',
    author: 'मुंशी प्रेमचंद (Munshi Premchand)',
    isbn: '9788126711536',
    category: 'Hindi & Urdu Books',
    coverUrl: 'https://covers.openlibrary.org/b/id/12069261-L.jpg?default=false',
    mrp: 295,
    price: 185,
    badgeText: 'Hindi Classic',
    description:
      'Premchand’s monumental Hindi literary masterpiece depicting rural resilience, Hori’s lifelong struggle, and timeless social realism in crisp Devanagari print.',
    inStock: true,
    rating: 4.9,
    language: 'Hindi',
    pages: 368,
    edition: 'Rajkamal Paperback',
    isBestSeller: true,
    createdAt: 1735000005500,
  },
  {
    id: 'store-ghalib-diwan',
    title: 'दीवान-ए-ग़ालिब / Diwan-e-Ghalib (Urdu, Hindi & Roman Glossary)',
    author: 'मिर्ज़ा ग़ालिब (Mirza Ghalib)',
    isbn: '9788171675883',
    category: 'Hindi & Urdu Books',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9788171675883-L.jpg?default=false',
    mrp: 450,
    price: 295,
    badgeText: 'Bilingual Print',
    description:
      'Complete ghazals of Mirza Asadullah Khan Ghalib presented with Nastaliq Urdu script, Devanagari transliteration, and lucid Hindi/English word commentary.',
    inStock: true,
    rating: 4.8,
    language: 'Urdu / Hindi',
    pages: 412,
    edition: 'Hardbound / Paperback',
    isBestSeller: false,
    createdAt: 1735000005000,
  },
  {
    id: 'store-wings-of-fire',
    title: 'Wings of Fire: An Autobiography of APJ Abdul Kalam',
    author: 'A.P.J. Abdul Kalam & Arun Tiwari',
    isbn: '9788173711466',
    category: 'Literature & Classics',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9788173711466-L.jpg?default=false',
    mrp: 395,
    price: 245,
    description:
      'Inspiring life journey of India’s Missile Man and former President, from Rameswaram’s shores to leading India’s SLV-III and Agni space programs.',
    inStock: true,
    rating: 4.9,
    language: 'English',
    pages: 196,
    edition: 'Universities Press',
    isBestSeller: true,
    createdAt: 1735000004500,
  },
  {
    id: 'store-sherlock-complete',
    title: 'The Complete Novels & Stories of Sherlock Holmes (2-Book Box Set)',
    author: 'Arthur Conan Doyle',
    isbn: '9789354404238',
    category: 'Literature & Classics',
    coverUrl: 'https://covers.openlibrary.org/b/id/12501284-L.jpg?default=false',
    mrp: 699,
    price: 429,
    badgeText: 'Collector Edition',
    description:
      'Unabridged illustrated print collection featuring A Study in Scarlet, The Hound of the Baskervilles, and all 56 classic Baker Street detective stories.',
    inStock: true,
    rating: 4.8,
    language: 'English',
    pages: 1120,
    edition: 'Unabridged Print',
    isBestSeller: false,
    createdAt: 1735000004000,
  },
  {
    id: 'store-python-crash',
    title: 'Python Crash Course (3rd Edition): A Hands-On Project Guide',
    author: 'Eric Matthes',
    isbn: '9781718502703',
    category: 'Tech & Coding',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9781718502703-L.jpg?default=false',
    mrp: 1650,
    price: 1149,
    badgeText: '3rd Edition',
    description:
      'Fast-paced introduction to Python programming with practical exercises covering data visualization, Django web apps, testing, and automation.',
    inStock: true,
    rating: 4.9,
    language: 'English',
    pages: 552,
    edition: 'No Starch Press',
    isBestSeller: true,
    createdAt: 1735000003500,
  },
  {
    id: 'store-dsa-java-cpp',
    title: 'Data Structures & Algorithms Made Easy (Coding Interviews Edition)',
    author: 'Narasimha Karumanchi',
    isbn: '9788193245279',
    category: 'Tech & Coding',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9788193245279-L.jpg?default=false',
    mrp: 799,
    price: 549,
    description:
      'Trusted interview preparation handbook for BTech/MCA students covering trees, graphs, dynamic programming, recursion, and system design puzzles.',
    inStock: true,
    rating: 4.7,
    language: 'English',
    pages: 468,
    edition: 'CareerMonk Print',
    isBestSeller: false,
    createdAt: 1735000003000,
  },
  {
    id: 'store-panchatantra-kids',
    title: 'Illustrated Panchatantra & Akbar-Birbal Moral Stories (Hardcover)',
    author: 'Vishnu Sharma / Wonder House',
    isbn: '9789388144926',
    category: 'Kids Books',
    coverUrl: 'https://covers.openlibrary.org/b/id/10770097-L.jpg?default=false',
    mrp: 399,
    price: 229,
    badgeText: 'Ages 5–11',
    description:
      'Vibrant color-illustrated hardcover storybook introducing young learners to timeless Indian fables, wit, kindness, and critical thinking.',
    inStock: true,
    rating: 4.8,
    language: 'English / Hindi',
    pages: 160,
    edition: 'Illustrated Hardcover',
    isBestSeller: true,
    createdAt: 1735000002500,
  },
  {
    id: 'store-kids-phonics-math',
    title: 'Early Learners Activity Set: Hindi Varnamala, Phonics & Mental Maths',
    author: 'Bhasha Junior Curriculum',
    isbn: '9789350001122',
    category: 'Kids Books',
    coverUrl: 'https://archive.org/services/img/akshar-kaksha-class-1-hindi-book-elegant-publishers',
    mrp: 450,
    price: 279,
    badgeText: 'Class 1–4 Pack',
    description:
      'Three-book wipe-clean & workbook pack for Classes 1–4 covering Hindi matras, English reading phonics, and foundational arithmetic tables.',
    inStock: true,
    rating: 4.7,
    language: 'English & Hindi',
    pages: 210,
    edition: '3-Book Bundle',
    isBestSeller: false,
    createdAt: 1735000002000,
  },
];

export const FEATURED_STUDY_PICKS: FeaturedStudyPick[] = [
  {
    id: 'pick-ncert-combo',
    title: 'NCERT Class 10 & 12 Exam Pack',
    author: 'NCERT Academic Council',
    subtitle: 'Official print editions + Hindi/English translation guides',
    category: 'School & NCERT (Class 1–12)',
    priceLabel: 'From ₹165',
    searchQuery: 'NCERT Class 10 Science',
    affiliateQuery: 'NCERT Class 10 Science Textbook',
    badgeText: 'Featured Study Pick',
    sponsored: true,
  },
  {
    id: 'pick-upsc-polity',
    title: 'Indian Polity (7th Ed.) + UPSC Prelims Set',
    author: 'M. Laxmikanth',
    subtitle: 'Trusted print reference alongside digital open-access notes',
    category: 'Competitive Exams (JEE/NEET/UPSC)',
    priceLabel: '₹689 (Save ₹256)',
    searchQuery: 'Indian Polity M Laxmikanth',
    affiliateQuery: 'Indian Polity M Laxmikanth 7th Edition',
    badgeText: 'Educator Pick',
    sponsored: true,
  },
  {
    id: 'pick-hindi-classics',
    title: 'Premchand & Ghalib Bilingual Heritage Pack',
    author: 'Premchand · Mirza Ghalib',
    subtitle: 'Devanagari & Nastaliq print editions with word glossaries',
    category: 'Hindi & Urdu Books',
    priceLabel: 'From ₹185',
    searchQuery: 'Godan Premchand',
    affiliateQuery: 'Godan Munshi Premchand Hindi Book',
    badgeText: 'Reader Favorite',
    sponsored: false,
  },
];

// ── Pro Subscription State ──────────────────────────────────────────────────

export function loadProSubscriptionState(): ProSubscriptionState {
  const saved = safeStorage.getJson<ProSubscriptionState | null>(STORAGE_KEYS.proState, null);
  if (!saved || typeof saved !== 'object') {
    return { isProUser: false, plan: 'free', activatedAt: null };
  }
  const validPlan: ProPlanTier =
    saved.plan === 'monthly' || saved.plan === 'yearly' ? saved.plan : 'free';
  return {
    isProUser: Boolean(saved.isProUser && validPlan !== 'free'),
    plan: saved.isProUser && validPlan !== 'free' ? validPlan : 'free',
    activatedAt: typeof saved.activatedAt === 'number' ? saved.activatedAt : null,
    paymentRef: typeof saved.paymentRef === 'string' ? saved.paymentRef : undefined,
  };
}

export function saveProSubscriptionState(state: ProSubscriptionState): ProSubscriptionState {
  safeStorage.setJson(STORAGE_KEYS.proState, state);
  return state;
}

export function activateProPlan(
  plan: Exclude<ProPlanTier, 'free'>,
  paymentRef?: string
): ProSubscriptionState {
  const next: ProSubscriptionState = {
    isProUser: true,
    plan,
    activatedAt: Date.now(),
    paymentRef: paymentRef || `BLPRO-${Date.now().toString(36).toUpperCase()}`,
  };
  return saveProSubscriptionState(next);
}

export function resetProPlanToFree(): ProSubscriptionState {
  return saveProSubscriptionState({
    isProUser: false,
    plan: 'free',
    activatedAt: null,
  });
}

// ── Store Catalog Persistence (CRUD + JSON Import/Export) ───────────────────

const DEFAULT_STORE_COVER_BY_ID = new Map<string, string>(
  DEFAULT_STORE_BOOKS.filter((b) => Boolean(b.coverUrl)).map((b) => [b.id, b.coverUrl!])
);

const DEFAULT_STORE_COVER_BY_ISBN = new Map<string, string>(
  DEFAULT_STORE_BOOKS.filter((b) => Boolean(b.isbn && b.coverUrl)).map((b) => [
    String(b.isbn).replace(/[^0-9Xx]/g, '').toUpperCase(),
    b.coverUrl!,
  ])
);

function normalizeStoreBook(raw: Partial<StoreBook>): StoreBook | null {
  const title = (raw.title || '').trim();
  if (!title) return null;
  const author = (raw.author || 'Various Authors').trim();
  const mrp = Math.max(1, Number(raw.mrp) || Number(raw.price) || 199);
  const price = Math.max(1, Math.min(mrp, Number(raw.price) || mrp));
  const validCategories = new Set<string>(STORE_CATEGORIES.filter((c) => c !== 'All Books'));
  const category = (
    raw.category && validCategories.has(raw.category)
      ? raw.category
      : 'Literature & Classics'
  ) as Exclude<StoreCategory, 'All Books'>;

  const customBuyUrls: StoreBook['customBuyUrls'] = {};
  if (raw.customBuyUrls && typeof raw.customBuyUrls === 'object') {
    for (const [k, v] of Object.entries(raw.customBuyUrls)) {
      const safeUrl = sanitizeExternalHttpUrl(typeof v === 'string' ? v : '');
      if (safeUrl) {
        (customBuyUrls as Record<string, string>)[k] = safeUrl;
      }
    }
  }

  const normalizedId =
    (raw.id || '').trim() ||
    `store-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanIsbn = raw.isbn ? String(raw.isbn).trim() : undefined;
  const isbnKey = cleanIsbn ? cleanIsbn.replace(/[^0-9Xx]/g, '').toUpperCase() : '';
  const explicitCover = sanitizeExternalHttpUrl(raw.coverUrl);
  const resolvedCover =
    explicitCover ||
    DEFAULT_STORE_COVER_BY_ID.get(normalizedId) ||
    (isbnKey ? DEFAULT_STORE_COVER_BY_ISBN.get(isbnKey) : undefined);

  return {
    id: normalizedId,
    title,
    author,
    isbn: cleanIsbn,
    category,
    coverUrl: resolvedCover || undefined,
    mrp,
    price,
    badgeText: raw.badgeText ? String(raw.badgeText).trim().slice(0, 28) : undefined,
    description:
      (raw.description || '').trim() ||
      `${title} by ${author}. Available across leading Indian print & digital book platforms.`,
    inStock: raw.inStock !== false,
    rating:
      typeof raw.rating === 'number' && Number.isFinite(raw.rating)
        ? Math.min(5, Math.max(1, Math.round(raw.rating * 10) / 10))
        : 4.7,
    language: raw.language ? String(raw.language).trim() : 'English',
    pages: typeof raw.pages === 'number' && raw.pages > 0 ? Math.round(raw.pages) : undefined,
    edition: raw.edition ? String(raw.edition).trim() : undefined,
    isBestSeller: Boolean(raw.isBestSeller),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
    customBuyUrls: Object.keys(customBuyUrls).length > 0 ? customBuyUrls : undefined,
    directOrderUrl: sanitizeExternalHttpUrl(raw.directOrderUrl) || undefined,
  };
}

export function loadStoreBooks(): StoreBook[] {
  const saved = safeStorage.getJson<StoreBook[] | null>(STORAGE_KEYS.storeBooks, null);
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_STORE_BOOKS.map((b) => ({ ...b }));
  }
  const normalized = saved.map((b) => normalizeStoreBook(b)).filter(Boolean) as StoreBook[];
  if (normalized.length === 0) {
    return DEFAULT_STORE_BOOKS.map((b) => ({ ...b }));
  }
  // Persist backfilled starter coverUrls if legacy saved entries lacked them
  const hadMissingCover = saved.some((raw, idx) => !raw?.coverUrl && Boolean(normalized[idx]?.coverUrl));
  if (hadMissingCover) {
    safeStorage.setJson(STORAGE_KEYS.storeBooks, normalized);
  }
  return normalized;
}

export function saveStoreBooks(books: StoreBook[]): StoreBook[] {
  const clean = books.map((b) => normalizeStoreBook(b)).filter(Boolean) as StoreBook[];
  safeStorage.setJson(STORAGE_KEYS.storeBooks, clean);
  return clean;
}

export function upsertStoreBook(draft: Partial<StoreBook>): StoreBook[] {
  const normalized = normalizeStoreBook(draft);
  if (!normalized) return loadStoreBooks();
  const existing = loadStoreBooks();
  const idx = existing.findIndex((b) => b.id === normalized.id);
  const next =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? normalized : item))
      : [normalized, ...existing];
  return saveStoreBooks(next);
}

export function deleteStoreBook(bookId: string): StoreBook[] {
  const existing = loadStoreBooks();
  const next = existing.filter((b) => b.id !== bookId);
  return saveStoreBooks(next);
}

export function resetStoreBooksToDefault(): StoreBook[] {
  return saveStoreBooks(DEFAULT_STORE_BOOKS.map((b) => ({ ...b })));
}

export function exportStoreBooksJson(): string {
  const books = loadStoreBooks();
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), books }, null, 2);
}

export function importStoreBooksJson(
  jsonText: string,
  mode: 'merge' | 'replace' = 'merge'
): { books: StoreBook[]; importedCount: number } {
  const parsed = JSON.parse(jsonText) as StoreBook[] | { books?: StoreBook[] };
  const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.books) ? parsed.books : [];
  const validImported = rawList
    .map((item) => normalizeStoreBook(item))
    .filter(Boolean) as StoreBook[];
  if (validImported.length === 0) {
    throw new Error('No valid book listings found in the JSON file.');
  }
  if (mode === 'replace') {
    const saved = saveStoreBooks(validImported);
    return { books: saved, importedCount: validImported.length };
  }
  const existing = loadStoreBooks();
  const byId = new Map<string, StoreBook>(existing.map((b) => [b.id, b]));
  for (const item of validImported) {
    byId.set(item.id, item);
  }
  const saved = saveStoreBooks(Array.from(byId.values()));
  return { books: saved, importedCount: validImported.length };
}

// ── Admin PIN & Ad Banner State ─────────────────────────────────────────────

export function isStoreAdminUnlocked(): boolean {
  return safeStorage.getItem(STORAGE_KEYS.adminUnlocked) === '1';
}

export function setStoreAdminUnlocked(unlocked: boolean): void {
  if (unlocked) {
    safeStorage.setItem(STORAGE_KEYS.adminUnlocked, '1');
  } else {
    safeStorage.removeItem(STORAGE_KEYS.adminUnlocked);
  }
}

export function verifyStoreAdminPin(pinAttempt: string): boolean {
  const cfg = getAffiliateConfig();
  return pinAttempt.trim() === cfg.storeAdminPin;
}

export function loadAdBannerDismissed(): boolean {
  return safeStorage.getItem(STORAGE_KEYS.adBannerDismissed) === '1';
}

export function setAdBannerDismissed(dismissed: boolean): void {
  if (dismissed) {
    safeStorage.setItem(STORAGE_KEYS.adBannerDismissed, '1');
  } else {
    safeStorage.removeItem(STORAGE_KEYS.adBannerDismissed);
  }
}

// ── Revenue & Click Analytics ───────────────────────────────────────────────

const MAX_ANALYTICS_EVENTS = 500;

export function loadRevenueAnalytics(): RevenueAnalyticsEvent[] {
  const list = safeStorage.getJson<RevenueAnalyticsEvent[]>(STORAGE_KEYS.analytics, []);
  return Array.isArray(list) ? list : [];
}

export interface ServerVerifySubscriptionResult {
  verified: boolean;
  uid?: string | null;
  plan?: Exclude<ProPlanTier, 'free'>;
  paymentRef?: string;
  proofToken?: string;
  verifiedAt?: number;
  error?: string;
}

export async function verifySubscriptionOnServer(params: {
  plan: Exclude<ProPlanTier, 'free'>;
  method: 'upi' | 'razorpay';
  paymentRef: string;
  razorpayOrderId?: string;
  razorpaySignature?: string;
  idToken?: string;
  signal?: AbortSignal;
}): Promise<ServerVerifySubscriptionResult> {
  const { verifySubscriptionWithService } = await import('./firebaseService');
  return verifySubscriptionWithService(
    {
      plan: params.plan,
      method: params.method,
      paymentRef: params.paymentRef,
      razorpayOrderId: params.razorpayOrderId,
      razorpaySignature: params.razorpaySignature,
    },
    {
      idToken: params.idToken,
      signal: params.signal,
    }
  );
}

export function trackRevenueEvent(params: {
  type: RevenueEventType;
  platform?: AffiliatePlatformId;
  bookId?: string;
  bookTitle?: string;
  source?: string;
  plan?: ProPlanTier;
}): RevenueAnalyticsEvent {
  const ev: RevenueAnalyticsEvent = {
    id: `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: params.type,
    platform: params.platform,
    bookId: params.bookId,
    bookTitle: params.bookTitle,
    source: params.source,
    plan: params.plan,
    timestamp: Date.now(),
  };
  const existing = loadRevenueAnalytics();
  const next = [ev, ...existing].slice(0, MAX_ANALYTICS_EVENTS);
  safeStorage.setJson(STORAGE_KEYS.analytics, next);

  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    void (async () => {
      try {
        const [{ auth }, firebaseService] = await Promise.all([
          import('../firebase'),
          import('./firebaseService'),
        ]);
        const currentUser = auth.currentUser;
        const idToken = currentUser ? await currentUser.getIdToken().catch(() => undefined) : undefined;
        await firebaseService.logRevenueEventWithService(ev, { idToken }).catch(() => {});
        if (firebaseService.isUserVerifiedForCloudSync(currentUser)) {
          await firebaseService.logAnalyticsEventToCloud(currentUser, ev).catch(() => {});
        }
      } catch {
        // Non-fatal in offline/sandbox previews or rate-limited bursts
      }
    })();
  }

  return ev;
}

export interface RevenueAnalyticsSummary {
  totalEvents: number;
  affiliateClicks: number;
  directOrderClicks: number;
  upgradeClicks: number;
  adImpressions: number;
  byPlatform: Array<{ platform: string; count: number }>;
  topBooks: Array<{ title: string; count: number }>;
}

export function getRevenueAnalyticsSummary(): RevenueAnalyticsSummary {
  const events = loadRevenueAnalytics();
  let affiliateClicks = 0;
  let directOrderClicks = 0;
  let upgradeClicks = 0;
  let adImpressions = 0;
  const platformCounts = new Map<string, number>();
  const bookCounts = new Map<string, number>();

  for (const ev of events) {
    if (ev.type === 'affiliate_click') affiliateClicks++;
    else if (ev.type === 'direct_order_click') directOrderClicks++;
    else if (ev.type === 'upgrade_click') upgradeClicks++;
    else if (ev.type === 'ad_impression') adImpressions++;

    if (ev.platform) {
      platformCounts.set(ev.platform, (platformCounts.get(ev.platform) || 0) + 1);
    }
    if (ev.bookTitle && (ev.type === 'affiliate_click' || ev.type === 'direct_order_click')) {
      bookCounts.set(ev.bookTitle, (bookCounts.get(ev.bookTitle) || 0) + 1);
    }
  }

  return {
    totalEvents: events.length,
    affiliateClicks,
    directOrderClicks,
    upgradeClicks,
    adImpressions,
    byPlatform: Array.from(platformCounts.entries())
      .map(([platform, count]) => ({ platform, count }))
      .sort((a, b) => b.count - a.count),
    topBooks: Array.from(bookCounts.entries())
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
  };
}

export function exportRevenueAnalyticsCsv(): string {
  const events = loadRevenueAnalytics();
  const header = 'id,type,platform,bookId,bookTitle,source,plan,timestamp';
  const esc = (val?: string | number) => {
    const str = val === undefined ? '' : String(val);
    if (/[,"\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const rows = events.map((ev) =>
    [
      esc(ev.id),
      esc(ev.type),
      esc(ev.platform),
      esc(ev.bookId),
      esc(ev.bookTitle),
      esc(ev.source),
      esc(ev.plan),
      esc(new Date(ev.timestamp).toISOString()),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export function resetRevenueAnalytics(): void {
  safeStorage.removeItem(STORAGE_KEYS.analytics);
}
