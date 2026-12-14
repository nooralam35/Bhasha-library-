let fallbackCounter = 0;

export function createSafeId(prefix = 'id'): string {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      globalThis.crypto &&
      typeof globalThis.crypto.randomUUID === 'function'
    ) {
      return `${prefix}-${globalThis.crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below if crypto.randomUUID throws in restricted contexts
  }
  fallbackCounter = (fallbackCounter + 1) % 1_000_000;
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  const seq = fallbackCounter.toString(36);
  return `${prefix}-${ts}-${rand}-${seq}`;
}
