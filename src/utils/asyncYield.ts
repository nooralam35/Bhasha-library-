export interface YieldOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Yields control back to the browser main thread using requestIdleCallback when available
 * (falling back cleanly to setTimeout(0)) so heavy parsing, rendering, and OCR never drop frames
 * or interrupt active audio playback.
 */
export function yieldToMainThread(options: YieldOptions = {}): Promise<void> {
  const { timeoutMs = 32, signal } = options;
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const done = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };

    const g = globalThis as typeof globalThis & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    };

    if (typeof g.requestIdleCallback === 'function') {
      g.requestIdleCallback(done, { timeout: Math.max(8, timeoutMs) });
    } else if (typeof setTimeout === 'function') {
      setTimeout(done, 0);
    } else {
      done();
    }
  });
}

/**
 * Processes an array in small asynchronous chunks, yielding cleanly between chunks so the UI
 * stays responsive at 60fps even across multi-thousand-item loops.
 */
export async function runChunkedAsync<T, R>(
  items: readonly T[],
  chunkSize: number,
  worker: (item: T, index: number) => R | Promise<R>,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    onProgress?: (completed: number, total: number) => void;
  } = {}
): Promise<R[]> {
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  const results: R[] = new Array(items.length);

  for (let i = 0; i < items.length; i++) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    results[i] = await worker(items[i], i);

    if ((i + 1) % safeChunkSize === 0 && i + 1 < items.length) {
      options.onProgress?.(i + 1, items.length);
      await yieldToMainThread({
        timeoutMs: options.timeoutMs ?? 24,
        signal: options.signal,
      });
    }
  }

  options.onProgress?.(items.length, items.length);
  return results;
}
