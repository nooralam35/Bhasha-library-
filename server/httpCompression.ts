import zlib from 'zlib';
import type { NextFunction, Request, Response } from 'express';

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:application\/json|application\/javascript|text\/|image\/svg\+xml|application\/xml)/i;

const SKIP_ROUTE_RE = /^\/api\/(?:proxy-book|fetchBookFile|tts|live)/i;

export function selectCompressionEncoding(acceptEncodingHeader?: string): 'br' | 'gzip' | null {
  if (!acceptEncodingHeader) return null;
  const normalized = acceptEncodingHeader.toLowerCase();
  if (/\bbr\b/.test(normalized)) return 'br';
  if (/\bgzip\b/.test(normalized)) return 'gzip';
  return null;
}

export function isCompressibleContentType(contentType?: string | string[] | number): boolean {
  if (!contentType) return false;
  const val = Array.isArray(contentType) ? contentType.join(';') : String(contentType);
  if (/x-ndjson|event-stream/i.test(val)) return false;
  return COMPRESSIBLE_CONTENT_TYPE_RE.test(val.trim());
}

/**
 * Lightweight zero-dependency Brotli / Gzip response compressor for JSON, HTML, JS, and SVG payloads
 * to cut mobile data consumption on 2G/3G/4G connections. Skips binaries, streams, and tiny payloads.
 */
export function createHttpCompressionMiddleware(minBytes = 1024) {
  return function httpCompressionMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (req.method === 'HEAD' || SKIP_ROUTE_RE.test(req.path || '')) {
      next();
      return;
    }

    const encoding = selectCompressionEncoding(
      typeof req.headers['accept-encoding'] === 'string'
        ? req.headers['accept-encoding']
        : undefined
    );
    if (!encoding) {
      next();
      return;
    }

    const origJson = res.json.bind(res);
    const origSend = res.send.bind(res);

    const sendCompressedBuffer = (rawBuffer: Buffer, fallbackFn: (body: unknown) => Response): Response => {
      if (
        res.headersSent ||
        rawBuffer.byteLength < minBytes ||
        res.getHeader('Content-Encoding') ||
        !isCompressibleContentType(res.getHeader('Content-Type') as string | undefined)
      ) {
        return fallbackFn(rawBuffer);
      }

      try {
        const compressed =
          encoding === 'br'
            ? zlib.brotliCompressSync(rawBuffer, {
                params: {
                  [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
                },
              })
            : zlib.gzipSync(rawBuffer, { level: 6 });

        if (compressed.byteLength >= rawBuffer.byteLength) {
          return fallbackFn(rawBuffer);
        }

        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', encoding);
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(compressed.byteLength));
        return res.end(compressed);
      } catch {
        return fallbackFn(rawBuffer);
      }
    };

    res.json = ((body: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origJson(body);
      }
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      try {
        const jsonBuf = Buffer.from(JSON.stringify(body), 'utf-8');
        if (jsonBuf.byteLength < minBytes) {
          return origJson(body);
        }
        return sendCompressedBuffer(jsonBuf, () => origJson(body));
      } catch {
        return origJson(body);
      }
    }) as Response['json'];

    res.send = ((body: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origSend(body);
      }
      if (typeof body === 'string') {
        const buf = Buffer.from(body, 'utf-8');
        if (!res.getHeader('Content-Type')) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
        }
        return sendCompressedBuffer(buf, () => origSend(body));
      }
      if (Buffer.isBuffer(body)) {
        return sendCompressedBuffer(body, () => origSend(body));
      }
      return origSend(body);
    }) as Response['send'];

    next();
  };
}
