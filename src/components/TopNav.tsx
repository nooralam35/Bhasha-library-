import React, { useRef } from 'react';
import type { User } from 'firebase/auth';
import { Cloud, Crown, Loader2, Upload } from 'lucide-react';
import type { AppTab } from '../types';
import { useAsyncActionLock } from '../utils/actionLock';
import { PWAInstallButton } from './PWAInstallButton';

interface TopNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onImportFiles: (files: FileList) => void;
  isImporting: boolean;
  isProUser?: boolean;
  onOpenProModal?: () => void;
  authUser?: User | null;
  profileRevision?: number;
  onOpenAuthModal?: () => void;
  canResume?: boolean;
  resumeTitle?: string;
  resumeLangLabel?: string;
  isResumeTranslating?: boolean;
  onResume?: () => void;
}

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'welcome', label: 'Home' },
  { id: 'world', label: 'World Books' },
  { id: 'reader', label: 'Reader' },
  { id: 'library', label: 'Library' },
  { id: 'store', label: 'Buy Books' },
  { id: 'export', label: 'Export PDF' },
  { id: 'quran', label: 'Quran' },
];

export const BhashaLibraryMark: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    {/* Outer archival folio frame */}
    <rect
      x="1.5"
      y="1.5"
      width="29"
      height="29"
      rx="7"
      className="fill-[#F3EFE6] dark:fill-[#201D1A] stroke-[#D6CEBE] dark:stroke-[#3A342E]"
      strokeWidth="1.25"
    />
    {/* Open book dual-page silhouette */}
    <path
      d="M7.5 10.2C7.5 9.37 8.17 8.7 9 8.7H14.2C15.19 8.7 16 9.51 16 10.5V22.4C15.1 21.55 13.95 21.1 12.7 21.1H9C8.17 21.1 7.5 20.43 7.5 19.6V10.2Z"
      className="stroke-[#1C1917] dark:stroke-[#F5F2EB]"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path
      d="M24.5 10.2C24.5 9.37 23.83 8.7 23 8.7H17.8C16.81 8.7 16 9.51 16 10.5V22.4C16.9 21.55 18.05 21.1 19.3 21.1H23C23.83 21.1 24.5 20.43 24.5 19.6V10.2Z"
      className="stroke-[#1C1917] dark:stroke-[#F5F2EB]"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    {/* Cross-script translation bridge arc & terracotta Shirorekha bar */}
    <path
      d="M10.2 13.4H13.4M10.2 16.4H13.4"
      className="stroke-[#57534E] dark:stroke-[#B8B0A4]"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
    <path
      d="M18.6 13.4H21.8"
      className="stroke-[#9A3412] dark:stroke-[#EA580C]"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
    <path
      d="M18.6 16.4C19.6 15.6 20.8 15.6 21.8 16.4"
      className="stroke-[#9A3412] dark:stroke-[#EA580C]"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    {/* Central binding & upward script ribbon */}
    <path
      d="M16 7V24.2"
      className="stroke-[#9A3412] dark:stroke-[#EA580C]"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
  </svg>
);

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  onImportFiles,
  isImporting,
  isProUser = false,
  onOpenProModal,
  authUser = null,
  profileRevision: _profileRevision = 0,
  onOpenAuthModal,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { runLocked, isPending } = useAsyncActionLock();
  const busy = isImporting || isPending('upload-files');

  return (
    <header className="flex flex-col shrink-0 w-full bg-[#FBF9F5] dark:bg-[#161412] border-b border-[#D6CEBE] dark:border-[#3A342E] z-30">
      {/* Tier 1: Primary Brand Row — Brand Logo, Sign In, and Go Pro */}
      <div
        data-testid="topnav-primary-row"
        className="h-[44px] w-full px-3 sm:px-5 flex items-center justify-between gap-3"
      >
        <button
          type="button"
          onClick={() => onSelectTab('welcome')}
          aria-label="Bhasha Library home"
          className="flex items-center gap-2 shrink-0 cursor-pointer text-left rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A3412] dark:focus-visible:outline-[#EA580C]"
        >
          <BhashaLibraryMark className="w-6 h-6 shrink-0" />
          <span className="font-serif text-[15px] sm:text-[16px] font-semibold tracking-tight text-[#1C1917] dark:text-[#F5F2EB] whitespace-nowrap shrink-0">
            Bhasha Library
          </span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {onOpenAuthModal && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              aria-label={authUser ? 'Manage cloud account' : 'Sign in to sync across devices'}
              className={`h-[30px] px-2.5 rounded-md border text-[11.5px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                authUser
                  ? 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              <Cloud className="w-3 h-3 text-[#9A3412] dark:text-[#EA580C] shrink-0" aria-hidden="true" />
              <span className="max-w-[110px] truncate">
                {authUser
                  ? authUser.displayName?.split(' ')[0] || authUser.email?.split('@')[0] || 'Synced'
                  : 'Sign In'}
              </span>
            </button>
          )}
          {onOpenProModal && (
            <button
              type="button"
              onClick={onOpenProModal}
              aria-label={isProUser ? 'Manage Bhasha Pro subscription' : 'Upgrade to Bhasha Pro'}
              className={`h-[30px] px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                isProUser
                  ? 'border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                  : 'bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5]'
              }`}
            >
              <Crown className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{isProUser ? 'Pro Active' : 'Go Pro'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Tier 2: Centered Inline Secondary Navigation Row */}
      <div
        data-testid="topnav-secondary-row"
        className="min-h-[40px] w-full px-3 sm:px-5 py-1.5 border-t border-[#D6CEBE]/75 dark:border-[#3A342E]/80 bg-[#F3EFE6]/45 dark:bg-[#1B1815] flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 sm:gap-x-5"
      >
        <nav
          aria-label="Primary navigation"
          className="contents"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`h-[30px] px-1.5 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 cursor-pointer inline-flex items-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9A3412] dark:focus-visible:outline-[#EA580C] ${
                  isActive
                    ? 'border-[#9A3412] dark:border-[#EA580C] text-[#1C1917] dark:text-[#F5F2EB]'
                    : 'border-transparent text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <PWAInstallButton compact />

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.epub,.txt,application/pdf,application/epub+zip,text/plain"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) {
              void runLocked(
                'upload-files',
                () => onImportFiles(files),
                { cooldownMs: 350 }
              );
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => fileInputRef.current?.click()}
          className="h-[28px] px-2.5 sm:px-3 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E5DEC9] dark:text-[#161412] disabled:opacity-50 text-[#FBF9F5] text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A3412] dark:focus-visible:outline-[#EA580C]"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{busy ? 'Uploading…' : 'Upload PDF'}</span>
        </button>
      </div>
    </header>
  );
};
