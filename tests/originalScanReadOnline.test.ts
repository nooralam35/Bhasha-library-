import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import '../src/polyfills.ts';
import { exportScanImagesToPdfBlob, isSyntheticBookPdf } from '../src/services/pdfExporter.ts';
import {
  downloadBufferWithResume,
  importWorldBook,
  PDF_RANGE_CHUNK_BYTES,
} from '../src/services/worldBooks.ts';
import { resolveVerifiedFormatsDetailed } from '../src/services/formatResolution.ts';
import type { WorldBookResult } from '../src/types.ts';

const ROOT = process.cwd();

function readFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

async function createMinimalValidPdfBytes(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  page.drawRectangle({ x: 10, y: 10, width: 180, height: 180 });
  return await doc.save();
}

test('isSyntheticBookPdf identifies synthetic plain-text PDFs and accepts authentic scanned PDFs', async () => {
  const v2Synthetic = new Blob(
    ['%PDF-1.4\n% BhashaBook-BookPDF-v2\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'],
    { type: 'application/pdf' }
  );
  const legacySynthetic = new Blob(
    ['%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'],
    { type: 'application/pdf' }
  );
  const realPdfBytes = await createMinimalValidPdfBytes();
  const realPdfBlob = new Blob([new Uint8Array(realPdfBytes)], { type: 'application/pdf' });

  assert.equal(await isSyntheticBookPdf(v2Synthetic), true);
  assert.equal(await isSyntheticBookPdf(legacySynthetic), true);
  assert.equal(await isSyntheticBookPdf(realPdfBlob), false);
});

test('exportScanImagesToPdfBlob throws when 0 scan images are available and no fallbackSections are given', async () => {
  await assert.rejects(
    async () => await exportScanImagesToPdfBlob('Middlemarch', 'George Eliot', []),
    /No scanned page images were available/i
  );
});

test('downloadBufferWithResume reassembles >8 MiB PDF across bounded 206 Range chunks and resumes mid-stream', async () => {
  const totalSize = PDF_RANGE_CHUNK_BYTES + 512 * 1024; // 8.5 MiB
  const fullPayload = new Uint8Array(totalSize);
  const header = new TextEncoder().encode('%PDF-1.7\n%LargeScanPayload\n');
  fullPayload.set(header, 0);
  for (let i = header.length; i < totalSize; i++) {
    fullPayload[i] = (i * 31) & 0xff;
  }

  const rangeRequests: Array<{ offset: number; end?: number }> = [];
  let secondChunkAttempt = 0;

  const { buffer, resumedCount } = await downloadBufferWithResume({
    url: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0.pdf',
    label: 'Downloading Original PDF',
    expectPdf: true,
    maxRetries: 3,
    fetcher: async (offset, rangeEnd) => {
      rangeRequests.push({ offset, end: rangeEnd });
      const endInclusive =
        typeof rangeEnd === 'number' ? Math.min(totalSize - 1, rangeEnd) : totalSize - 1;

      // Simulate transient connection drop halfway through chunk 2 on first attempt
      if (offset > 0 && secondChunkAttempt === 0) {
        secondChunkAttempt++;
        const partialEnd = Math.min(endInclusive, offset + 1024 * 64 - 1);
        const partialSlice = fullPayload.slice(offset, partialEnd + 1);
        return new Response(partialSlice, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${offset}-${endInclusive}/${totalSize}`,
            'Content-Length': String(endInclusive - offset + 1),
            'Accept-Ranges': 'bytes',
            'Content-Type': 'application/pdf',
          },
        });
      }

      const slice = fullPayload.slice(offset, endInclusive + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${offset}-${endInclusive}/${totalSize}`,
          'Content-Length': String(slice.byteLength),
          'Accept-Ranges': 'bytes',
          'Content-Type': 'application/pdf',
        },
      });
    },
  });

  assert.equal(buffer.byteLength, totalSize);
  assert.ok(resumedCount >= 1, 'Expected range resume after truncated second chunk');
  assert.equal(rangeRequests[0].offset, 0);
  assert.equal(rangeRequests[0].end, PDF_RANGE_CHUNK_BYTES - 1);

  const outBytes = new Uint8Array(buffer);
  assert.equal(outBytes[0], fullPayload[0]);
  assert.equal(outBytes[PDF_RANGE_CHUNK_BYTES], fullPayload[PDF_RANGE_CHUNK_BYTES]);
  assert.equal(outBytes[totalSize - 1], fullPayload[totalSize - 1]);
});

