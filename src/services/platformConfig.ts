import { safeStorage } from './safeStorage.ts';

const CUSTOM_API_BASE_STORAGE_KEY = 'bhasha_custom_api_base_v1';

export type BackendConnectionState = 'unknown' | 'connected' | 'static-fallback';

interface CachedBackendStatus {
  baseUrl: string;
  available: boolean;
  runtime?: string;
  edge?: {
    colo?: string | null;
    country?: string | null;
  };
  capabilities?: {
    ai?: boolean;
    cloudflareWorkflows?: boolean;
    razorpay?: boolean;
    edgeProxy?: boolean;
    upstreamBackend?: boolean;
  };
  checkedAt: number;
}

let cachedBackendStatus: CachedBackendStatus | null = null;
let inFlightBackendProbe: Promise<CachedBackendStatus> | null = null;

function readViteEnv(): Record<string, string | undefined> {
  try {
    return ((import.meta as unknown as { env?: Record<string, string | undefined> }).env || {}) as Record<
      string,
      string | undefined
    >;
  } catch {
    return {};
  }
}

/**
 * Normalizes Vite BASE_URL / VITE_BASE_PATH so paths always begin and end with `/`.
 */
export function normalizeBasePath(rawBase?: string): string {
  const trimmed = (rawBase || '/').trim();
  if (!trimmed || trimmed === '/' || trimmed === './') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function getAppBasePath(): string {
  const env = readViteEnv();
  return normalizeBasePath(env.BASE_URL || env.VITE_BASE_PATH || '/');
}

/**
 * Resolves a static asset path (e.g. `/pdfjs/pdf.worker.min.mjs`, `/src/assets/...`)
 * cleanly against the active deployment base path so subpath hosts (GitHub Pages, etc.)
 * and root deployments both work identically.
 */
export function resolveAppAssetUrl(assetPath: string): string {
  if (!assetPath) return assetPath;
  if (/^(?:https?:|data:|blob:)/i.test(assetPath)) {
    return assetPath;
  }

  const base = getAppBasePath();
  const cleanAsset = assetPath.replace(/^\/+/, '');
  const relativeWithBase = `${base}${cleanAsset}`;

  if (
    typeof globalThis !== 'undefined' &&
    globalThis.location?.origin &&
    globalThis.location.origin !== 'null'
  ) {
    try {
      return new URL(relativeWithBase, globalThis.location.origin).href;
    } catch {
      return relativeWithBase;
    }
  }
  return relativeWithBase;
}

export function sanitizeHttpOriginBase(rawUrl?: string | null): string | null {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function getConfiguredApiBaseUrl(): string {
  // 1. Optional runtime override from SafeStorage (or ?apiBase= query param)
  if (typeof window !== 'undefined') {
    try {
      const qs = new URLSearchParams(window.location.search);
      const fromQuery = sanitizeHttpOriginBase(qs.get('apiBase'));
      if (fromQuery) {
        safeStorage.setItem(CUSTOM_API_BASE_STORAGE_KEY, fromQuery);
        return fromQuery;
      }
    } catch {
      // Ignore query parse failures in restricted sandboxes
    }
  }

  const stored = sanitizeHttpOriginBase(safeStorage.getItem(CUSTOM_API_BASE_STORAGE_KEY));
  if (stored) return stored;

  // 2. Build-time VITE_API_BASE_URL for decoupled frontend + backend deployments
  const env = readViteEnv();
  const fromEnv = sanitizeHttpOriginBase(env.VITE_API_BASE_URL);
  if (fromEnv) return fromEnv;

  return '';
}

export function setCustomApiBaseUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    safeStorage.removeItem(CUSTOM_API_BASE_STORAGE_KEY);
    cachedBackendStatus = null;
    return '';
  }
  const clean = sanitizeHttpOriginBase(trimmed);
  if (!clean) return null;
  safeStorage.setItem(CUSTOM_API_BASE_STORAGE_KEY, clean);
  cachedBackendStatus = null;
  return clean;
}

/**
 * Resolves an Express `/api/...` route against either:
 * - Configured remote backend URL (`VITE_API_BASE_URL` or custom runtime override), OR
 * - Same-origin `/api/...` when running full-stack on Node/Cloud Run/Render/Docker.
 */
