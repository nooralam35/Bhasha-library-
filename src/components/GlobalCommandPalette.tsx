import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  Cloud,
  Crown,
  FileDown,
  Globe,
  Headphones,
  Home,
  Keyboard,
  Languages,
  Library,
  Mic,
  Monitor,
  Moon,
  Search,
  ShoppingBag,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type { AppTab, BookRecord } from '../types';
import type { QuranWorkspaceTab } from './QuranView';

export interface GlobalCommandItem {
  id: string;
  label: string;
  subtitle: string;
  group: 'Workspaces' | 'Library Books' | 'Tools & Account';
  keywords: string;
  icon: React.ReactNode;
  run: () => void;
}

interface GlobalCommandPaletteProps {
  open: boolean;
  onClose: () => void;
  books: BookRecord[];
  darkMode: boolean;
  isProUser: boolean;
  isSignedIn: boolean;
  onSelectTab: (tab: AppTab) => void;
  onOpenQuranSection: (subTab: QuranWorkspaceTab) => void;
  onOpenConverter: () => void;
  onOpenBook: (bookId: string) => void;
  onSearchWorldBooks: (query: string) => void;
  onSearchStoreBooks: (query: string) => void;
  onTriggerUpload: () => void;
  onOpenVoiceTranslator: () => void;
  onOpenVoiceStudio: () => void;
  onToggleDarkMode: () => void;
  onOpenAuthModal: () => void;
  onOpenProModal: () => void;
  onOpenShortcuts?: () => void;
  keepScreenAwake?: boolean;
  onToggleKeepScreenAwake?: () => void;
}

