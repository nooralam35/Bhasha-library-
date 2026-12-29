export const DEFAULT_CLOUDFLARE_WORKER_URL = 'https://bhasha-library.bhashalibrary.workers.dev';

let detectedSameOriginApiHtmlFallback = false;

function readEnvApiBaseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const raw = (env?.VITE_API_BASE_URL || '').trim();
    if (!raw || !/^https?:\/\//i.test(raw)) return '';
    return raw.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isStaticOnlyHost(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const host = (window.location.hostname || '').toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1') return false;
  if (host.endsWith('.github.io')) return true;
  if (host.endsWith('.web.app') || host.endsWith('.firebaseapp.com')) return true;
  if (host.endsWith('.pages.dev')) return true;
  return false;
}

export function markSameOriginApiUnavailable(): void {
  detectedSameOriginApiHtmlFallback = true;
}

export function resetPlatformConfigStateForTests(): void {
  detectedSameOriginApiHtmlFallback = false;
}

export function isHtmlFallbackResponse(res: Response | null | undefined): boolean {
  if (!res) return false;
  const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) {
    return true;
  }
  return false;
}

export function getConfiguredApiBaseUrl(): string {
  const configured = readEnvApiBaseUrl();
  if (configured) return configured;

  if (typeof window !== 'undefined' && window.location) {
    const host = (window.location.hostname || '').toLowerCase();
    // Static hosts without local /api/ runtime or where same-origin returned HTML fallback
    if (
      (isStaticOnlyHost() || detectedSameOriginApiHtmlFallback) &&
      !host.endsWith('.workers.dev') &&
      !host.endsWith('.run.app')
    ) {
      return DEFAULT_CLOUDFLARE_WORKER_URL;
    }
  }
  return '';
}

export function resolveApiUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  const base = getConfiguredApiBaseUrl();
  if (!base) return normalizedPath;
  return `${base}${normalizedPath}`;
}

export async function fetchApiWithFallback(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const primaryUrl = resolveApiUrl(path);
  const res = await fetch(primaryUrl, init);
  const isSameOriginRelative = !/^https?:\/\//i.test(primaryUrl);

  if (
    isSameOriginRelative &&
    isHtmlFallbackResponse(res) &&
    typeof window !== 'undefined' &&
    window.location?.hostname &&
    !window.location.hostname.endsWith('.workers.dev') &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    await res.body?.cancel?.().catch(() => {});
    detectedSameOriginApiHtmlFallback = true;
    const edgeUrl = `${DEFAULT_CLOUDFLARE_WORKER_URL}${path.startsWith('/') ? path : `/${path}`}`;
    return fetch(edgeUrl, init);
  }
  return res;
}