export function resolveApiUrl(apiPath: string): string {
  if (!apiPath) return apiPath;
  if (/^https?:\/\//i.test(apiPath)) return apiPath;

  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const customBase = getConfiguredApiBaseUrl();
  if (customBase) {
    return `${customBase}${normalizedPath}`;
  }
  return normalizedPath;
}

/**
 * Detects SPA HTML fallback responses (e.g. static hosts like GitHub Pages, Netlify,
 * Vercel serving `index.html` with 200 OK for unknown `/api/*` paths) so callers can
 * cleanly switch to client-side adapters instead of crashing on `res.json()`.
 */
export function isHtmlFallbackResponse(res: Pick<Response, 'headers'> | null | undefined): boolean {
  if (!res || !res.headers) return false;
  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  return ctype.includes('text/html') || ctype.includes('application/xhtml+xml');
}

export async function detectBackendAvailability(options?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<CachedBackendStatus> {
  const activeBase = getConfiguredApiBaseUrl();
  const now = Date.now();
  if (
    !options?.force &&
    cachedBackendStatus &&
    cachedBackendStatus.baseUrl === activeBase &&
    now - cachedBackendStatus.checkedAt < 60_000
  ) {
    return cachedBackendStatus;
  }

  if (!options?.force && inFlightBackendProbe) {
    return inFlightBackendProbe;
  }

  const probePromise = (async (): Promise<CachedBackendStatus> => {
    if (typeof fetch !== 'function' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return { baseUrl: activeBase, available: false, checkedAt: Date.now() };
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = options?.timeoutMs ?? 2800;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(resolveApiUrl('/api/health'), {
        method: 'GET',
        signal: ctrl?.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok || isHtmlFallbackResponse(res)) {
        const result: CachedBackendStatus = { baseUrl: activeBase, available: false, checkedAt: Date.now() };
        cachedBackendStatus = result;
        return result;
      }
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        runtime?: string;
        edge?: { colo?: string | null; country?: string | null };
        capabilities?: CachedBackendStatus['capabilities'];
      } | null;
      const result: CachedBackendStatus = {
        baseUrl: activeBase,
        available: Boolean(data?.ok),
        runtime: typeof data?.runtime === 'string' ? data.runtime : undefined,
        edge: data?.edge,
        capabilities: data?.capabilities,
        checkedAt: Date.now(),
      };
      cachedBackendStatus = result;
      return result;
    } catch {
      const result: CachedBackendStatus = { baseUrl: activeBase, available: false, checkedAt: Date.now() };
      cachedBackendStatus = result;
      return result;
    } finally {
      if (timer) clearTimeout(timer);
    }
  })().finally(() => {
    inFlightBackendProbe = null;
  });

  inFlightBackendProbe = probePromise;
  return probePromise;
}

/**
 * Shared origin matcher used by Express CORS middleware and cross-platform tests.
 * Supports exact origins and wildcard host patterns (e.g. `https://*.pages.dev`, `https://*.vercel.app`).
 */
export function isCorsOriginAllowed(requestOrigin: string, allowlistRaw?: string): boolean {
  const cleanOrigin = (requestOrigin || '').trim();
  if (!cleanOrigin) return true;
  const raw = (allowlistRaw || '').trim();
  if (!raw || raw === '*') return true;

  const entries = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.includes('*')) return true;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(cleanOrigin);
  } catch {
    return false;
  }

  for (const rule of entries) {
    if (rule === cleanOrigin) return true;
    if (rule.includes('*')) {
      const escaped = rule
        .split('*')
        .map((segment) => segment.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[a-z0-9.-]+');
      try {
        if (new RegExp(`^${escaped}$`, 'i').test(cleanOrigin)) return true;
      } catch {
        // Ignore malformed rule regex
      }
    } else if (/^https?:\/\//i.test(rule)) {
      try {
        if (new URL(rule).origin === parsedOrigin.origin) return true;
      } catch {
        // Ignore invalid URL rule
      }
    }
  }
  return false;
}