test('importWorldBook with requireOriginalPdfOrScan never substitutes plain-text EPUB/TXT when scanned PDF fails', async () => {
  const prevFetch = globalThis.fetch;
  const item: WorldBookResult = {
    id: 'ia-middlemarch-fail-test',
    title: 'Middlemarch (Scan Test)',
    author: 'George Eliot',
    subjects: ['Fiction'],
    sources: ['Internet Archive'],
    iaIdentifier: 'middlemarch00elio_0',
    formats: {
      pdf: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0.pdf',
      txt: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0_djvu.txt',
      epub: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0.epub',
    },
    language: 'en',
    downloadCount: 500,
  };

  let fetchedTxtOrEpub = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/resolve-book-formats')) {
      return new Response(
        JSON.stringify({
          pdf: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0.pdf',
          alternatePdfs: ['https://dn790001.ca.archive.org/0/items/middlemarch00elio_0/middlemarch00elio_0.pdf'],
          txt: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0_djvu.txt',
          epub: 'https://archive.org/download/middlemarch00elio_0/middlemarch00elio_0.epub',
          iaIdentifier: 'middlemarch00elio_0',
          scanPageUrls: ['https://archive.org/download/middlemarch00elio_0/page/n0_w900.jpg'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('_djvu.txt') || url.includes('.epub')) {
      fetchedTxtOrEpub = true;
      return new Response('Fake plain text substitute content', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    // Fail all PDF and scan page requests
    return new Response('Service Unavailable', { status: 503 });
  }) as typeof fetch;

  try {
    await assert.rejects(
      async () =>
        await importWorldBook(item, 'Literature', undefined, {
          requireOriginalPdfOrScan: true,
        })
    );
    assert.equal(
      fetchedTxtOrEpub,
      false,
      'Must NEVER fetch or substitute plain-text EPUB/TXT when requireOriginalPdfOrScan is active'
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('importWorldBook with requireOriginalPdfOrScan fails over to alternatePdfs dn* mirror when primary PDF returns 503', async () => {
  const prevFetch = globalThis.fetch;
  const validPdf = await createMinimalValidPdfBytes();
  const attemptedUrls: string[] = [];

  const item: WorldBookResult = {
    id: 'ia-mirror-failover-test',
    title: 'Mirror Failover Book',
    author: 'Archive Author',
    subjects: ['History'],
    sources: ['Internet Archive'],
    iaIdentifier: 'mirrorfailover00test',
    formats: {
      pdf: 'https://archive.org/download/mirrorfailover00test/mirrorfailover00test.pdf',
      txt: 'https://archive.org/download/mirrorfailover00test/mirrorfailover00test_djvu.txt',
    },
    language: 'en',
    downloadCount: 250,
  };

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    attemptedUrls.push(url);

    if (url.includes('/api/resolve-book-formats')) {
      return new Response(
        JSON.stringify({
          pdf: 'https://archive.org/download/mirrorfailover00test/mirrorfailover00test.pdf',
          alternatePdfs: [
            'https://dn790009.us.archive.org/0/items/mirrorfailover00test/mirrorfailover00test.pdf',
          ],
          txt: 'https://archive.org/download/mirrorfailover00test/mirrorfailover00test_djvu.txt',
          iaIdentifier: 'mirrorfailover00test',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.includes('dn790009.us.archive.org')) {
      return new Response(new Uint8Array(validPdf), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-length': String(validPdf.byteLength),
        },
      });
    }

    return new Response('Primary temporarily unavailable', { status: 503 });
  }) as typeof fetch;

  try {
    const imported = await importWorldBook(item, 'History', undefined, {
      requireOriginalPdfOrScan: true,
    });
    assert.ok(imported.rawPdfBlob && imported.rawPdfBlob.size > 64);
    assert.equal(await isSyntheticBookPdf(imported.rawPdfBlob!), false);
    assert.ok(
      attemptedUrls.some((u) => u.includes('dn790009.us.archive.org')),
      'Expected failover to dn* workable mirror URL'
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('resolveVerifiedFormatsDetailed preserves non-IA direct open EPUB repositories in 0ms (fastMode) and retains EPUB/TXT in full mode', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCalled = false;

  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const gutendexBook: WorldBookResult = {
    id: 'gutendex-pride-prejudice-0ms',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    subjects: ['Fiction'],
    sources: ['Gutendex'],
    formats: {
      epub: 'https://www.gutenberg.org/ebooks/1342.epub3.images',
      txt: 'https://www.gutenberg.org/files/1342/1342-0.txt',
    },
    language: 'en',
    downloadCount: 99999,
  };

  try {
    const resolvedFast = await resolveVerifiedFormatsDetailed(gutendexBook, undefined, true);
    assert.equal(fetchCalled, false);
    assert.equal(resolvedFast.epub, gutendexBook.formats.epub);
    assert.equal(resolvedFast.txt, gutendexBook.formats.txt);
    assert.equal(resolvedFast.pdf, undefined);

    const resolvedFull = await resolveVerifiedFormatsDetailed(gutendexBook, undefined, false);
    assert.equal(fetchCalled, true);
    assert.equal(resolvedFull.epub, gutendexBook.formats.epub);
    assert.equal(resolvedFull.txt, gutendexBook.formats.txt);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Pipeline lock-in contracts: Read Online enforces Original PDFs, Range chunking, and CORS-safe proxy headers', () => {
  const appSrc = readFile('src/App.tsx');
  const worldBooksSrc = readFile('src/services/worldBooks.ts');
  const httpClientSrc = readFile('src/services/libraryAdapters/httpClient.ts');
  const serverSrc = readFile('server.ts');

  // App.tsx rejects cached synthetic PDFs & requires original PDFs when expected
  assert.match(appSrc, /isSyntheticBookPdf/);
  assert.match(appSrc, /requireOriginalPdfOrScan/);
  assert.match(appSrc, /pageCountSource === 'pdf-synthesizer'/);

  // worldBooks.ts preserves 8 MiB chunked Range streaming and no plain-text substitution
  assert.match(worldBooksSrc, /PDF_RANGE_CHUNK_BYTES\s*=\s*8\s*\*\s*1024\s*\*\s*1024/);
  assert.match(worldBooksSrc, /requireOriginalPdfOrScan/);
  assert.match(worldBooksSrc, /alternatePdfs/);

  // httpClient.ts never attaches forbidden User-Agent in browser runtime and keeps extraHeaders CORS-safe
  assert.match(httpClientSrc, /buildRequestHeaders/);
  assert.match(httpClientSrc, /!isBrowserRuntime\(\)/);
  assert.match(httpClientSrc, /isSameOriginOrRelativeUrl/);

  // server.ts preserves workable dn* sorting, SSRF-checked redirects, exposed CORS Range headers, and proper idle timeout cleanup
  assert.match(serverSrc, /alternatePdfs/);
  assert.match(serverSrc, /fetchWithSafeRedirects/);
  assert.match(serverSrc, /Access-Control-Expose-Headers/);
  assert.match(serverSrc, /clearIdleTimeout/);
});
