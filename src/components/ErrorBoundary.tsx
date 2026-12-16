import React from 'react';
import { RotateCcw, RefreshCw, AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  compact?: boolean;
  resetKeys?: readonly unknown[];
  autoResetDelayMs?: number;
  maxAutoResets?: number;
  onReset?: () => void;
  onAutoRecover?: (error: unknown) => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  autoResetCount: number;
  isAutoRecovering: boolean;
}

export function haveResetKeysChanged(
  prevKeys?: readonly unknown[],
  nextKeys?: readonly unknown[]
): boolean {
  if (!prevKeys && !nextKeys) return false;
  if (!prevKeys || !nextKeys) return true;
  if (prevKeys.length !== nextKeys.length) return true;
  for (let i = 0; i < prevKeys.length; i++) {
    if (!Object.is(prevKeys[i], nextKeys[i])) return true;
  }
  return false;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    autoResetCount: 0,
    isAutoRecovering: false,
  };

  private autoResetTimer: number | null = null;

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'Unexpected rendering error';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  componentDidCatch(error: unknown) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error(`[BhashaLibrary:${this.props.scope || 'App'}]`, error);
    }
    this.props.onAutoRecover?.(error);

    const delayMs = this.props.autoResetDelayMs ?? 1200;
    const maxResets = this.props.maxAutoResets ?? 2;
    if (delayMs > 0 && this.state.autoResetCount < maxResets && typeof window !== 'undefined') {
      this.clearAutoResetTimer();
      this.setState({ isAutoRecovering: true });
      this.autoResetTimer = window.setTimeout(() => {
        this.autoResetTimer = null;
        this.setState((prev) => ({
          hasError: false,
          errorMessage: '',
          autoResetCount: prev.autoResetCount + 1,
          isAutoRecovering: false,
        }));
        this.props.onReset?.();
      }, delayMs);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (haveResetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.clearAutoResetTimer();
      if (this.state.hasError || this.state.autoResetCount > 0) {
        this.setState({
          hasError: false,
          errorMessage: '',
          autoResetCount: 0,
          isAutoRecovering: false,
        });
      }
    }
  }

  componentWillUnmount() {
    this.clearAutoResetTimer();
  }

  private clearAutoResetTimer() {
    if (this.autoResetTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.autoResetTimer);
      this.autoResetTimer = null;
    }
  }

  private handleRetry = () => {
    this.clearAutoResetTimer();
    this.setState({
      hasError: false,
      errorMessage: '',
      isAutoRecovering: false,
    });
    this.props.onReset?.();
  };

  private handleClearCacheAndReload = async () => {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((reg) => reg.unregister().catch(() => false)));
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {
      // ignore cleanup failures
    }
    try {
      window.location.reload();
    } catch {
      this.handleRetry();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="w-full rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF5EA] dark:bg-[#231F1B] p-4 text-[#1C1917] dark:text-[#F5F2EB] space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C] shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">
                {this.props.scope ? `${this.props.scope} recovered cleanly` : 'View recovered cleanly'}
              </p>
              {this.state.isAutoRecovering && (
                <p className="text-[11px] text-[#9A3412] dark:text-[#FDBA74] mt-0.5">
                  Auto-recovering module…
                </p>
              )}
              {this.state.errorMessage && (
                <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-medium bg-[#9A3412] dark:bg-[#EA580C] text-white hover:opacity-90 transition cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Retry View
            </button>
            {this.props.secondaryActionLabel && this.props.onSecondaryAction && (
              <button
                type="button"
                onClick={this.props.onSecondaryAction}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-medium border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] transition cursor-pointer whitespace-nowrap"
              >
                {this.props.secondaryActionLabel}
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-center justify-center min-h-[260px] w-full p-6 bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB]">
        <div className="max-w-md w-full rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-9 h-9 rounded-lg bg-[#9A3412]/10 dark:bg-[#EA580C]/15 text-[#9A3412] dark:text-[#EA580C] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight">
                {this.props.scope ? `${this.props.scope} paused` : 'View paused'}
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                {this.state.isAutoRecovering
                  ? 'Auto-resetting component cleanly without closing your library…'
                  : 'Something interrupted this view cleanly without losing your library.'}
              </p>
            </div>
          </div>

          {this.state.errorMessage && (
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] bg-[#FBF9F5] dark:bg-[#161412] border border-[#E5DEC9] dark:border-[#2E2924] rounded-lg px-3 py-2 mb-4 break-words">
              {this.state.errorMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#9A3412] dark:bg-[#EA580C] text-white hover:opacity-90 transition cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Try Again
            </button>
            {this.props.secondaryActionLabel && this.props.onSecondaryAction && (
              <button
                type="button"
                onClick={this.props.onSecondaryAction}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] transition cursor-pointer whitespace-nowrap"
              >
                {this.props.secondaryActionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => void this.handleClearCacheAndReload()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] transition cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reset Cache &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
