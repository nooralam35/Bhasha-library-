import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Synchronous keyed action lock that blocks rapid double-clicks (< 16ms)
 * even before React state updates trigger a re-render.
 */
export class KeyedActionLock {
  private readonly activeKeys = new Set<string>();
  private readonly cooldownUntil = new Map<string, number>();

  isLocked(key = 'default'): boolean {
    if (this.activeKeys.has(key)) return true;
    const until = this.cooldownUntil.get(key);
    if (until !== undefined) {
      if (Date.now() < until) return true;
      this.cooldownUntil.delete(key);
    }
    return false;
  }

  isAnyLocked(): boolean {
    if (this.activeKeys.size > 0) return true;
    const now = Date.now();
    for (const [key, until] of this.cooldownUntil.entries()) {
      if (now < until) return true;
      this.cooldownUntil.delete(key);
    }
    return false;
  }

  tryAcquire(key = 'default'): boolean {
    if (this.isLocked(key)) return false;
    this.activeKeys.add(key);
    return true;
  }

  release(key = 'default', cooldownMs = 0): void {
    this.activeKeys.delete(key);
    if (cooldownMs > 0) {
      this.cooldownUntil.set(key, Date.now() + cooldownMs);
    } else {
      this.cooldownUntil.delete(key);
    }
  }

  getActiveKeys(): string[] {
    return Array.from(this.activeKeys);
  }

  async runLocked<T>(
    key: string,
    fn: () => Promise<T> | T,
    options?: { cooldownMs?: number }
  ): Promise<{ executed: true; value: T } | { executed: false }> {
    if (!this.tryAcquire(key)) {
      return { executed: false };
    }
    try {
      const value = await fn();
      return { executed: true, value };
    } finally {
      this.release(key, options?.cooldownMs ?? 0);
    }
  }
}

export interface AsyncActionLockController {
  runLocked: <T>(
    key: string,
    fn: () => Promise<T> | T,
    options?: { cooldownMs?: number }
  ) => Promise<{ executed: true; value: T } | { executed: false }>;
  isPending: (key?: string) => boolean;
  isAnyPending: boolean;
  pendingKeys: ReadonlySet<string>;
}

/**
 * React hook wrapping KeyedActionLock so every async button gets:
 * 1) Strict synchronous double-click locking via ref, and
 * 2) Immediate reactive pending/disabled visual state.
 */
export function useAsyncActionLock(): AsyncActionLockController {
  const lockRef = useRef<KeyedActionLock | null>(null);
  if (!lockRef.current) {
    lockRef.current = new KeyedActionLock();
  }
  const mountedRef = useRef(true);
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncPendingSnapshot = useCallback(() => {
    if (!mountedRef.current || !lockRef.current) return;
    setPendingKeys(new Set(lockRef.current.getActiveKeys()));
  }, []);

  const runLocked = useCallback(
    async <T,>(
      key: string,
      fn: () => Promise<T> | T,
      options?: { cooldownMs?: number }
    ): Promise<{ executed: true; value: T } | { executed: false }> => {
      const lock = lockRef.current!;
      if (!lock.tryAcquire(key)) {
        return { executed: false };
      }
      syncPendingSnapshot();
      try {
        const value = await fn();
        return { executed: true, value };
      } finally {
        lock.release(key, options?.cooldownMs ?? 0);
        syncPendingSnapshot();
      }
    },
    [syncPendingSnapshot]
  );

  const isPending = useCallback(
    (key = 'default') => pendingKeys.has(key),
    [pendingKeys]
  );

  return {
    runLocked,
    isPending,
    isAnyPending: pendingKeys.size > 0,
    pendingKeys,
  };
}
