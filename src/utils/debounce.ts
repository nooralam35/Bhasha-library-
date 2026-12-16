import { useEffect, useState } from 'react';

export const SEARCH_DEBOUNCE_MS = 300;

/**
 * Generic 300ms (configurable) debounced state hook for search and filter inputs.
 * Immediately clears to '' when cleared so reset interactions feel instantaneous.
 */
export function useDebouncedValue<T>(value: T, delayMs = SEARCH_DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    if (typeof value === 'string' && value.trim() === '') {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => {
      setDebounced(value);
    }, Math.max(0, delayMs));
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
