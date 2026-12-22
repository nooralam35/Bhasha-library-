import React, { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSPrompt, setShowIOSPrompt] = useState(false);
  const btnHeightClass = compact ? 'h-[28px] px-2.5 text-[11.5px]' : 'h-[36px] px-2.5 sm:px-3 text-xs';

  if (isInstalled) return null;

  if (canInstall) {
    return (
      <button
        type="button"
        onClick={() => {
          void promptInstall();
        }}
        title="Install Bhasha Library for offline access"
        className={`${btnHeightClass} rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors`}
      >
        <Download className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
        <span className="hidden md:inline">Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSPrompt(true)}
          title="Install Bhasha Library on iPhone or iPad"
          className={`${btnHeightClass} rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors`}
        >
          <Download className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" aria-hidden="true" />
          <span className="hidden md:inline">Install</span>
        </button>

        {showIOSPrompt && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install Bhasha Library on iOS"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1C1917]/50 p-4"
            onClick={() => setShowIOSPrompt(false)}
          >
            <div
              className="w-full max-w-sm rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] p-5 shadow-2xl space-y-3 text-xs text-[#1C1917] dark:text-[#F5F2EB]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-serif text-base font-semibold">Install Bhasha Library</h3>
                  <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
                    Add to your Home Screen for full offline reading and continuous audio.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close install instructions"
                  onClick={() => setShowIOSPrompt(false)}
                  className="p-1 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-1.5 text-xs text-[#44403C] dark:text-[#D6CEBE] list-decimal list-inside">
                <li>
                  Tap the Safari <Share className="w-3.5 h-3.5 inline mx-0.5 text-[#9A3412]" /> Share button.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong>Add</strong> to launch standalone offline.
                </li>
              </ol>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ cachedSegmentsCount?: number }> = ({
  cachedSegmentsCount,
}) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full shrink-0 bg-[#9A3412] text-[#FBF9F5] px-3 py-1.5 text-xs flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        Offline Mode · Saved books, translations, and local/cached voices remain active
        {typeof cachedSegmentsCount === 'number' && cachedSegmentsCount > 0
          ? ` (${cachedSegmentsCount} cached audio clips)`
          : ''}
        .
      </span>
    </div>
  );
};
