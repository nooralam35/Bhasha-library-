import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BarChart3,
  Check,
  Copy,
  Crown,
  Download,
  ExternalLink,
  Lock,
  MessageCircle,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShoppingBag,
  Smartphone,
  Star,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  buildAffiliatePlatformLinks,
  buildUpiDeepLink,
  buildWhatsAppOrderUrl,
  deleteStoreBook,
  exportRevenueAnalyticsCsv,
  exportStoreBooksJson,
  getAffiliateConfig,
  getRevenueAnalyticsSummary,
  importStoreBooksJson,
  isStoreAdminUnlocked,
  loadStoreBooks,
  resetRevenueAnalytics,
  resetStoreBooksToDefault,
  saveStoreBooks,
  setStoreAdminUnlocked,
  STORE_CATEGORIES,
  trackRevenueEvent,
  updateAffiliateConfig,
  upsertStoreBook,
  verifyStoreAdminPin,
  type AffiliateConfig,
} from '../services/monetization';
import {
  deleteCloudStoreBook,
  isAdminUser,
  loadCloudStoreCatalog,
  syncWorkflowPendingBooksToFirestore,
  upsertCloudStoreBook,
} from '../services/firebaseSync';
import type { StoreBook, StoreCategory } from '../types';
import { useResourceOptimizer } from '../services/resourceOptimizer';
import { AdSlot } from './AdSlot';
import { BookCoverImage } from './BookCoverImage';

type StorePriceFilter = 'all' | 'under_200' | '200_500' | 'above_500';
type StoreSortOption = 'bestsellers' | 'price_asc' | 'newest' | 'rating';
type AdminSubTab = 'listings' | 'analytics' | 'config' | 'backup';

interface StorefrontViewProps {
  isProUser: boolean;
  authUser?: User | null;
  initialSearchQuery?: string;
  onConsumeInitialQuery?: () => void;
  onOpenWorldWithBook?: (query: string) => void;
  onOpenProModal: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const EMPTY_BOOK_DRAFT: Partial<StoreBook> = {
  title: '',
  author: '',
  isbn: '',
  category: 'School & NCERT (Class 1–12)',
  coverUrl: '',
  mrp: 299,
  price: 229,
  badgeText: '',
  description: '',
  inStock: true,
  language: 'English',
  pages: undefined,
  edition: '',
  isBestSeller: false,
  customBuyUrls: {},
  directOrderUrl: '',
};

export const StorefrontView: React.FC<StorefrontViewProps> = ({
  isProUser,
  authUser = null,
  initialSearchQuery,
  onConsumeInitialQuery,
  onOpenWorldWithBook,
  onOpenProModal,
  onNotify,
}) => {
  const [books, setBooks] = useState<StoreBook[]>(() => loadStoreBooks());
  const [activeCategory, setActiveCategory] = useState<StoreCategory>('All Books');
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery || '');
  const [priceFilter, setPriceFilter] = useState<StorePriceFilter>('all');
  const [sortBy, setSortBy] = useState<StoreSortOption>('bestsellers');

  const [selectedBook, setSelectedBook] = useState<StoreBook | null>(null);
  const [directOrderBook, setDirectOrderBook] = useState<StoreBook | null>(null);

  // Direct UPI / WhatsApp Order form state
  const [orderQty, setOrderQty] = useState<number>(1);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'COD'>('UPI');
  const [orderConfirmedRef, setOrderConfirmedRef] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState<boolean>(false);

  // Store Admin Panel state
  const [adminOpen, setAdminOpen] = useState<boolean>(false);
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(() => isStoreAdminUnlocked());
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [adminTab, setAdminTab] = useState<AdminSubTab>('listings');
  const [editingDraft, setEditingDraft] = useState<Partial<StoreBook>>(EMPTY_BOOK_DRAFT);
  const [affiliateCfg, setAffiliateCfg] = useState<AffiliateConfig>(() => getAffiliateConfig());
  const [analyticsRevision, setAnalyticsRevision] = useState<number>(0);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const { policy: resourcePolicy } = useResourceOptimizer();

  useEffect(() => {
    if (initialSearchQuery && initialSearchQuery.trim()) {
      setSearchQuery(initialSearchQuery.trim());
      setActiveCategory('All Books');
      onConsumeInitialQuery?.();
    }
  }, [initialSearchQuery, onConsumeInitialQuery]);

  useEffect(() => {
    if (typeof window === 'undefined' || resourcePolicy.isOffline) return;
    let active = true;
    const syncAndLoad = async () => {
      let syncedWorkflowBooks: StoreBook[] = [];
      if (isAdminUser(authUser)) {
        try {
          syncedWorkflowBooks = await syncWorkflowPendingBooksToFirestore(authUser);
        } catch {
          // Ignore network errors cleanly
        }
      }
      const cloudBooks = await loadCloudStoreCatalog().catch(() => []);
      if (!active) return;
      if (cloudBooks.length === 0 && syncedWorkflowBooks.length === 0) return;
      setBooks((prev) => {
        const merged = new Map<string, StoreBook>();
        for (const b of prev) merged.set(b.id, b);
        for (const cb of cloudBooks) merged.set(cb.id, cb);
        for (const sb of syncedWorkflowBooks) merged.set(sb.id, sb);
        return saveStoreBooks(Array.from(merged.values()));
      });
    };
    void syncAndLoad();
    return () => {
      active = false;
    };
  }, [authUser, resourcePolicy.isOffline]);

