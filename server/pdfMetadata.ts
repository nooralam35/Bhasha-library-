import { extractPdfPageCountFromBytes } from '../src/services/documentMetadata.ts';
import { fetchWithSafeRedirects, type SafeUrlValidator } from './safeFetch.ts';

export type { SafeUrlValidator };

export interface RemoteMetadataResult {
  pageCount: number | null;
  source: string;
  resolvedPdfUrl?: string;
}

const HEAD_PROBE_BYTES = 65536; // 64 KB header read
const TAIL_PROBE_BYTES = 65536; // 64 KB trailer/root read
const MAX_PROBE_RESPONSE_BYTES = 131072; // hard cap 128 KB per range read

async function fetchBoundedBytes(
  url: string,
  headers: Record<string, string>,
  assertSafePublicUrl: SafeUrlValidator,
  timeoutMs = 7000
): Promise<{ bytes: Uint8Array; contentRangeTotal?: number; status: number } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { response: res } = await fetchWithSafeRedirects(
      url,
      {
        headers: {
          'User-Agent': 'BhashaBook/1.0 (+https://archive.org)',
          ...headers,
        },
      },
      {
        validateUrl: assertSafePublicUrl,
        timeoutMs,
        signal: controller.signal,
      }
    );
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    const contentRange = res.headers.get('content-range') || '';
    const totalMatch = contentRange.match(/\/(\d+)$/);
    const contentRangeTotal = totalMatch ? Number(totalMatch[1]) : undefined;

    if (!res.body) {
      const ab = await res.arrayBuffer();
      return {
        bytes: new Uint8Array(ab.slice(0, MAX_PROBE_RESPONSE_BYTES)),
        contentRangeTotal,
        status: res.status,
      };
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    try {
      while (received < MAX_PROBE_RESPONSE_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const remaining = MAX_PROBE_RESPONSE_BYTES - received;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(slice);
        received += slice.byteLength;
        if (received >= MAX_PROBE_RESPONSE_BYTES) {
          controller.abort();
          break;
        }
      }
    } catch {
      // Aborting stream cleanly once bounded slice is read is expected
    } finally {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel error
      }
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes: merged, contentRangeTotal, status: res.status };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Inspect Internet Archive metadata JSON and/or bounded PDF byte ranges
 * to accurately count total pages without downloading the full PDF body.
 */
export async function extractRemoteDocumentMetadata(
  params: {
    pdfUrl?: string;
    iaIdentifier?: string;
  },
  assertSafePublicUrl: SafeUrlValidator
): Promise<RemoteMetadataResult> {
  const cleanIa =
    typeof params.iaIdentifier === 'string' && /^[a-zA-Z0-9._-]+$/.test(params.iaIdentifier.trim())
      ? params.iaIdentifier.trim()
      : '';

  let discoveredPdfUrl = typeof params.pdfUrl === 'string' ? params.pdfUrl.trim() : '';

  let iaFallbackCount: number | null = null;

  // 1. Check Internet Archive metadata API to resolve exact PDF filename & fallback imagecount
  if (cleanIa) {
    try {
      const metaUrl = `https://archive.org/metadata/${encodeURIComponent(cleanIa)}`;
      const { response: res } = await fetchWithSafeRedirects(
        metaUrl,
        {
          headers: { 'User-Agent': 'BhashaBook/1.0 (+https://archive.org)' },
        },
        {
          validateUrl: assertSafePublicUrl,
          timeoutMs: 5500,
        }
      );
      if (res.ok) {
          const data = (await res.json()) as {
            metadata?: {
              'access-restricted-item'?: string;
              imagecount?: string | number;
              page_count?: string | number;
            };
            files?: Array<{ name?: string; format?: string; size?: string | number }>;
          };
          const restricted =
            String(data?.metadata?.['access-restricted-item'] || '').toLowerCase() === 'true';
          const imageCountRaw = Number(data?.metadata?.imagecount ?? data?.metadata?.page_count);
          if (Number.isFinite(imageCountRaw) && imageCountRaw > 0) {
            iaFallbackCount = Math.round(imageCountRaw);
          }
          if (!restricted) {
            const pdfFile = (data.files || []).find((f) => {
              const lower = String(f.name || '').toLowerCase();
              return (
                lower.endsWith('.pdf') &&
                !lower.includes('_bw') &&
                !lower.includes('_encrypted') &&
                !lower.endsWith('.lcpdf')
              );
            }) || (data.files || []).find((f) => String(f.name || '').toLowerCase().endsWith('.pdf'));
            if (pdfFile?.name) {
              discoveredPdfUrl = `https://archive.org/download/${encodeURIComponent(cleanIa)}/${encodeURIComponent(pdfFile.name).replace(/%2F/g, '/')}`;
            }
          }
        } else {
          await res.body?.cancel().catch(() => {});
        }
    } catch {
      // Ignore and fall back to PDF byte-range probing
    }
  }

  // 2. Bounded Range request on the PDF URL (SSRF-checked) for exact PDF page count
  if (discoveredPdfUrl) {
    try {
      const safeUrl = await assertSafePublicUrl(discoveredPdfUrl);
      const headSlice = await fetchBoundedBytes(
        safeUrl.toString(),
        {
          Range: `bytes=0-${HEAD_PROBE_BYTES - 1}`,
        },
        assertSafePublicUrl
      );

      if (headSlice && headSlice.bytes.length > 0) {
        const isCompleteHead =
          headSlice.status === 200 ||
          (typeof headSlice.contentRangeTotal === 'number' &&
            headSlice.bytes.length >= headSlice.contentRangeTotal);
        const headCount = extractPdfPageCountFromBytes(headSlice.bytes, {
          allowLeafScan: isCompleteHead,
        });
        if (headCount && headCount > 0) {
          return {
            pageCount: headCount,
            source: 'pdf-header',
            resolvedPdfUrl: safeUrl.toString(),
          };
        }

        // If non-linearized PDF places `/Pages /Count` near the trailer, probe the tail 64 KB
        const totalLen = headSlice.contentRangeTotal;
        if (totalLen && totalLen > HEAD_PROBE_BYTES) {
          const tailStart = Math.max(HEAD_PROBE_BYTES, totalLen - TAIL_PROBE_BYTES);
          const tailSlice = await fetchBoundedBytes(
            safeUrl.toString(),
            {
              Range: `bytes=${tailStart}-${totalLen - 1}`,
            },
            assertSafePublicUrl
          );
          if (tailSlice && tailSlice.bytes.length > 0) {
            const tailCount = extractPdfPageCountFromBytes(tailSlice.bytes, {
              allowLeafScan: false,
            });
            if (tailCount && tailCount > 0) {
              return {
                pageCount: tailCount,
                source: 'pdf-header',
                resolvedPdfUrl: safeUrl.toString(),
              };
            }
          }
        }
      }
    } catch {
      // Fall back to IA metadata count if PDF range probe fails
    }
  }

  if (iaFallbackCount && iaFallbackCount > 0) {
    return {
      pageCount: iaFallbackCount,
      source: 'ia-metadata',
      resolvedPdfUrl: discoveredPdfUrl || undefined,
    };
  }

  return {
    pageCount: null,
    source: 'unavailable',
    resolvedPdfUrl: discoveredPdfUrl || undefined,
  };
}
