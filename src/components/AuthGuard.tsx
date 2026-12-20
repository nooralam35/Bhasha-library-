import React from 'react';
import { Cloud, Lock, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface AuthGuardProps {
  children: React.ReactNode;
  mode?: 'guest-allowed' | 'require-auth';
  showGuestBanner?: boolean;
  guestMessage?: string;
  onContinueAsGuest?: () => void;
}

/**
 * AuthGuard protects cloud-only routes when `mode="require-auth"`,
 * and provides non-blocking Guest-friendly access with a dismissible
 * Cloud Sync prompt when `mode="guest-allowed"`.
 */
export const AuthGuard: React.FC<AuthGuardProps> = ({
  children,
  mode = 'guest-allowed',
  showGuestBanner = false,
  guestMessage = 'Browsing as Guest — search, read, and listen freely, or sign in to save reading progress across devices.',
  onContinueAsGuest,
}) => {
  const {
    authReady,
    isAuthenticated,
    guestPromptDismissed,
    dismissGuestPrompt,
    openAuthModal,
  } = useAuth();

  if (mode === 'require-auth' && authReady && !isAuthenticated) {
    return (
      <section
        aria-label="Sign in required"
        className="max-w-lg mx-auto my-8 p-6 rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <Lock className="w-5 h-5 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
          <h2 className="font-serif text-lg font-bold">Sign In to Access Cloud Sync</h2>
        </div>
        <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
          Sign in with Google or Email to sync your saved books, reading position, bookmarks, and
          Neural Voice Studio pitch across devices.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openAuthModal('signin')}
            className="h-[38px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            Sign In / Create Account
          </button>
          {onContinueAsGuest && (
            <button
              type="button"
              onClick={onContinueAsGuest}
              className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium whitespace-nowrap cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A]"
            >
              Continue as Guest
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <>
      {authReady && !isAuthenticated && showGuestBanner && !guestPromptDismissed && (
        <div
          role="region"
          aria-label="Guest mode sync notice"
          className="mx-3 sm:mx-5 mt-2.5 mb-1 px-3.5 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/85 dark:bg-[#201D1A] flex items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Cloud className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C] shrink-0" aria-hidden="true" />
            <p className="text-[#57534E] dark:text-[#B8B0A4] truncate sm:whitespace-normal">
              {guestMessage}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="h-[28px] px-2.5 rounded border border-[#9A3412]/40 bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-[11.5px] font-medium whitespace-nowrap cursor-pointer"
            >
              Sign In to Sync
            </button>
            <button
              type="button"
              onClick={dismissGuestPrompt}
              aria-label="Dismiss guest sync prompt"
              className="w-7 h-7 rounded flex items-center justify-center text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {children}
    </>
  );
};