export const GlobalCommandPalette: React.FC<GlobalCommandPaletteProps> = ({
  open,
  onClose,
  books,
  darkMode,
  isProUser,
  isSignedIn,
  onSelectTab,
  onOpenQuranSection,
  onOpenConverter,
  onOpenBook,
  onSearchWorldBooks,
  onSearchStoreBooks,
  onTriggerUpload,
  onOpenVoiceTranslator,
  onOpenVoiceStudio,
  onToggleDarkMode,
  onOpenAuthModal,
  onOpenProModal,
  onOpenShortcuts,
  keepScreenAwake = false,
  onToggleKeepScreenAwake,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  const trimmed = query.trim();

  const items = useMemo<GlobalCommandItem[]>(() => {
    const closeAndRun = (fn: () => void) => () => {
      onClose();
      fn();
    };

    const baseItems: GlobalCommandItem[] = [
      {
        id: 'nav-welcome',
        label: 'Home Hub',
        subtitle: 'Overview, sample reader, and quick jump across all workspaces',
        group: 'Workspaces',
        keywords: 'home start landing welcome overview',
        icon: <Home className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(() => onSelectTab('welcome')),
      },
      {
        id: 'nav-world',
        label: 'World Books Discovery',
        subtitle: 'Search Archive, Gutenberg, NCERT, OpenStax, arXiv, Wikisource & direct PDFs',
        group: 'Workspaces',
        keywords: 'world books search pdf epub archive gutenberg ncert download free',
        icon: <Globe className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(() => onSelectTab('world')),
      },
      {
        id: 'nav-reader',
        label: 'Multilingual Book & PDF Reader',
        subtitle: 'Dual-pane translation, OCR overlay, word dictionary & synchronized audio',
        group: 'Workspaces',
        keywords: 'reader pdf epub translate dual pane hindi urdu ocr',
        icon: <BookOpen className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(() => onSelectTab('reader')),
      },
      {
        id: 'nav-library',
        label: 'Personal Library & Stats',
        subtitle: `Saved offline editions (${books.length}), reading streak & backup JSON`,
        group: 'Workspaces',
        keywords: 'library offline saved books stats streak backup json',
        icon: <Library className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(() => onSelectTab('library')),
      },
      {
        id: 'nav-store',
        label: 'Buy Books Store',
        subtitle: 'Compare print editions, NCERT, JEE/NEET/UPSC, UPI & direct checkout',
        group: 'Workspaces',
        keywords: 'buy books store print amazon flipkart upi order shop',
        icon: <ShoppingBag className="w-4 h-4 text-[#1D4ED8] dark:text-[#93C5FD]" />,
        run: closeAndRun(() => onSelectTab('store')),
      },
      {
        id: 'nav-export',
        label: 'Export Bilingual PDF',
        subtitle: 'Generate Devanagari, Nastaliq Urdu, Arabic & English print-ready PDFs',
        group: 'Workspaces',
        keywords: 'export pdf print bilingual hindi urdu arabic download',
        icon: <FileDown className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(() => onSelectTab('export')),
      },
      {
        id: 'nav-quran',
        label: '30-Para Quran Mushaf',
        subtitle: 'IndoPak & Uthmani Mushaf, Qari recitation, word-by-word & Tafsir',
        group: 'Workspaces',
        keywords: 'quran para surah mushaf tafsir tilawat recitation arabic',
        icon: <BookMarked className="w-4 h-4 text-[#15803D] dark:text-[#86EFAC]" />,
        run: closeAndRun(() => onOpenQuranSection('reader')),
      },
      {
        id: 'nav-hadith',
        label: 'Verified Hadith Library',
        subtitle: 'Bukhari, Muslim & major collections with translation and study notes',
        group: 'Workspaces',
        keywords: 'hadith bukhari muslim sunnah islam arabic books',
        icon: <BookMarked className="w-4 h-4 text-[#15803D] dark:text-[#86EFAC]" />,
        run: closeAndRun(() => onOpenQuranSection('hadith')),
      },
      {
        id: 'nav-arabic',
        label: 'Classical Arabic Books Archive',
        subtitle: 'Open and translate classic Arabic works into Hindi, Urdu & English',
        group: 'Workspaces',
        keywords: 'arabic books classical scholarship kitab translate',
        icon: <Languages className="w-4 h-4 text-[#15803D] dark:text-[#86EFAC]" />,
        run: closeAndRun(() => onOpenQuranSection('books')),
      },
      {
        id: 'nav-converter',
        label: 'Live Text & Script Converter',
        subtitle: 'Translate, transliterate Hindi/Urdu/Arabic, and rewrite literary prose',
        group: 'Tools & Account',
        keywords: 'converter translate transliterate hindi urdu devanagari literary rewrite',
        icon: <Languages className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(onOpenConverter),
      },
      {
        id: 'tool-upload',
        label: 'Upload Local PDF / EPUB / TXT',
        subtitle: 'Open any document from your device with offline OCR & narration',
        group: 'Tools & Account',
        keywords: 'upload import pdf epub txt local file device',
        icon: <Upload className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(onTriggerUpload),
      },
      {
        id: 'tool-voice-translator',
        label: 'Live Mic Voice Translator',
        subtitle: 'Speak in one language and hear instant translated playback',
        group: 'Tools & Account',
        keywords: 'voice translator microphone speech speak translate audio',
        icon: <Mic className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(onOpenVoiceTranslator),
      },
      {
        id: 'tool-voice-studio',
        label: 'Natural Voice Audiobook Studio',
        subtitle: 'Choose 18+ AI/natural reader personas, speed, sleep timer & ambient audio',
        group: 'Tools & Account',
        keywords: 'audiobook voice studio persona narrator speed sleep timer',
        icon: <Headphones className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(onOpenVoiceStudio),
      },
      {
        id: 'tool-theme',
        label: darkMode ? 'Switch to Warm Paper Light Theme' : 'Switch to Deep Focus Dark Theme',
        subtitle: 'Toggle reading surface palette globally across all views',
        group: 'Tools & Account',
        keywords: 'theme dark light warm paper mode appearance',
        icon: darkMode ? (
          <Sun className="w-4 h-4 text-[#B45309]" />
        ) : (
          <Moon className="w-4 h-4 text-[#57534E]" />
        ),
        run: closeAndRun(onToggleDarkMode),
      },
      {
        id: 'tool-account',
        label: isSignedIn ? 'Cloud Account & Platform Sync' : 'Sign In & Cross-Device Sync',
        subtitle: 'Manage Firebase cloud sync, custom backend server URL & profile',
        group: 'Tools & Account',
        keywords: 'account sign in login firebase sync profile server api backend',
        icon: <Cloud className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(onOpenAuthModal),
      },
      {
        id: 'tool-pro',
        label: isProUser ? 'Manage Bhasha Pro Plan' : 'Upgrade to Bhasha Pro',
        subtitle: 'Ad-free reading, unlimited offline chapters & priority neural voices',
        group: 'Tools & Account',
        keywords: 'pro upgrade subscription upi razorpay ad free',
        icon: <Crown className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
        run: closeAndRun(onOpenProModal),
      },
      ...(onOpenShortcuts
        ? [
            {
              id: 'tool-shortcuts',
              label: 'Keyboard Shortcuts Guide (?)',
              subtitle: 'Play/Pause (Space/K), Seek (J/L), Speed (,/.), Bookmark (B), Dual-Pane (D)',
              group: 'Tools & Account' as const,
              keywords: 'keyboard shortcuts hotkeys space play pause speed keybindings help',
              icon: <Keyboard className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
              run: closeAndRun(onOpenShortcuts),
            },
          ]
        : []),
      ...(onToggleKeepScreenAwake
        ? [
            {
              id: 'tool-wake-lock',
              label: keepScreenAwake ? 'Disable Screen Always Awake' : 'Keep Screen Awake While Reading',
              subtitle: 'Prevent PC or mobile screen auto-sleep while audiobook is active',
              group: 'Tools & Account' as const,
              keywords: 'wake lock screen off awake background sleep keep alive',
              icon: <Monitor className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
              run: closeAndRun(onToggleKeepScreenAwake),
            },
          ]
        : []),
    ];

    const dynamicSearchActions: GlobalCommandItem[] =
      trimmed.length >= 2
        ? [
            {
              id: 'search-world-query',
              label: `Search World Books for “${trimmed}”`,
              subtitle: 'Search Archive, Gutenberg, OpenLibrary, NCERT & open academic repositories',
              group: 'Workspaces',
              keywords: trimmed,
              icon: <Sparkles className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />,
              run: closeAndRun(() => onSearchWorldBooks(trimmed)),
            },
            {
              id: 'search-store-query',
              label: `Search Buy Books Store for “${trimmed}”`,
              subtitle: 'Find print editions, ISBN matches & lowest retailer prices',
              group: 'Workspaces',
              keywords: trimmed,
              icon: <ShoppingBag className="w-4 h-4 text-[#1D4ED8] dark:text-[#93C5FD]" />,
              run: closeAndRun(() => onSearchStoreBooks(trimmed)),
            },
          ]
        : [];

    const matchedBooks: GlobalCommandItem[] = books
      .filter((b) => {
        if (!trimmed) return true;
        const q = trimmed.toLowerCase();
        return (
          b.title.toLowerCase().includes(q) ||
          (b.author || '').toLowerCase().includes(q) ||
          (b.category || '').toLowerCase().includes(q)
        );
      })
      .slice(0, trimmed ? 6 : 3)
      .map((b) => ({
        id: `book-${b.id}`,
        label: b.title,
        subtitle: `${b.author || 'Personal Library'} · ${b.chapters?.length || b.totalPages || 1} sections · Open in Reader`,
        group: 'Library Books' as const,
        keywords: `${b.title} ${b.author || ''} ${b.category || ''}`,
        icon: <BookOpen className="w-4 h-4 text-[#57534E] dark:text-[#B8B0A4]" />,
        run: closeAndRun(() => onOpenBook(b.id)),
      }));

    if (!trimmed) {
      return [...baseItems, ...matchedBooks];
    }

    const q = trimmed.toLowerCase();
    const filteredBase = baseItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );

    return [...dynamicSearchActions, ...matchedBooks, ...filteredBase];
  }, [
    books,
    darkMode,
    isProUser,
    isSignedIn,
    keepScreenAwake,
    onClose,
    onOpenAuthModal,
    onOpenBook,
    onOpenConverter,
    onOpenProModal,
    onOpenQuranSection,
    onOpenShortcuts,
    onOpenVoiceStudio,
    onOpenVoiceTranslator,
    onSearchStoreBooks,
    onSearchWorldBooks,
    onSelectTab,
    onToggleDarkMode,
    onToggleKeepScreenAwake,
    onTriggerUpload,
    trimmed,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick feature and book switcher"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 sm:px-4 bg-black/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl rounded-2xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] shadow-2xl overflow-hidden text-[#1C1917] dark:text-[#F5F2EB]">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#D6CEBE] dark:border-[#3A342E]">
          <Search className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Jump to any feature, Quran, Hadith, book title, or search World & Print Store…"
            className="flex-1 min-w-0 bg-transparent text-sm placeholder:text-[#78716C] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick switcher"
            className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] inline-flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[62vh] overflow-y-auto divide-y divide-[#D6CEBE]/45 dark:divide-[#3A342E]/60">
          {items.map((item, idx) => {
            const isSelected = idx === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={item.run}
                className={`w-full min-h-[52px] px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#F3EFE6] dark:bg-[#26221E]'
                    : 'hover:bg-[#F3EFE6]/60 dark:hover:bg-[#201D1A]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-center shrink-0">
                    {item.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{item.label}</p>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-wide text-[#78716C] dark:text-[#A8A095]">
                    {item.group}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#78716C]" aria-hidden="true" />
                </div>
              </button>
            );
          })}
        </div>

        <div className="px-4 py-2 border-t border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] flex items-center justify-between text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
          <span>Use ↑ ↓ and Enter to launch any workspace</span>
          <span className="font-mono">Ctrl / ⌘ + K</span>
        </div>
      </div>
    </div>
  );
};
