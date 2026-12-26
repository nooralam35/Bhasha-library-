export type SafeUrlValidator = (rawUrl: string) => Promise<URL>;

export interface SafeFetchOptions {
  validateUrl: SafeUrlValidator;
  timeoutMs?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

export interface SafeFetchResult {
  response: Response;
  finalUrl: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Fetches an external HTTP/HTTPS URL using `redirect: 'manual'` and validates
 * every redirect hop with `validateUrl` before following it, preventing SSRF via
 * open/302 redirects to private, loopback, or cloud-metadata addresses.
 */
export async function fetchWithSafeRedirects(
  rawUrl: string,
  init: RequestInit = {},
  options: SafeFetchOptions
): Promise<SafeFetchResult> {
  const {
    validateUrl,
    timeoutMs = 7000,
    maxRedirects = 5,
    signal: externalSignal,
  } = options;

  let currentUrl = await validateUrl(rawUrl);
  let method = (init.method || 'GET').toUpperCase();
  let body = init.body;
  const headers = new Headers(init.headers);

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onExternalAbort: (() => void) | undefined;

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      onExternalAbort = () => controller.abort(externalSignal.reason);
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
    timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
  }

  try {
    for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
      const response = await fetch(currentUrl.toString(), {
        ...init,
        method,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (!REDIRECT_STATUSES.has(response.status)) {
        return { response, finalUrl: currentUrl.toString() };
      }

      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: currentUrl.toString() };
      }

      await response.body?.cancel().catch(() => {});

      if (redirectCount === maxRedirects) {
        throw new Error(`Exceeded maximum redirect limit (${maxRedirects}).`);
      }

      const resolvedNext = new URL(location, currentUrl);
      const validatedNext = await validateUrl(resolvedNext.toString());

      // Strip sensitive headers on cross-origin redirects
      if (validatedNext.origin !== currentUrl.origin) {
        headers.delete('authorization');
        headers.delete('cookie');
        headers.delete('proxy-authorization');
      }

      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && method === 'POST')
      ) {
        method = 'GET';
        body = undefined;
        headers.delete('content-length');
        headers.delete('content-type');
      }

      currentUrl = validatedNext;
    }

    throw new Error(`Exceeded maximum redirect limit (${maxRedirects}).`);
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
