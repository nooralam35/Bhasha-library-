/**
 * Idempotent cross-browser ES2025/2026 polyfills required by modern dependencies
 * (such as pdfjs-dist v6+) when rendered inside older WebViews, Safari, Firefox,
 * or restricted preview iframes.
 */
(() => {
  const mapProto = Map.prototype as Map<unknown, unknown> & {
    getOrInsert?: <K, V>(this: Map<K, V>, key: K, defaultValue: V) => V;
    getOrInsertComputed?: <K, V>(this: Map<K, V>, key: K, callbackfn: (key: K) => V) => V;
  };

  if (typeof mapProto.getOrInsert !== 'function') {
    Object.defineProperty(Map.prototype, 'getOrInsert', {
      configurable: true,
      writable: true,
      value: function <K, V>(this: Map<K, V>, key: K, defaultValue: V): V {
        if (this.has(key)) {
          return this.get(key) as V;
        }
        this.set(key, defaultValue);
        return defaultValue;
      },
    });
  }

  if (typeof mapProto.getOrInsertComputed !== 'function') {
    Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
      configurable: true,
      writable: true,
      value: function <K, V>(this: Map<K, V>, key: K, callbackfn: (key: K) => V): V {
        if (this.has(key)) {
          return this.get(key) as V;
        }
        const computed = callbackfn(key);
        this.set(key, computed);
        return computed;
      },
    });
  }

  const weakMapProto = WeakMap.prototype as WeakMap<object, unknown> & {
    getOrInsert?: <K extends object, V>(this: WeakMap<K, V>, key: K, defaultValue: V) => V;
    getOrInsertComputed?: <K extends object, V>(
      this: WeakMap<K, V>,
      key: K,
      callbackfn: (key: K) => V
    ) => V;
  };

  if (typeof weakMapProto.getOrInsert !== 'function') {
    Object.defineProperty(WeakMap.prototype, 'getOrInsert', {
      configurable: true,
      writable: true,
      value: function <K extends object, V>(this: WeakMap<K, V>, key: K, defaultValue: V): V {
        if (this.has(key)) {
          return this.get(key) as V;
        }
        this.set(key, defaultValue);
        return defaultValue;
      },
    });
  }

  if (typeof weakMapProto.getOrInsertComputed !== 'function') {
    Object.defineProperty(WeakMap.prototype, 'getOrInsertComputed', {
      configurable: true,
      writable: true,
      value: function <K extends object, V>(
        this: WeakMap<K, V>,
        key: K,
        callbackfn: (key: K) => V
      ): V {
        if (this.has(key)) {
          return this.get(key) as V;
        }
        const computed = callbackfn(key);
        this.set(key, computed);
        return computed;
      },
    });
  }

  const PromiseCtor = Promise as PromiseConstructor & {
    withResolvers?: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
  };

  if (typeof PromiseCtor.withResolvers !== 'function') {
    Object.defineProperty(Promise, 'withResolvers', {
      configurable: true,
      writable: true,
      value: function <T>() {
        let resolve!: (value: T | PromiseLike<T>) => void;
        let reject!: (reason?: unknown) => void;
        const promise = new Promise<T>((res, rej) => {
          resolve = res;
          reject = rej;
        });
        return { promise, resolve, reject };
      },
    });
  }

  const PromiseWithTry = Promise as PromiseConstructor & {
    try?: <T, Args extends unknown[]>(fn: (...args: Args) => T | PromiseLike<T>, ...args: Args) => Promise<T>;
  };

  if (typeof PromiseWithTry.try !== 'function') {
    Object.defineProperty(Promise, 'try', {
      configurable: true,
      writable: true,
      value: function <T, Args extends unknown[]>(
        fn: (...args: Args) => T | PromiseLike<T>,
        ...args: Args
      ): Promise<T> {
        return new Promise<T>((resolve) => {
          resolve(fn(...args));
        });
      },
    });
  }

  const u8Proto = Uint8Array.prototype as Uint8Array & {
    toBase64?: (options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }) => string;
  };

  if (typeof u8Proto.toBase64 !== 'function') {
    Object.defineProperty(Uint8Array.prototype, 'toBase64', {
      configurable: true,
      writable: true,
      value: function (
        this: Uint8Array,
        options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }
      ): string {
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < this.length; i += chunkSize) {
          binary += String.fromCharCode(...this.subarray(i, i + chunkSize));
        }
        let encoded =
          typeof btoa === 'function'
            ? btoa(binary)
            : typeof Buffer !== 'undefined'
            ? Buffer.from(this).toString('base64')
            : '';
        if (options?.alphabet === 'base64url') {
          encoded = encoded.replace(/\+/g, '-').replace(/\//g, '_');
        }
        if (options?.omitPadding) {
          encoded = encoded.replace(/=+$/, '');
        }
        return encoded;
      },
    });
  }

  const u8Ctor = Uint8Array as Uint8ArrayConstructor & {
    fromBase64?: (str: string) => Uint8Array;
  };

  if (typeof u8Ctor.fromBase64 !== 'function') {
    Object.defineProperty(Uint8Array, 'fromBase64', {
      configurable: true,
      writable: true,
      value: function (str: string): Uint8Array {
        const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
        if (typeof atob === 'function') {
          const bin = atob(normalized);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i);
          }
          return out;
        }
        if (typeof Buffer !== 'undefined') {
          return new Uint8Array(Buffer.from(normalized, 'base64'));
        }
        return new Uint8Array(0);
      },
    });
  }

  const u8HexProto = Uint8Array.prototype as Uint8Array & {
    toHex?: () => string;
  };

  if (typeof u8HexProto.toHex !== 'function') {
    Object.defineProperty(Uint8Array.prototype, 'toHex', {
      configurable: true,
      writable: true,
      value: function (this: Uint8Array): string {
        let hex = '';
        for (let i = 0; i < this.length; i++) {
          hex += this[i].toString(16).padStart(2, '0');
        }
        return hex;
      },
    });
  }

  const u8HexCtor = Uint8Array as Uint8ArrayConstructor & {
    fromHex?: (str: string) => Uint8Array;
  };

  if (typeof u8HexCtor.fromHex !== 'function') {
    Object.defineProperty(Uint8Array, 'fromHex', {
      configurable: true,
      writable: true,
      value: function (str: string): Uint8Array {
        const clean = str.trim();
        const len = Math.floor(clean.length / 2);
        const out = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
        }
        return out;
      },
    });
  }
})();

export {};
