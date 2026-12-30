import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cloud,
  Globe2,
  Headphones,
  Languages,
  Loader2,
  LogIn,
  LogOut,
  Pause,
  Play,
  ShieldCheck,
  Upload,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { AppTab } from '../types';
import { BhashaLibraryMark } from './TopNav';
import welcomeHeroImg from '../assets/images/welcome_hero_library_1798262306113.jpg';
import welcomeAudiobookImg from '../assets/images/welcome_audiobook_study_1798262307635.jpg';

interface WelcomeViewProps {
  booksCount: number;
  isProUser: boolean;
  onNavigateTab: (tab: AppTab) => void;
  onTriggerUpload: () => void;
  onOpenProModal: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type ReaderPreviewMode = 'original' | 'hindi' | 'urdu' | 'dual';

interface SampleVerse {
  original: string;
  hindi: string;
  urdu: string;
}

const SAMPLE_PASSAGE: SampleVerse[] = [
  {
    original: 'Where the mind is without fear and the head is held high;',
    hindi: 'जहाँ मन भय से मुक्त हो और मस्तक सम्मान से ऊँचा रहे;',
    urdu: 'جہاں ذہن خوف سے آزاد ہو اور سر فخر سے بلند رہے؛',
  },
  {
    original: 'Where knowledge is free and every voice is heard across languages.',
    hindi: 'जहाँ ज्ञान सबके लिए सुलभ हो और हर भाषा में स्वर सुनाई दे।',
    urdu: 'جہاں علم سب کے لیے آزاد ہو اور ہر زبان میں آواز سنائی دے۔',
  },
];

const READER_MODES: Array<{ id: ReaderPreviewMode; label: string }> = [
  { id: 'original', label: 'Original English' },
  { id: 'hindi', label: 'Hindi Translation' },
  { id: 'urdu', label: 'Urdu Script' },
  { id: 'dual', label: 'Dual-Pane' },
];

const AUDIO_SPEEDS = [0.85, 1.0, 1.25] as const;

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  booksCount,
  isProUser,
  onNavigateTab,
  onTriggerUpload,
  onOpenProModal,
  onNotify,
}) => {
  const {
    user,
    authReady,
    isAuthenticated,
    openAuthModal,
    signInWithGooglePopup,
    logoutUser,
  } = useAuth();

  const [readerMode, setReaderMode] = useState<ReaderPreviewMode>('dual');
  const [selectedSpeed, setSelectedSpeed] = useState<number>(1.0);
  const [selectedNarrator, setSelectedNarrator] = useState<'meera' | 'kabir'>('meera');
  const [isDemoPlaying, setIsDemoPlaying] = useState<boolean>(false);
  const [activeDemoSentence, setActiveDemoSentence] = useState<number>(0);

  const [heroImgError, setHeroImgError] = useState<boolean>(false);
  const [audioImgError, setAudioImgError] = useState<boolean>(false);

  const [googleBusy, setGoogleBusy] = useState<boolean>(false);
  const [logoutBusy, setLogoutBusy] = useState<boolean>(false);
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);

  const demoTimerRef = useRef<number | null>(null);

  const stopDemoAudio = () => {
    if (demoTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore speech synthesis cancellation errors in restricted browsers
      }
    }
    setIsDemoPlaying(false);
  };

  useEffect(() => {
    return () => {
      stopDemoAudio();
    };
  }, []);

  const handleToggleDemoAudio = () => {
    if (isDemoPlaying) {
      stopDemoAudio();
      return;
    }

    setIsDemoPlaying(true);
    const speakStep = (idx: number) => {
      if (idx >= SAMPLE_PASSAGE.length) {
        setActiveDemoSentence(0);
        setIsDemoPlaying(false);
        return;
      }
      setActiveDemoSentence(idx);
      const useHindi = readerMode === 'hindi';
      const useUrdu = readerMode === 'urdu';
      const phrase = useHindi
        ? SAMPLE_PASSAGE[idx].hindi
        : useUrdu
        ? SAMPLE_PASSAGE[idx].urdu
        : SAMPLE_PASSAGE[idx].original;

      let scheduledFallback = false;
      const advanceNext = () => {
        if (demoTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(demoTimerRef.current);
          demoTimerRef.current = null;
        }
        speakStep(idx + 1);
      };

      if (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof SpeechSynthesisUtterance !== 'undefined'
      ) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(phrase);
          utter.lang = useHindi ? 'hi-IN' : useUrdu ? 'ur-PK' : 'en-US';
          utter.rate = selectedSpeed;
          utter.pitch = selectedNarrator === 'kabir' ? 0.92 : 1.04;
          utter.onend = () => {
            advanceNext();
          };
          utter.onerror = () => {
            if (!scheduledFallback) {
              scheduledFallback = true;
              demoTimerRef.current = window.setTimeout(
                advanceNext,
                Math.round(2400 / selectedSpeed)
              );
            }
          };
          window.speechSynthesis.speak(utter);
          // Safety fallback in case embedded iframe suppresses onend
          scheduledFallback = true;
          demoTimerRef.current = window.setTimeout(
            advanceNext,
            Math.round(4800 / selectedSpeed)
          );
          return;
        } catch {
          // fall back cleanly to visual sentence cadence
        }
      }

      if (typeof window !== 'undefined') {
        demoTimerRef.current = window.setTimeout(
          advanceNext,
          Math.round(2400 / selectedSpeed)
        );
      }
    };

    speakStep(0);
  };

  const handleGoogleAuth = async () => {
    if (googleBusy) return;
    setGoogleBusy(true);
    setAuthFeedback(null);
    try {
      const signedIn = await signInWithGooglePopup();
      onNotify?.(
        `Signed in as ${signedIn.displayName || signedIn.email || 'Reader'}. Cloud Sync ready.`,
        'success'
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Google sign-in could not complete.';
      setAuthFeedback(message);
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (logoutBusy) return;
    setLogoutBusy(true);
    setAuthFeedback(null);
    try {
      await logoutUser();
      onNotify?.('Signed out cleanly. Switched to Guest mode.', 'info');
    } finally {
      setLogoutBusy(false);
    }
  };

  const firstName =
    user?.displayName?.split(' ')[0] ||
    user?.email?.split('@')[0] ||
    'Reader';

  return (
    <div
      data-testid="welcome-page"
      className="w-full px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10 pb-12 space-y-12 sm:space-y-16 text-[#1C1917] dark:text-[#F5F2EB]"
    >
      {/* 1. Hero Section: Clear App Purpose + Primary Actions + 16:9 Editorial Photograph */}
      <section
        aria-labelledby="welcome-hero-heading"
        className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch"
      >
        <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <span className="font-medium text-[#9A3412] dark:text-[#EA580C]">
                Bhasha Library
              </span>
              <span aria-hidden="true">·</span>
              <span>Multilingual Book Reader</span>
              <span aria-hidden="true">·</span>
              <span>Natural-Voice Audiobooks</span>
              <span aria-hidden="true">·</span>
              <span>Offline PWA</span>
            </div>

            <h1
              id="welcome-hero-heading"
              className="font-serif font-semibold tracking-tight text-[#1C1917] dark:text-[#F5F2EB] leading-[1.1] max-w-2xl"
              style={{
                fontSize: 'clamp(2.25rem, 4vw, 3.5rem)',
                textWrap: 'balance',
              }}
            >
              Read any book. Understand every language. Listen anywhere.
            </h1>

            <p className="text-[15px] sm:text-base text-[#57534E] dark:text-[#B8B0A4] leading-[1.65] max-w-[62ch]">
              Bhasha Library is a dedicated multilingual reading and listening studio. Upload your
              own PDFs and EPUBs or discover open global archives, read side-by-side with instant
              translations in Hindi, Urdu, Arabic, and 25+ languages, and listen to every chapter
              as a continuous natural-voice audiobook.
            </p>
          </div>

          {/* Account & Entry CTA Block */}
          <div className="space-y-3">
            {authReady && isAuthenticated ? (
              <div className="p-4 sm:p-5 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-serif text-base font-semibold truncate">
                      Welcome back, {firstName}
                    </p>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] flex items-center gap-1.5 mt-0.5">
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-[#15803D] dark:text-[#86EFAC] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">
                        {user?.emailVerified
                          ? 'Cloud Sync active across your devices'
                          : 'Signed in · Verify email to enable cloud sync'}
                      </span>
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#9A3412] dark:text-[#EA580C] whitespace-nowrap">
                    {isProUser ? 'PRO ACCOUNT' : 'FREE ACCOUNT'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('reader')}
                    className="min-h-[42px] px-5 py-2.5 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A3412]"
                  >
                    <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Open Book Reader</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('library')}
                    className="min-h-[42px] px-4 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150"
                  >
                    <span>My Library ({booksCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAuthModal('signin')}
                    className="min-h-[42px] px-4 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-transparent hover:bg-[#EBE6DF]/60 dark:hover:bg-[#2A2622] text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150"
                  >
                    <Cloud className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
                    <span>Account</span>
                  </button>
                  <button
                    type="button"
                    disabled={logoutBusy}
                    onClick={() => void handleSignOut()}
                    className="min-h-[42px] px-4 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] text-sm font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {logoutBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    data-testid="welcome-signup-btn"
                    onClick={() => openAuthModal('signup')}
                    className="min-h-[44px] px-5 py-2.5 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A3412]"
                  >
                    <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Sign Up Free</span>
                  </button>

                  <button
                    type="button"
                    data-testid="welcome-login-btn"
                    onClick={() => openAuthModal('signin')}
                    className="min-h-[44px] px-5 py-2.5 rounded-lg border border-[#1C1917] dark:border-[#F5F2EB] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A3412]"
                  >
                    <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Login</span>
                  </button>

                  <button
                    type="button"
                    data-testid="welcome-google-btn"
                    disabled={googleBusy}
                    onClick={() => void handleGoogleAuth()}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors duration-150"
                  >
                    {googleBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck
                        className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]"
                        aria-hidden="true"
                      />
                    )}
                    <span>{googleBusy ? 'Connecting…' : 'Continue with Google'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateTab('reader')}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-lg text-sm font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150"
                  >
                    <span>Explore as Guest</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                {authFeedback && (
                  <p
                    role="alert"
                    className="text-xs text-[#B91C1C] dark:text-[#FCA5A5] font-medium"
                  >
                    {authFeedback}
                  </p>
                )}

                <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  Free account syncs bookmarks, reading pages, voice profiles, and offline study
                  libraries across web and mobile.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Hero 16:9 Editorial Photograph with Safe Fallback */}
        <div className="lg:col-span-5 flex">
          <div className="relative w-full rounded-xl overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] aspect-[16/10] lg:aspect-auto lg:h-full min-h-[240px]">
            {!heroImgError ? (
              <img
                src={welcomeHeroImg}
                alt="Open hardcover book beside bronze studio headphones on a sunlit archival reading desk"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#F3EFE6] to-[#E5DEC9] dark:from-[#201D1A] dark:to-[#161412]">
                <BhashaLibraryMark className="w-12 h-12 mb-3" />
                <p className="font-serif text-lg font-semibold">Bhasha Library Reading Room</p>
                <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1">
                  Multilingual Books · PDFs · Natural Audiobooks
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/80 via-black/45 to-transparent text-[#FBF9F5]">
              <p className="text-xs font-medium tracking-wide text-[#FDE68A]">
                Warm Paper · Zero Distractions
              </p>
              <p className="text-xs text-[#F5F2EB]/90 mt-0.5">
                Designed for deep bilingual study, OCR scanned books, and long listening sessions.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Subtle Full-Width Proof & Scope Strip */}
      <section
        aria-label="Platform capabilities summary"
        className="grid grid-cols-2 md:grid-cols-4 gap-4 py-5 border-y border-[#D6CEBE] dark:border-[#3A342E]"
      >
        <div>
          <p className="font-mono tabular-nums text-xl sm:text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            25+ Languages
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
            Hindi, Urdu, Arabic, English &amp; global scripts
          </p>
        </div>
        <div>
          <p className="font-mono tabular-nums text-xl sm:text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            PDF · EPUB · OCR
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
            Scanned &amp; searchable books supported offline
          </p>
        </div>
        <div>
          <p className="font-mono tabular-nums text-xl sm:text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            18+ Voices
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
            Natural reader personas with speed &amp; sleep timer
          </p>
        </div>
        <div>
          <p className="font-mono tabular-nums text-xl sm:text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            30 Paras · 114 Surahs
          </p>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
            Complete Mushaf reader, Qari recitation &amp; Hadith
          </p>
        </div>
      </section>

      {/* 2. Core Features Showcase (Asymmetric Bento Architecture) */}
      <section aria-labelledby="welcome-features-heading" className="space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h2
              id="welcome-features-heading"
              className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1917] dark:text-[#F5F2EB]"
              style={{ textWrap: 'balance' }}
            >
              Built around how serious readers actually read and listen
            </h2>
            <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] max-w-2xl">
              Switch between live reading views, preview spoken narration, or jump straight into any
              workspace below.
            </p>
          </div>
          <button
            type="button"
            onClick={onTriggerUpload}
            className="min-h-[40px] px-4 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
          >
            <Upload className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
            <span>Upload Your PDF or EPUB</span>
          </button>
        </div>

        {/* Row 1: 2-Column Asymmetric Bento (Reader Showcase [col-span-7] + Audiobook Showcase [col-span-5]) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Feature 01: Interactive Book Reader & Bilingual Translation Showcase */}
          <article className="lg:col-span-7 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif text-xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                  01. Multilingual Book &amp; PDF Reader
                </h3>
                <span className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  Sentence-Aligned · OCR Ready
                </span>
              </div>

              <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                Open scanned PDFs, EPUBs, or web books with crisp warm typography. Toggle Dual-Pane
                to inspect the original sentence beside Hindi, Urdu, or another script, and tap any
                unfamiliar word for an instant dictionary lookup.
              </p>

              {/* Interactive Reader Mode Switcher */}
              <div
                role="tablist"
                aria-label="Preview reader display mode"
                className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F3EFE6] dark:bg-[#201D1A] border border-[#D6CEBE]/70 dark:border-[#3A342E]"
              >
                {READER_MODES.map((m) => {
                  const active = readerMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setReaderMode(m.id)}
                      className={`min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 ${
                        active
                          ? 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                          : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              {/* Interactive Sample Passage Stage */}
              <div
                data-testid="welcome-reader-preview"
                className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/55 dark:bg-[#161412] p-4 space-y-3"
              >
                <div className="flex items-center justify-between text-[11.5px] text-[#57534E] dark:text-[#B8B0A4]">
                  <span>Sample Passage · Gitanjali Study Edition</span>
                  <span className="font-mono tabular-nums">
                    {readerMode === 'dual' ? 'English + Hindi' : READER_MODES.find((m) => m.id === readerMode)?.label}
                  </span>
                </div>

                <div
                  className={
                    readerMode === 'dual'
                      ? 'grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1'
                      : 'space-y-2 pt-1'
                  }
                >
                  {(readerMode === 'original' || readerMode === 'dual') && (
                    <div className="space-y-1.5 font-serif text-[14.5px] leading-relaxed">
                      {SAMPLE_PASSAGE.map((s, i) => (
                        <p
                          key={`orig-${i}`}
                          className={`px-1.5 py-0.5 rounded transition-colors ${
                            isDemoPlaying && activeDemoSentence === i
                              ? 'bg-[#EBE2CE] dark:bg-[#9A3412]/30 text-[#1C1917] dark:text-[#F5F2EB]'
                              : ''
                          }`}
                        >
                          {s.original}
                        </p>
                      ))}
                    </div>
                  )}

                  {(readerMode === 'hindi' || readerMode === 'dual') && (
                    <div className="space-y-1.5 font-serif text-[14.5px] leading-relaxed text-[#1C1917] dark:text-[#F5F2EB]">
                      {SAMPLE_PASSAGE.map((s, i) => (
                        <p
                          key={`hi-${i}`}
                          className={`px-1.5 py-0.5 rounded transition-colors ${
                            isDemoPlaying && activeDemoSentence === i
                              ? 'bg-[#EBE2CE] dark:bg-[#9A3412]/30'
                              : ''
                          }`}
                        >
                          {s.hindi}
                        </p>
                      ))}
                    </div>
                  )}

                  {readerMode === 'urdu' && (
                    <div
                      dir="rtl"
                      className="space-y-2 font-serif text-[16px] leading-[1.85] text-[#1C1917] dark:text-[#F5F2EB]"
                    >
                      {SAMPLE_PASSAGE.map((s, i) => (
                        <p
                          key={`ur-${i}`}
                          className={`px-1.5 py-0.5 rounded transition-colors ${
                            isDemoPlaying && activeDemoSentence === i
                              ? 'bg-[#EBE2CE] dark:bg-[#9A3412]/30'
                              : ''
                          }`}
                        >
                          {s.urdu}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#57534E] dark:text-[#B8B0A4] flex items-center gap-2">
                <Languages className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
                <span>Original · Translated · Dual-Pane · Export PDF</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('reader')}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E5DEC9] text-[#FBF9F5] dark:text-[#161412] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors duration-150"
              >
                <span>Open Book Reader</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>

          {/* Feature 02: Interactive Audiobook & Natural Voice Studio Showcase */}
          <article className="lg:col-span-5 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/65 dark:bg-[#201D1A] p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="rounded-lg overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] aspect-[4/3] bg-[#EBE6DF] dark:bg-[#161412]">
                {!audioImgError ? (
                  <img
                    src={welcomeAudiobookImg}
                    alt="Printed manuscript, e-reader tablet, and studio headphones for audiobook playback"
                    referrerPolicy="no-referrer"
                    onError={() => setAudioImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                    <Headphones className="w-10 h-10 text-[#9A3412] dark:text-[#EA580C] mb-2" />
                    <p className="font-serif text-base font-semibold">Natural Voice Audiobook</p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h3 className="font-serif text-xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                  02. Synchronized Audiobooks
                </h3>
                <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                  Turn any uploaded book or translation into a live spoken audiobook with word-level
                  highlighting, speed tuning, sleep timers, ambient rain/library soundscapes, and
                  offline audio caching.
                </p>
              </div>

              {/* Interactive Audiobook Demo Bar */}
              <div
                data-testid="welcome-audiobook-demo"
                className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <Volume2 className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
                    <span>Voice Sample Preview</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {(['meera', 'kabir'] as const).map((persona) => (
                      <button
                        key={persona}
                        type="button"
                        onClick={() => setSelectedNarrator(persona)}
                        className={`min-h-[28px] px-2.5 rounded text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          selectedNarrator === persona
                            ? 'bg-[#9A3412] text-[#FBF9F5]'
                            : 'bg-[#F3EFE6] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                        }`}
                      >
                        {persona === 'meera' ? 'Meera' : 'Kabir'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleToggleDemoAudio}
                    aria-label={isDemoPlaying ? 'Pause audiobook preview' : 'Play audiobook preview'}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    {isDemoPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Pause Sample</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Listen to Sample</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1" aria-label="Playback speed preview">
                    {AUDIO_SPEEDS.map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setSelectedSpeed(spd)}
                        className={`min-h-[32px] px-2 rounded font-mono tabular-nums text-[11.5px] cursor-pointer transition-colors ${
                          selectedSpeed === spd
                            ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-semibold'
                            : 'text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A]'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                Works online &amp; cached offline
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('reader')}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Open Audiobook Studio</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>
        </div>

        {/* Row 2: Global Book Discovery [col-span-5] + 30-Para Quran & Offline Shelf [col-span-7] */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <article className="lg:col-span-5 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-[#9A3412] dark:text-[#EA580C] font-medium">
                <Globe2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Worldwide Catalogs · Typo-Tolerant Search</span>
              </div>
              <h3 className="font-serif text-xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                03. Global Books Discovery
              </h3>
              <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                Search legally accessible libraries across Open Library, Internet Archive,
                Gutendex, NCERT textbooks, and academic repositories with multi-volume detection and
                instant PDF/EPUB import.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigateTab('world')}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Search World Books</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('store')}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
              >
                Browse Print Store
              </button>
            </div>
          </article>

          <article className="lg:col-span-7 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif text-xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                  04. 30-Para Quran Mushaf &amp; Offline Personal Library
                </h3>
                <span className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                  Step-by-Step Paras · Authentic Audio
                </span>
              </div>
              <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                Read the complete 30-Para Quran in book format with authentic Qari recitation kept
                distinct from translation voices, Hadith collections, and instant translation
                toggles. Save any book locally in IndexedDB for flight-ready offline study.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigateTab('quran')}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E5DEC9] text-[#FBF9F5] dark:text-[#161412] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Open 30-Para Quran</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('library')}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
              >
                Open Personal Library
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('export')}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
              >
                Export Bilingual PDF
              </button>
            </div>
          </article>
        </div>
      </section>

      {/* 3. Conversion / Account Section */}
      <section
        aria-labelledby="welcome-account-heading"
        className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/80 dark:bg-[#201D1A] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6"
      >
        <div className="space-y-2 max-w-2xl">
          <h2
            id="welcome-account-heading"
            className="font-serif text-xl sm:text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB]"
          >
            {isAuthenticated
              ? 'Your reading progress and voice preferences are ready'
              : 'Create a free account to sync books across every device'}
          </h2>
          <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
            {isAuthenticated
              ? `Signed in as ${user?.email || firstName}. Jump straight back into your library, resume your last audiobook page, or manage cloud sync.`
              : 'Sign up in seconds with Email or Google to back up your bookmarks, saved translations, uploaded books, and Natural Voice preferences.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isAuthenticated ? (
            <>
              <button
                type="button"
                onClick={() => onNavigateTab('library')}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>Go to My Library</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="min-h-[44px] px-4 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-sm font-medium whitespace-nowrap cursor-pointer"
              >
                Manage Account
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="welcome-footer-signup-btn"
                onClick={() => openAuthModal('signup')}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>Sign Up Free</span>
              </button>
              <button
                type="button"
                data-testid="welcome-footer-login-btn"
                onClick={() => openAuthModal('signin')}
                className="min-h-[44px] px-5 py-2.5 rounded-lg border border-[#1C1917] dark:border-[#F5F2EB] bg-[#FBF9F5] dark:bg-[#161412] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Login</span>
              </button>
              {!isProUser && (
                <button
                  type="button"
                  onClick={onOpenProModal}
                  className="min-h-[44px] px-4 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] text-sm font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] whitespace-nowrap cursor-pointer"
                >
                  View Pro Plans
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {/* 4. Quiet Archival Footer */}
      <footer className="pt-6 border-t border-[#D6CEBE] dark:border-[#3A342E] flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[#57534E] dark:text-[#B8B0A4]">
        <div className="flex items-center gap-2.5">
          <BhashaLibraryMark className="w-5 h-5 shrink-0" />
          <span className="font-serif font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            Bhasha Library
          </span>
          <span aria-hidden="true">·</span>
          <span>Multilingual Reader &amp; Audiobook Studio</span>
        </div>

        <nav aria-label="Footer shortcuts" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <button
            type="button"
            onClick={() => onNavigateTab('world')}
            className="hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:underline cursor-pointer"
          >
            World Books
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('reader')}
            className="hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:underline cursor-pointer"
          >
            Reader
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('quran')}
            className="hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:underline cursor-pointer"
          >
            Quran
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('library')}
            className="hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:underline cursor-pointer"
          >
            Library
          </button>
          <button
            type="button"
            onClick={() => openAuthModal(isAuthenticated ? 'signin' : 'signup')}
            className="hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:underline cursor-pointer"
          >
            {isAuthenticated ? 'Account' : 'Sign Up'}
          </button>
        </nav>
      </footer>
    </div>
  );
};