  const analyticsSummary = useMemo(
    () => getRevenueAnalyticsSummary(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [analyticsRevision, adminOpen, adminTab]
  );

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = books.filter((b) => {
      if (activeCategory !== 'All Books' && b.category !== activeCategory) {
        return false;
      }
      if (priceFilter === 'under_200' && b.price >= 200) return false;
      if (priceFilter === '200_500' && (b.price < 200 || b.price > 500)) return false;
      if (priceFilter === 'above_500' && b.price <= 500) return false;

      if (q) {
        const haystack = [
          b.title,
          b.author,
          b.isbn || '',
          b.category,
          b.language || '',
          b.description,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'newest') return b.createdAt - a.createdAt;
      if (sortBy === 'rating') return (b.rating || 0) - (a.rating || 0);
      // bestsellers
      const bsDiff = Number(Boolean(b.isBestSeller)) - Number(Boolean(a.isBestSeller));
      if (bsDiff !== 0) return bsDiff;
      return (b.rating || 0) - (a.rating || 0);
    });
    return sorted;
  }, [books, activeCategory, searchQuery, priceFilter, sortBy]);

  const openDirectOrder = (book: StoreBook) => {
    setDirectOrderBook(book);
    setOrderQty(1);
    setOrderConfirmedRef(null);
    trackRevenueEvent({
      type: 'direct_order_click',
      platform: 'upi',
      bookId: book.id,
      bookTitle: book.title,
      source: 'store_card',
    });
    setAnalyticsRevision((r) => r + 1);
  };

  const handleAffiliateClick = (
    platformId:
      | 'amazon'
      | 'flipkart'
      | 'meesho'
      | 'snapdeal'
      | 'bookswagon'
      | 'sapnaonline'
      | 'kitabwala'
      | 'google_play'
      | 'kindle',
    book: StoreBook,
    source: string
  ) => {
    trackRevenueEvent({
      type: 'affiliate_click',
      platform: platformId,
      bookId: book.id,
      bookTitle: book.title,
      source,
    });
    setAnalyticsRevision((r) => r + 1);
  };

