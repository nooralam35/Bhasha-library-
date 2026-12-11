const USER_AGENT = 'BhashaBook/2.0 (+global-open-library)';

function createLinkedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 4200,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const { signal, cleanup } = createLinkedSignal(timeoutMs, externalSignal);
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
        'User-Agent': USER_AGENT,
        ...extraHeaders,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    cleanup();
  }
}

export async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 4200,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<string> {
  const { signal, cleanup } = createLinkedSignal(timeoutMs, externalSignal);
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        'User-Agent': USER_AGENT,
        ...extraHeaders,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    cleanup();
  }
}

export function sanitizeExternalHttpUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function cleanWhitespace(text?: string | null): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

export function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

export function parsePublishedYear(raw?: string | number | null): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const match = String(raw).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  if (!match) return undefined;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : undefined;
}
