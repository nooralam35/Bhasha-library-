export interface StorageBackendLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear?: () => void;
  key?: (index: number) => string | null;
  readonly length?: number;
}

const EVICTABLE_CACHE_KEYS = [
  'bhashabook_trans_cache_v1',
  'bhashabook_book_viewer_states_v1',
];

function probeNativeStorage(kind: 'localStorage' | 'sessionStorage'): StorageBackendLike | null {
  try {
    const scope = typeof window !== 'undefined' ? window : globalThis;
    if (!scope || !(kind in scope)) return null;
    const candidate = (scope as unknown as Record<string, StorageBackendLike | undefined>)[kind];
    if (!candidate || typeof candidate.getItem !== 'function' || typeof candidate.setItem !== 'function') {
      return null;
    }
    const probeKey = `__bb_probe_${kind}__`;
    candidate.setItem(probeKey, '1');
    const readBack = candidate.getItem(probeKey);
    if (typeof candidate.removeItem === 'function') {
      candidate.removeItem(probeKey);
    }
    return readBack === '1' ? candidate : null;
  } catch {
    return null;
  }
}

export class SafeStorage implements StorageBackendLike {
  private readonly memoryMap = new Map<string, string>();
  private readonly kind: 'localStorage' | 'sessionStorage' | 'custom';
  private explicitBackend: StorageBackendLike | null | undefined;
  private nativeRestricted = false;

  constructor(
    kind: 'localStorage' | 'sessionStorage' | 'custom' = 'localStorage',
    explicitBackend?: StorageBackendLike | null
  ) {
    this.kind = kind;
    this.explicitBackend = explicitBackend;
  }

  private resolveBackend(): StorageBackendLike | null {
    if (this.explicitBackend !== undefined) {
      return this.nativeRestricted ? null : this.explicitBackend;
    }
    if (this.nativeRestricted || this.kind === 'custom') return null;
    const nativeStore = probeNativeStorage(this.kind);
    if (!nativeStore) {
      this.nativeRestricted = true;
      return null;
    }
    return nativeStore;
  }

  isUsingFallback(): boolean {
    if (this.explicitBackend !== undefined) {
      return this.nativeRestricted || this.explicitBackend === null;
    }
    return this.resolveBackend() === null;
  }

  getItem(key: string): string | null {
    const backend = this.resolveBackend();
    if (backend) {
      try {
        const val = backend.getItem(key);
        if (val !== null) {
          this.memoryMap.set(key, val);
          return val;
        }
        // Only treat memoryMap as authoritative if backend write failed earlier
        return this.memoryMap.has(key) ? (this.memoryMap.get(key) ?? null) : null;
      } catch {
        this.nativeRestricted = true;
      }
    }
    return this.memoryMap.has(key) ? (this.memoryMap.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    const normalized = String(value);
    this.memoryMap.set(key, normalized);

    const backend = this.resolveBackend();
    if (!backend) return;

    try {
      backend.setItem(key, normalized);
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (/QuotaExceeded/i.test(errName)) {
        // Evict expendable cache keys cleanly and retry once before staying in-memory
        for (const evictKey of EVICTABLE_CACHE_KEYS) {
          if (evictKey === key) continue;
          try {
            backend.removeItem(evictKey);
          } catch {
            // ignore
          }
        }
        try {
          backend.setItem(key, normalized);
          return;
        } catch {
          // Keep value safely in memoryMap even if disk quota stays full
          return;
        }
      }
      this.nativeRestricted = true;
    }
  }

  removeItem(key: string): void {
    this.memoryMap.delete(key);
    const backend = this.resolveBackend();
    if (!backend) return;
    try {
      backend.removeItem(key);
    } catch {
      this.nativeRestricted = true;
    }
  }

  clear(): void {
    this.memoryMap.clear();
    const backend = this.resolveBackend();
    if (!backend) return;
    try {
      if (typeof backend.clear === 'function') {
        backend.clear();
      }
    } catch {
      this.nativeRestricted = true;
    }
  }

  key(index: number): string | null {
    const backend = this.resolveBackend();
    if (backend && typeof backend.key === 'function') {
      try {
        return backend.key(index);
      } catch {
        this.nativeRestricted = true;
      }
    }
    const keys = Array.from(this.memoryMap.keys());
    return index >= 0 && index < keys.length ? keys[index] : null;
  }

  get length(): number {
    const backend = this.resolveBackend();
    if (backend && typeof backend.length === 'number') {
      try {
        return backend.length;
      } catch {
        this.nativeRestricted = true;
      }
    }
    return this.memoryMap.size;
  }

  getJson<T>(key: string, fallback: T): T {
    const raw = this.getItem(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  setJson(key: string, value: unknown): void {
    try {
      this.setItem(key, JSON.stringify(value));
    } catch {
      // ignore unserializable payloads
    }
  }
}

export const safeStorage = new SafeStorage('localStorage');
export const safeSessionStorage = new SafeStorage('sessionStorage');

export function getSafeLocalStorage(
  customStorage?: StorageBackendLike | null
): StorageBackendLike {
  if (customStorage) return new SafeStorage('custom', customStorage);
  return safeStorage;
}