  const handleUnlockAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyStoreAdminPin(pinInput)) {
      setStoreAdminUnlocked(true);
      setAdminUnlocked(true);
      setPinError(null);
      setPinInput('');
    } else {
      setPinError('Incorrect Store PIN. Default PIN is 1234.');
    }
  };

  const handleSaveBookListing = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDraft.title?.trim()) {
      onNotify?.('Please enter a book title.', 'error');
      return;
    }
    const prevIds = new Set(books.map((b) => b.id));
    const next = upsertStoreBook(editingDraft);
    setBooks(next);
    const savedBook =
      (editingDraft.id ? next.find((b) => b.id === editingDraft.id) : undefined) ||
      next.find((b) => !prevIds.has(b.id)) ||
      next[0];
    if (savedBook && isAdminUser(authUser)) {
      void upsertCloudStoreBook(authUser, savedBook).catch(() => {});
    }
    setEditingDraft(EMPTY_BOOK_DRAFT);
    onNotify?.(
      editingDraft.id ? 'Book listing updated in Store.' : 'New book added to Store.',
      'success'
    );
  };

  const handleDeleteBook = (book: StoreBook) => {
    const next = deleteStoreBook(book.id);
    setBooks(next);
    if (isAdminUser(authUser)) {
      void deleteCloudStoreBook(authUser, book.id).catch(() => {});
    }
    if (editingDraft.id === book.id) {
      setEditingDraft(EMPTY_BOOK_DRAFT);
    }
    onNotify?.(`Removed “${book.title}” from Store.`, 'info');
  };

  const handleExportStoreJson = () => {
    const json = exportStoreBooksJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bhasha-store-catalog-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('Store catalog JSON exported.', 'success');
  };

  const handleImportStoreJson = async (file: File) => {
    try {
      const text = await file.text();
      const res = importStoreBooksJson(text, 'merge');
      setBooks(res.books);
      onNotify?.(`Imported ${res.importedCount} store book listings.`, 'success');
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Could not import Store JSON.',
        'error'
      );
    }
  };

  const handleExportAnalyticsCsv = () => {
    const csv = exportRevenueAnalyticsCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bhasha-revenue-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('Analytics CSV downloaded.', 'success');
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const updated = updateAffiliateConfig(affiliateCfg);
    setAffiliateCfg(updated);
    onNotify?.('Affiliate tags, UPI & WhatsApp configuration saved.', 'success');
  };

  return (
    <section className="px-4 sm:px-6 py-5 sm:py-7 space-y-5">
      {/* 1. Editorial Storefront Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#D6CEBE] dark:border-[#3A342E] pb-4">
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-[0.14em] font-medium text-[#78716C] dark:text-[#A8A095]">
            Bhasha Book Store · Multi-Platform Print &amp; E-Book Hub
          </p>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight text-[#1C1917] dark:text-[#F5F2EB]">
            Buy Printed Books, NCERT Sets &amp; Exam Guides
          </h1>
          <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] max-w-2xl leading-relaxed">
            Compare editions across Amazon India, Flipkart, Meesho, Bookswagon, SapnaOnline,
            Google Play &amp; Kindle — or order directly from Bhasha Store via UPI &amp; WhatsApp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isProUser && (
            <button
              type="button"
              onClick={() => {
                trackRevenueEvent({ type: 'upgrade_click', source: 'store_header' });
                onOpenProModal();
              }}
              className="h-[36px] px-3 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Crown className="w-3.5 h-3.5" />
              Go Pro (₹49/mo)
            </button>
          )}
          <button
            type="button"
            onClick={() => setAdminOpen(true)}
            className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            Manage Store
          </button>
        </div>
      </div>

      {/* 2. Search, Category Tabs, Price Filter & Sort Bar */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#78716C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search store by book title, author, NCERT class, UPSC/JEE/NEET, or ISBN…"
              className="w-full h-[42px] pl-10 pr-9 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-sm text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear store search"
                onClick={() => setSearchQuery('')}
                className="w-6 h-6 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#78716C] absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter store books by price"
            value={priceFilter}
            onChange={(e) => setPriceFilter(e.target.value as StorePriceFilter)}
            className="h-[42px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer shrink-0"
          >
            <option value="all">All Prices</option>
            <option value="under_200">Under ₹200</option>
            <option value="200_500">₹200 – ₹500</option>
            <option value="above_500">Above ₹500</option>
          </select>

          <select
            aria-label="Sort store books"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as StoreSortOption)}
            className="h-[42px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer shrink-0"
          >
            <option value="bestsellers">Sort: Best Sellers</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="rating">Top Rated</option>
            <option value="newest">Newest Additions</option>
          </select>
        </div>

        {/* Clean Single-Row Scrollable Category Bar */}
        <div
          role="tablist"
          aria-label="Store categories"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
        >
          {STORE_CATEGORIES.map((category) => {
            const active = activeCategory === category;
            return (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(category)}
                className={`h-[32px] px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1C1917] dark:border-[#F5F2EB] bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
          <span className="tabular-nums">
            Showing <strong className="text-[#1C1917] dark:text-[#F5F2EB]">{filteredBooks.length}</strong>{' '}
            {filteredBooks.length === 1 ? 'edition' : 'editions'}
            {activeCategory !== 'All Books' ? ` in ${activeCategory}` : ''}
            {resourcePolicy.isOffline ? ' · Offline cached catalog' : ''}
          </span>
          {(searchQuery || priceFilter !== 'all' || activeCategory !== 'All Books') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setPriceFilter('all');
                setActiveCategory('All Books');
              }}
              className="text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD] hover:underline cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* 3. Uniform Storefront Catalog Grid */}
      {filteredBooks.length === 0 ? (
        <div className="py-12 px-4 text-center rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/45 dark:bg-[#201D1A] space-y-2">
          <p className="font-serif text-lg text-[#1C1917] dark:text-[#F5F2EB]">
            No store listings matched your filter
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            Clear your search, add a custom book listing inside Manage Store, or check digital editions in World Books.
          </p>
          {onOpenWorldWithBook && searchQuery.trim() && (
            <button
              type="button"
              onClick={() => onOpenWorldWithBook(searchQuery.trim())}
              className="mt-2 h-[36px] px-4 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              Search “{searchQuery.trim()}” in Free World Books
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-7">
          {filteredBooks.map((book) => {
            const savingsAmount = book.mrp > book.price ? book.mrp - book.price : 0;
            const discountPct =
              savingsAmount > 0 ? Math.round((savingsAmount / book.mrp) * 100) : 0;

            return (
              <article
                key={book.id}
                className="p-5 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-col justify-between gap-4 transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-sm"
              >
                {/* Top Cover + Editorial Meta */}
                <div className="flex gap-4 items-start">
                  <button
                    type="button"
                    onClick={() => setSelectedBook(book)}
                    className="w-[96px] aspect-[2/3] shrink-0 rounded-md overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5 cursor-pointer group"
                    aria-label={`View cover and store comparison for ${book.title}`}
                  >
                    <BookCoverImage
                      title={book.title}
                      author={book.author}
                      category={book.category}
                      coverUrl={book.coverUrl}
                      isbn={book.isbn}
                      resolveByMetadata
                      alt={`Original cover of ${book.title}`}
                      className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </button>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-[11px] font-medium text-[#78716C] dark:text-[#A8A095] truncate">
                      <span>{book.category}</span>
                      {book.badgeText && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="text-[#57534E] dark:text-[#D6CEBE]">{book.badgeText}</span>
                        </>
                      )}
                    </p>

                    <button
                      type="button"
                      onClick={() => setSelectedBook(book)}
                      className="text-left cursor-pointer group block w-full"
                    >
                      <h2 className="font-serif text-[16px] font-bold text-[#1C1917] dark:text-[#F5F2EB] group-hover:text-[#1D4ED8] dark:group-hover:text-[#60A5FA] leading-snug line-clamp-2 transition-colors">
                        {book.title}
                      </h2>
                    </button>

                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate">
                      {book.author}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#78716C] dark:text-[#A8A095] tabular-nums pt-0.5">
                      <span>{book.language || 'English'}</span>
                      {book.rating && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-0.5 text-[#57534E] dark:text-[#D6CEBE] font-medium">
                            <Star className="w-3 h-3 fill-current" />
                            {book.rating.toFixed(1)}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={book.inStock ? 'text-[#15803D] dark:text-[#86EFAC] font-medium' : 'text-[#9A3412] dark:text-[#FCA5A5]'}>
                        {book.inStock ? 'In Stock' : 'Out of Stock'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Streamlined Price Comparison Summary & Primary Focal Buy Direct Action */}
                <div className="pt-3.5 border-t border-[#EBE6DF] dark:border-[#2E2924] space-y-3.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold uppercase tracking-[0.06em] text-[#78716C] dark:text-[#A8A095]">
                        Price Comparison
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedBook(book)}
                        className="text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] underline underline-offset-2 whitespace-nowrap cursor-pointer"
                      >
                        Compare 9 stores
                      </button>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                        Direct Store Price
                      </span>
                      <div className="flex items-baseline gap-2 font-mono tabular-nums">
                        {book.mrp > book.price && (
                          <span className="text-xs line-through text-[#78716C] dark:text-[#A8A095]">
                            ₹{book.mrp}
                          </span>
                        )}
                        <span className="text-lg font-bold text-[#1C1917] dark:text-[#F5F2EB]">
                          ₹{book.price}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs pt-1 border-t border-dashed border-[#EBE6DF] dark:border-[#2E2924]">
                      <span className="text-[#78716C] dark:text-[#A8A095]">
                        {savingsAmount > 0 ? 'Savings vs. Retail MRP' : 'Standard Edition Pricing'}
                      </span>
                      {savingsAmount > 0 ? (
                        <span className="font-mono font-semibold tabular-nums text-[#15803D] dark:text-[#86EFAC] whitespace-nowrap">
                          Save ₹{savingsAmount} ({discountPct}%)
                        </span>
                      ) : (
                        <span className="font-mono font-medium tabular-nums text-[#57534E] dark:text-[#B8B0A4] whitespace-nowrap">
                          Best Direct Rate
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!book.inStock}
                    onClick={() => openDirectOrder(book)}
                    className="w-full h-[42px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] active:bg-[#1E3A8A] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-[13px] font-semibold shadow-sm inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
                  >
                    <ShoppingBag className="w-4 h-4 shrink-0" />
                    {book.inStock ? 'Buy Direct' : 'Out of Stock'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 4. Affiliate Disclosure & Responsive AdSense Slot */}
      <div className="space-y-3 pt-2">
        <AdSlot
          isProUser={isProUser}
          placement="store_grid_bottom"
          slotId="store-catalog-bottom"
          onUpgradeClick={onOpenProModal}
        />
        <p className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
          Affiliate &amp; Direct Sales Notice: Links to Amazon India, Flipkart, Meesho, Bookswagon,
          SapnaOnline, Snapdeal, KitabWala, Google Play Books, and Kindle may earn Bhasha Library a
          small reader commission at zero extra cost to you.
        </p>
      </div>

      {/* Product Detail & 9-Platform Comparison Modal */}
      {selectedBook && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="store-detail-title"
          className="fixed inset-0 z-50 bg-[#1C1917]/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        >
          <div className="w-full max-w-2xl rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl overflow-hidden my-auto">
            <div className="px-5 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#78716C] dark:text-[#A8A095] truncate">
                {selectedBook.category}
              </span>
              <button
                type="button"
                onClick={() => setSelectedBook(null)}
                aria-label="Close product details"
                className="w-7 h-7 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="flex flex-col sm:flex-row gap-4">
                <div className="w-[136px] sm:w-[152px] aspect-[2/3] mx-auto sm:mx-0 shrink-0 rounded-md overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-1">
                  <BookCoverImage
                    title={selectedBook.title}
                    author={selectedBook.author}
                    category={selectedBook.category}
                    coverUrl={selectedBook.coverUrl}
                    isbn={selectedBook.isbn}
                    resolveByMetadata
                    alt={`Original cover of ${selectedBook.title}`}
                    className="w-full h-full object-contain"
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <h2 id="store-detail-title" className="font-serif text-xl font-bold leading-snug">
                    {selectedBook.title}
                  </h2>
                  <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    By {selectedBook.author}
                    {selectedBook.edition ? ` · ${selectedBook.edition}` : ''}
                    {selectedBook.isbn ? ` · ISBN ${selectedBook.isbn}` : ''}
                    {selectedBook.pages ? ` · ${selectedBook.pages} pages` : ''}
                  </p>
                  <p className="text-xs sm:text-sm text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                    {selectedBook.description}
                  </p>
                  <div className="flex items-baseline gap-2.5 pt-1 font-mono tabular-nums">
                    <span className="text-xl font-bold">₹{selectedBook.price}</span>
                    {selectedBook.mrp > selectedBook.price && (
                      <span className="text-xs line-through text-[#78716C]">
                        MRP ₹{selectedBook.mrp}
                      </span>
                    )}
                    <span
                      className={`text-xs font-medium ${
                        selectedBook.inStock ? 'text-[#15803D] dark:text-[#86EFAC]' : 'text-[#9A3412]'
                      }`}
                    >
                      {selectedBook.inStock ? 'In Stock for Direct Dispatch' : 'Currently Out of Stock'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 9-Platform Buy Links */}
              <div className="space-y-2 pt-2 border-t border-[#EBE6DF] dark:border-[#2E2924]">
                <p className="text-[11px] uppercase tracking-wider font-semibold text-[#78716C] dark:text-[#A8A095]">
                  Compare &amp; Buy Across Verified Stores
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {buildAffiliatePlatformLinks({
                    title: selectedBook.title,
                    author: selectedBook.author,
                    isbn: selectedBook.isbn,
                    customUrls: selectedBook.customBuyUrls,
                  }).map((platform) => (
                    <a
                      key={platform.id}
                      href={platform.url}
                      target="_blank"
                      rel="noopener noreferrer sponsored"
                      onClick={() =>
                        handleAffiliateClick(platform.id, selectedBook, 'store_detail_modal')
                      }
                      className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{platform.name}</span>
                      <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
                    </a>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={!selectedBook.inStock}
                  onClick={() => {
                    const target = selectedBook;
                    setSelectedBook(null);
                    openDirectOrder(target);
                  }}
                  className="h-[40px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  Buy Direct via UPI / WhatsApp (₹{selectedBook.price})
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenWorldWithBook && (
                    <button
                      type="button"
                      onClick={() => {
                        const title = selectedBook.title;
                        setSelectedBook(null);
                        onOpenWorldWithBook(title);
                      }}
                      className="h-[38px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Search className="w-3.5 h-3.5 text-[#9A3412]" />
                      Find Free / Digital Copy
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedBook(null)}
                    className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>

              <AdSlot
                isProUser={isProUser}
                placement="modal_footer"
                slotId="store-detail-footer"
                onUpgradeClick={() => {
                  setSelectedBook(null);
                  onOpenProModal();
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Direct Sales Checkout Modal (UPI / WhatsApp / Razorpay Hook) */}
      {directOrderBook && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="direct-order-title"
          className="fixed inset-0 z-50 bg-[#1C1917]/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl overflow-hidden my-auto">
            <div className="px-5 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 aspect-[2/3] shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]">
                  <BookCoverImage
                    title={directOrderBook.title}
                    author={directOrderBook.author}
                    category={directOrderBook.category}
                    coverUrl={directOrderBook.coverUrl}
                    isbn={directOrderBook.isbn}
                    resolveByMetadata
                    alt={directOrderBook.title}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                    Direct Store Order
                  </p>
                  <h2 id="direct-order-title" className="font-serif text-lg font-bold truncate">
                    {directOrderBook.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDirectOrderBook(null)}
                aria-label="Close direct order dialog"
                className="w-7 h-7 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs">
              {orderConfirmedRef ? (
                <div className="rounded-lg border border-[#15803D]/30 bg-[#15803D]/8 p-4 space-y-2.5 text-center">
                  <div className="w-9 h-9 rounded-full bg-[#15803D] text-white flex items-center justify-center mx-auto">
                    <Check className="w-5 h-5" />
                  </div>
                  <h3 className="font-serif text-base font-bold">
                    Order Request Recorded ({orderConfirmedRef})
                  </h3>
                  <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                    {orderQty} × {directOrderBook.title} · Total{' '}
                    <strong className="font-mono">₹{directOrderBook.price * orderQty}</strong> (
                    {paymentMethod})
                  </p>
                  <div className="pt-2 flex flex-wrap justify-center gap-2">
                    <a
                      href={buildWhatsAppOrderUrl({
                        bookTitle: directOrderBook.title,
                        bookAuthor: directOrderBook.author,
                        isbn: directOrderBook.isbn,
                        unitPrice: directOrderBook.price,
                        quantity: orderQty,
                        customerName,
                        customerPhone,
                        customerAddress,
                        paymentMethod,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-[36px] px-4 rounded-md bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      Send Confirmation on WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => setDirectOrderBook(null)}
                      className="h-[36px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] font-medium cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Quantity & Total */}
                  <div className="flex items-center justify-between p-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A]">
                    <div>
                      <span className="text-[#57534E] dark:text-[#B8B0A4]">Unit Price: </span>
                      <strong className="font-mono tabular-nums">₹{directOrderBook.price}</strong>
                    </div>
                    <div className="flex items-center gap-2">
                      <label htmlFor="order-qty" className="text-[#57534E] dark:text-[#B8B0A4]">
                        Qty:
                      </label>
                      <input
                        id="order-qty"
                        type="number"
                        min={1}
                        max={50}
                        value={orderQty}
                        onChange={(e) =>
                          setOrderQty(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                        }
                        className="w-16 h-[32px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] font-mono tabular-nums text-center"
                      />
                      <span className="font-mono font-bold text-sm tabular-nums text-[#9A3412] dark:text-[#FDBA74]">
                        Total: ₹{directOrderBook.price * orderQty}
                      </span>
                    </div>
                  </div>

                  {/* Customer Shipping Details */}
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block mb-1 font-medium">Full Name</label>
                        <input
                          type="text"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Student / Buyer Name"
                          className="w-full h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A]"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium">Mobile / WhatsApp</label>
                        <input
                          type="tel"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="+91 98XXXXXXXX"
                          className="w-full h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block mb-1 font-medium">Delivery Address &amp; PIN</label>
                      <textarea
                        rows={2}
                        value={customerAddress}
                        onChange={(e) => setCustomerAddress(e.target.value)}
                        placeholder="House/Hostel, Street, City, State, PIN Code"
                        className="w-full p-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A]"
                      />
                    </div>
                  </div>

                  {/* Payment Mode & UPI Box */}
                  <div className="rounded-md border border-[#D6CEBE] dark:border-[#3A342E] p-3 space-y-2.5 bg-[#F3EFE6]/40 dark:bg-[#201D1A]">
                    <div className="flex items-center gap-3">
                      <span className="font-medium">Payment:</span>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="store-pay-method"
                          checked={paymentMethod === 'UPI'}
                          onChange={() => setPaymentMethod('UPI')}
                        />
                        <span>UPI Instant Pay</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="store-pay-method"
                          checked={paymentMethod === 'COD'}
                          onChange={() => setPaymentMethod('COD')}
                        />
                        <span>WhatsApp / COD Confirm</span>
                      </label>
                    </div>

                    {paymentMethod === 'UPI' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#EBE6DF] dark:border-[#2E2924]">
                        <div className="font-mono">
                          <span className="text-[#78716C]">UPI ID: </span>
                          <strong>{affiliateCfg.upiId}</strong>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(affiliateCfg.upiId);
                                setCopiedUpi(true);
                                window.setTimeout(() => setCopiedUpi(false), 1600);
                              } catch {
                                onNotify?.(`UPI: ${affiliateCfg.upiId}`, 'info');
                              }
                            }}
                            className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            {copiedUpi ? 'Copied' : 'Copy'}
                          </button>
                          <a
                            href={buildUpiDeepLink({
                              amountInr: directOrderBook.price * orderQty,
                              note: `Book: ${directOrderBook.title}`,
                            })}
                            className="h-[28px] px-2.5 rounded bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-medium inline-flex items-center gap-1"
                          >
                            <Smartphone className="w-3 h-3" />
                            Pay via UPI App
                          </a>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Submit Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href={
                        directOrderBook.directOrderUrl ||
                        buildWhatsAppOrderUrl({
                          bookTitle: directOrderBook.title,
                          bookAuthor: directOrderBook.author,
                          isbn: directOrderBook.isbn,
                          unitPrice: directOrderBook.price,
                          quantity: orderQty,
                          customerName,
                          customerPhone,
                          customerAddress,
                          paymentMethod,
                        })
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        trackRevenueEvent({
                          type: 'direct_order_click',
                          platform: 'whatsapp',
                          bookId: directOrderBook.id,
                          bookTitle: directOrderBook.title,
                          source: 'direct_order_modal',
                        });
                        setAnalyticsRevision((r) => r + 1);
                      }}
                      className="h-[38px] px-4 rounded-md bg-[#15803D] hover:bg-[#166534] text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      Order via WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        const ref = `ORD-${Date.now().toString(36).toUpperCase()}`;
                        setOrderConfirmedRef(ref);
                        onNotify?.(`Order summary ready (${ref}).`, 'success');
                      }}
                      className="h-[38px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] font-semibold cursor-pointer"
                    >
                      Generate Order Receipt
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Store Admin Panel Modal (PIN-Protected Listings + Analytics + Affiliate Config + JSON) */}
      {adminOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="store-admin-title"
          className="fixed inset-0 z-50 bg-[#1C1917]/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        >
          <div className="w-full max-w-4xl rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl overflow-hidden my-auto">
            <div className="px-5 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {adminUnlocked ? (
                  <Unlock className="w-4 h-4 text-[#15803D]" />
                ) : (
                  <Lock className="w-4 h-4 text-[#9A3412]" />
                )}
                <h2 id="store-admin-title" className="font-serif text-lg font-bold">
                  Store Seller Admin &amp; Revenue Analytics
                </h2>
              </div>

              <div className="flex items-center gap-2">
                {adminUnlocked && (
                  <button
                    type="button"
                    onClick={() => {
                      setStoreAdminUnlocked(false);
                      setAdminUnlocked(false);
                    }}
                    className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] font-medium cursor-pointer"
                  >
                    Lock PIN
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAdminOpen(false)}
                  aria-label="Close Store Admin"
                  className="w-7 h-7 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {!adminUnlocked ? (
              <form onSubmit={handleUnlockAdmin} className="p-6 max-w-sm mx-auto space-y-3 text-xs">
                <p className="text-sm font-serif font-semibold">
                  Enter Store Seller PIN to Manage Listings &amp; Config
                </p>
                <p className="text-[#57534E] dark:text-[#B8B0A4]">
                  Default owner PIN is <code className="font-mono font-bold">1234</code> (changeable
                  after unlock).
                </p>
                <input
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Enter Store PIN (1234)"
                  className="w-full h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                />
                {pinError && <p className="text-[#9A3412] dark:text-[#FCA5A5]">{pinError}</p>}
                <button
                  type="submit"
                  className="h-[38px] w-full rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-semibold cursor-pointer"
                >
                  Unlock Store Admin
                </button>
              </form>
            ) : (
              <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
                {/* Admin Sub-tabs */}
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[#D6CEBE] dark:border-[#3A342E] pb-3">
                  {(
                    [
                      { id: 'listings', label: `Listings (${books.length})`, icon: ShoppingBag },
                      { id: 'analytics', label: 'Analytics & Clicks', icon: BarChart3 },
                      { id: 'config', label: 'Affiliate & UPI Config', icon: Settings },
                      { id: 'backup', label: 'JSON Import / Export', icon: Download },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setAdminTab(t.id)}
                        className={`h-[32px] px-3 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                          adminTab === t.id
                            ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                            : 'border border-[#D6CEBE] dark:border-[#3A342E] text-[#57534E] dark:text-[#B8B0A4]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {/* Tab 1: Add / Edit / Delete Book Listings */}
                {adminTab === 'listings' && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <form
                      onSubmit={handleSaveBookListing}
                      className="lg:col-span-6 p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#201D1A] space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="font-serif text-sm font-bold">
                          {editingDraft.id ? 'Edit Book Listing' : 'Add New Book Listing'}
                        </h3>
                        {editingDraft.id && (
                          <button
                            type="button"
                            onClick={() => setEditingDraft(EMPTY_BOOK_DRAFT)}
                            className="text-[11px] text-[#9A3412] hover:underline cursor-pointer"
                          >
                            + New Listing
                          </button>
                        )}
                      </div>

                      <input
                        type="text"
                        required
                        placeholder="Book Title *"
                        value={editingDraft.title || ''}
                        onChange={(e) => setEditingDraft((d) => ({ ...d, title: e.target.value }))}
                        className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Author *"
                          value={editingDraft.author || ''}
                          onChange={(e) =>
                            setEditingDraft((d) => ({ ...d, author: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]"
                        />
                        <input
                          type="text"
                          placeholder="ISBN (optional)"
                          value={editingDraft.isbn || ''}
                          onChange={(e) => setEditingDraft((d) => ({ ...d, isbn: e.target.value }))}
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] font-mono"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={editingDraft.category || 'School & NCERT (Class 1–12)'}
                          onChange={(e) =>
                            setEditingDraft((d) => ({
                              ...d,
                              category: e.target.value as Exclude<StoreCategory, 'All Books'>,
                            }))
                          }
                          className="w-full h-[34px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]"
                        >
                          {STORE_CATEGORIES.filter((c) => c !== 'All Books').map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          placeholder="Badge (e.g. Best Seller)"
                          value={editingDraft.badgeText || ''}
                          onChange={(e) =>
                            setEditingDraft((d) => ({ ...d, badgeText: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="text-[10px] text-[#78716C]">MRP (₹)</label>
                          <input
                            type="number"
                            min={1}
                            value={editingDraft.mrp ?? 299}
                            onChange={(e) =>
                              setEditingDraft((d) => ({ ...d, mrp: Number(e.target.value) || 1 }))
                            }
                            className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-[#78716C]">Selling Price (₹)</label>
                          <input
                            type="number"
                            min={1}
                            value={editingDraft.price ?? 229}
                            onChange={(e) =>
                              setEditingDraft((d) => ({ ...d, price: Number(e.target.value) || 1 }))
                            }
                            className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] font-mono"
                          />
                        </div>
                        <div className="flex items-end pb-1.5">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editingDraft.inStock !== false}
                              onChange={(e) =>
                                setEditingDraft((d) => ({ ...d, inStock: e.target.checked }))
                              }
                            />
                            <span>In Stock</span>
                          </label>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <div className="w-10 aspect-[2/3] shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]">
                          <BookCoverImage
                            title={editingDraft.title || 'Book Preview'}
                            author={editingDraft.author || 'Author'}
                            category={editingDraft.category}
                            coverUrl={editingDraft.coverUrl}
                            isbn={editingDraft.isbn}
                            resolveByMetadata={Boolean(editingDraft.title?.trim() || editingDraft.isbn?.trim())}
                            alt={editingDraft.title || 'Cover preview'}
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <input
                          type="url"
                          placeholder="Cover Image URL (auto-finds original cover by ISBN/Title if blank)"
                          value={editingDraft.coverUrl || ''}
                          onChange={(e) =>
                            setEditingDraft((d) => ({ ...d, coverUrl: e.target.value }))
                          }
                          className="flex-1 min-w-0 h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]"
                        />
                      </div>
                      <textarea
                        rows={2}
                        placeholder="Short description…"
                        value={editingDraft.description || ''}
                        onChange={(e) =>
                          setEditingDraft((d) => ({ ...d, description: e.target.value }))
                        }
                        className="w-full p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="url"
                          placeholder="Custom Amazon URL"
                          value={editingDraft.customBuyUrls?.amazon || ''}
                          onChange={(e) =>
                            setEditingDraft((d) => ({
                              ...d,
                              customBuyUrls: { ...(d.customBuyUrls || {}), amazon: e.target.value },
                            }))
                          }
                          className="w-full h-[32px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[11px]"
                        />
                        <input
                          type="url"
                          placeholder="Custom Flipkart URL"
                          value={editingDraft.customBuyUrls?.flipkart || ''}
                          onChange={(e) =>
                            setEditingDraft((d) => ({
                              ...d,
                              customBuyUrls: { ...(d.customBuyUrls || {}), flipkart: e.target.value },
                            }))
                          }
                          className="w-full h-[32px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[11px]"
                        />
                        <input
                          type="url"
                          placeholder="Custom Meesho URL"
                          value={editingDraft.customBuyUrls?.meesho || ''}
                          onChange={(e) =>
                            setEditingDraft((d) => ({
                              ...d,
                              customBuyUrls: { ...(d.customBuyUrls || {}), meesho: e.target.value },
                            }))
                          }
                          className="w-full h-[32px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[11px]"
                        />
                      </div>

                      <button
                        type="submit"
                        className="h-[36px] w-full rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {editingDraft.id ? 'Update Listing' : 'Add Book to Store'}
                      </button>
                    </form>

                    {/* Existing Store Catalog List */}
                    <div className="lg:col-span-6 space-y-2 max-h-[420px] overflow-y-auto pr-1">
                      {books.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 aspect-[2/3] shrink-0 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412]">
                              <BookCoverImage
                                title={item.title}
                                author={item.author}
                                category={item.category}
                                coverUrl={item.coverUrl}
                                isbn={item.isbn}
                                resolveByMetadata
                                alt={item.title}
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="font-serif font-semibold truncate">{item.title}</p>
                              <p className="text-[11px] text-[#78716C] truncate font-mono tabular-nums">
                                ₹{item.price} · {item.category} · {item.inStock ? 'In Stock' : 'Out'}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={`Edit ${item.title}`}
                              onClick={() => setEditingDraft(item)}
                              className="w-7 h-7 rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${item.title}`}
                              onClick={() => handleDeleteBook(item)}
                              className="w-7 h-7 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[#9A3412] flex items-center justify-center hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tab 2: Privacy-Safe Revenue Analytics */}
                {adminTab === 'analytics' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                      <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A]">
                        <p className="text-[11px] font-sans text-[#78716C]">Affiliate Clicks</p>
                        <p className="text-xl font-bold mt-1">{analyticsSummary.affiliateClicks}</p>
                      </div>
                      <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A]">
                        <p className="text-[11px] font-sans text-[#78716C]">Direct Orders</p>
                        <p className="text-xl font-bold mt-1">
                          {analyticsSummary.directOrderClicks}
                        </p>
                      </div>
                      <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A]">
                        <p className="text-[11px] font-sans text-[#78716C]">Pro Upgrade Clicks</p>
                        <p className="text-xl font-bold mt-1">{analyticsSummary.upgradeClicks}</p>
                      </div>
                      <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A]">
                        <p className="text-[11px] font-sans text-[#78716C]">Ad Impressions</p>
                        <p className="text-xl font-bold mt-1">{analyticsSummary.adImpressions}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] space-y-2">
                        <h4 className="font-serif text-sm font-bold">Clicks by Platform</h4>
                        {analyticsSummary.byPlatform.length === 0 ? (
                          <p className="text-[#78716C]">No platform clicks tracked yet.</p>
                        ) : (
                          <ul className="space-y-1 font-mono tabular-nums">
                            {analyticsSummary.byPlatform.map((row) => (
                              <li
                                key={row.platform}
                                className="flex items-center justify-between py-1 border-b border-[#EBE6DF] dark:border-[#2E2924]"
                              >
                                <span className="capitalize">{row.platform.replace('_', ' ')}</span>
                                <strong>{row.count}</strong>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] space-y-2">
                        <h4 className="font-serif text-sm font-bold">Top Clicked Books</h4>
                        {analyticsSummary.topBooks.length === 0 ? (
                          <p className="text-[#78716C]">No book click activity yet.</p>
                        ) : (
                          <ul className="space-y-1">
                            {analyticsSummary.topBooks.map((row) => (
                              <li
                                key={row.title}
                                className="flex items-center justify-between gap-2 py-1 border-b border-[#EBE6DF] dark:border-[#2E2924]"
                              >
                                <span className="truncate">{row.title}</span>
                                <strong className="font-mono tabular-nums shrink-0">
                                  {row.count}
                                </strong>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleExportAnalyticsCsv}
                        className="h-[34px] px-3 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export Analytics CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          resetRevenueAnalytics();
                          setAnalyticsRevision((r) => r + 1);
                          onNotify?.('Analytics counters cleared.', 'info');
                        }}
                        className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-[#9A3412] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Analytics
                      </button>
                    </div>
                  </div>
                )}

                {/* Tab 3: Affiliate Tags, UPI & WhatsApp Config */}
                {adminTab === 'config' && (
                  <form onSubmit={handleSaveConfig} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Amazon India Tag
                        </label>
                        <input
                          type="text"
                          value={affiliateCfg.amazonTag}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, amazonTag: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Flipkart Aff ID
                        </label>
                        <input
                          type="text"
                          value={affiliateCfg.flipkartAffId}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, flipkartAffId: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Meesho Partner ID
                        </label>
                        <input
                          type="text"
                          value={affiliateCfg.meeshoPartnerId}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, meeshoPartnerId: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Owner WhatsApp (with country code)
                        </label>
                        <input
                          type="text"
                          value={affiliateCfg.ownerWhatsApp}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, ownerWhatsApp: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">Store UPI ID</label>
                        <input
                          type="text"
                          value={affiliateCfg.upiId}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, upiId: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Razorpay Live Key ID
                        </label>
                        <input
                          type="text"
                          placeholder="rzp_live_..."
                          value={affiliateCfg.razorpayKeyId}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, razorpayKeyId: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Google AdSense Client ID
                        </label>
                        <input
                          type="text"
                          value={affiliateCfg.adSenseClientId}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, adSenseClientId: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          AdSense Display Slot ID (Numeric, optional)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="e.g. 1234567890"
                          value={affiliateCfg.adSenseSlotId}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({
                              ...c,
                              adSenseSlotId: e.target.value.replace(/[^\d]/g, '').slice(0, 16),
                            }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1">
                          Store Admin PIN
                        </label>
                        <input
                          type="text"
                          value={affiliateCfg.storeAdminPin}
                          onChange={(e) =>
                            setAffiliateCfg((c) => ({ ...c, storeAdminPin: e.target.value }))
                          }
                          className="w-full h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] font-mono"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="h-[36px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] font-semibold cursor-pointer"
                    >
                      Save Store &amp; Affiliate Config
                    </button>
                  </form>
                )}

                {/* Tab 4: Bulk JSON Import / Export / Reset */}
                {adminTab === 'backup' && (
                  <div className="space-y-3">
                    <p className="text-[#57534E] dark:text-[#B8B0A4]">
                      Back up your Store book catalog as a portable <code className="font-mono">.json</code>{' '}
                      file or bulk-import new books anytime.
                    </p>
                    <input
                      ref={jsonFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          void handleImportStoreJson(f);
                          e.target.value = '';
                        }
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleExportStoreJson}
                        className="h-[36px] px-3.5 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export Store JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => jsonFileInputRef.current?.click()}
                        className="h-[36px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Import Store JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const restored = resetStoreBooksToDefault();
                          setBooks(restored);
                          onNotify?.('Store catalog reset to default starter books.', 'info');
                        }}
                        className="h-[36px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-[#9A3412] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset to Starter Catalog
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
