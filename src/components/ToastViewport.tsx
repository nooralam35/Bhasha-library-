import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastViewport: React.FC<ToastViewportProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      className="fixed bottom-[118px] sm:bottom-[94px] right-4 z-[60] w-[calc(100vw-2rem)] max-w-sm flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((toast) => {
        const toneBorder =
          toast.tone === 'success'
            ? 'border-[#15803D]/55 dark:border-[#15803D]/45'
            : toast.tone === 'error'
            ? 'border-[#DC2626]/55 dark:border-[#DC2626]/45'
            : 'border-[#3A342E] dark:border-[#D6CEBE]';

        return (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto rounded-xl overflow-hidden border ${toneBorder} bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] shadow-xl px-4 py-3 flex items-start gap-3`}
          >
            {toast.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#4ADE80] dark:text-[#15803D] shrink-0 mt-0.5" />
            ) : toast.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#FCA5A5] dark:text-[#DC2626] shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-[#FDBA74] dark:text-[#B45309] shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
              <p className="text-xs leading-relaxed min-w-0 break-words">{toast.message}</p>
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    const cb = toast.onAction;
                    onDismiss(toast.id);
                    cb?.();
                  }}
                  className="px-2 py-1 rounded border border-white/20 dark:border-black/15 text-[11px] font-semibold text-[#FDBA74] dark:text-[#9A3412] hover:bg-white/10 dark:hover:bg-black/5 shrink-0 cursor-pointer"
                >
                  {toast.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="-mr-1 -mt-0.5 p-1.5 rounded-md opacity-70 hover:opacity-100 hover:bg-white/10 dark:hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D97706] cursor-pointer shrink-0 transition-opacity"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
