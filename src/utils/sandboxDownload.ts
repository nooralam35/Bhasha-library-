import { resolveApiUrl } from '../services/platformConfig';

export function sanitizeDownloadFilename(filename: string): string {
  const cleaned = (filename || 'download')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'download';
}

/**
 * Sandbox-compatible Blob download trigger:
 * Uses URL.createObjectURL(blob) + hidden <a download> click (never relies on popup triggers),
 * and defers URL.revokeObjectURL cleanup so sandboxed Chrome iframes, Safari, and mobile WebViews
 * finish streaming before revoking the object URL.
 */
export function triggerBlobDownload(
  blob: Blob,
  filename: string,
  revokeDelayMs = 60_000
): boolean {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }

  const safeName = sanitizeDownloadFilename(filename);
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = safeName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';

  const parent = document.body || document.documentElement;
  if (!parent) {
    URL.revokeObjectURL(blobUrl);
    return false;
  }

  parent.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    if (typeof setTimeout === 'function' && revokeDelayMs > 0) {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      }, revokeDelayMs);
    }
  }
  return true;
}

/**
 * Fetches any URL as a Blob (with optional server CORS proxy fallback) and downloads via <a download>
 * without relying on popup windows or external navigation tabs.
 */
export async function fetchAndDownloadBlob(
  url: string,
  filename: string,
  options?: {
    signal?: AbortSignal;
    proxyEndpoint?: string;
    mimeFallback?: string;
  }
): Promise<Blob> {
  const proxyEndpoint = resolveApiUrl(options?.proxyEndpoint || '/api/proxy-book');
  const proxyUrl = `${proxyEndpoint}?url=${encodeURIComponent(url)}`;
  let response: Response | null = null;

  try {
    const direct = await fetch(url, { signal: options?.signal });
    if (direct.ok && direct.status !== 204) {
      response = direct;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  if (!response) {
    const proxied = await fetch(proxyUrl, { signal: options?.signal });
    if (!proxied.ok) {
      throw new Error(`Unable to fetch download (${proxied.status})`);
    }
    response = proxied;
  }

  const rawBlob = await response.blob();
  const blob =
    rawBlob.type || !options?.mimeFallback
      ? rawBlob
      : new Blob([rawBlob], { type: options.mimeFallback });

  triggerBlobDownload(blob, filename);
  return blob;
}

/**
 * Triggers a direct native browser attachment download through the streaming proxy
 * (/api/proxy-book?url=...&download=1&filename=...) so files of any size save straight to disk
 * without buffering multi-hundred-MB or gigabyte payloads in JavaScript RAM.
 */
export function triggerProxyUrlDownload(
  url: string,
  filename: string,
  options?: { proxyEndpoint?: string; expectPdf?: boolean }
): boolean {
  if (typeof document === 'undefined') {
    return false;
  }

  const safeName = sanitizeDownloadFilename(filename);
  const params = new URLSearchParams({
    url,
    download: '1',
    filename: safeName,
  });
  if (options?.expectPdf) {
    params.set('expect', 'pdf');
  }

  const anchor = document.createElement('a');
  const resolvedEndpoint = resolveApiUrl(options?.proxyEndpoint || '/api/proxy-book');
  anchor.href = `${resolvedEndpoint}?${params.toString()}`;
  anchor.download = safeName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';

  const parent = document.body || document.documentElement;
  if (!parent) return false;

  parent.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
  }
  return true;
}
