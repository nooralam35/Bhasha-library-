import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createNativeBookPdfWithMapping,
  isLegacySyntheticBookPdf,
  isSyntheticBookPdf,
} from '../src/services/pdfExporter.ts';
import type { WorldBookResult } from '../src/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('isSyntheticBookPdf detects BhashaBook-BookPDF-v2 and legacy generated PDFs but not real scanned PDFs', async () => {
  const generated = createNativeBookPdfWithMapping('the-art-of-seduction-robert-greene', 'Robert Greene', [
    { title: 'Part 1', paragraphs: ['OCR text fallback content.'] },
  ]);
  assert.equal(await isSyntheticBookPdf(generated.pdfBlob), true);
  assert.equal(await isLegacySyntheticBookPdf(generated.pdfBlob), false);

  const legacyBlob = new Blob(
    ['%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n%%EOF'],
    { type: 'application/pdf' }
  );
  assert.equal(await isSyntheticBookPdf(legacyBlob), true);
  assert.equal(await isLegacySyntheticBookPdf(legacyBlob), true);

  const realScanPdf = new Blob(
    ['%PDF-1.2\r%\xe2\xe3\xcf\xd3\r2066 0 obj\r<< /Linearized 1 >>\rendobj\r%%EOF'],
    { type: 'application/pdf' }
  );
  assert.equal(await isSyntheticBookPdf(realScanPdf), false);
  assert.equal(await isLegacySyntheticBookPdf(realScanPdf), false);
});

test('Read Online enforces real original PDF or scan images and rejects cached synthetic PDFs', () => {
  const worldBooksSrc = fs.readFileSync(path.join(ROOT, 'src/services/worldBooks.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const formatResSrc = fs.readFileSync(path.join(ROOT, 'src/services/formatResolution.ts'), 'utf8');

  // importWorldBook supports requireOriginalPdfOrScan and alternatePdfs
  assert.match(worldBooksSrc, /requireOriginalPdfOrScan\?: boolean/);
  assert.match(worldBooksSrc, /f\.alternatePdfs \|\| \[\]/);
  assert.match(worldBooksSrc, /Never disguise OCR TXT\/EPUB as a synthetic text PDF/);
  assert.match(worldBooksSrc, /allowSyntheticFallback\?: boolean/);
  assert.match(worldBooksSrc, /allowSyntheticFallback: !hasOriginalPdfOrIa/);

  // App.tsx passes requireOriginalPdfOrScan on Read Online and skips synthetic cached books
  assert.match(appSrc, /mode === 'read' && hasOriginalPdfOrIa/);
  assert.match(appSrc, /requireOriginalPdfOrScan: true/);
  assert.match(appSrc, /cand\.pageCountSource === 'pdf-synthesizer'/);
  assert.match(appSrc, /isSyntheticBookPdf\(cand\.rawPdfBlob\)/);

  // server.ts and cloudflare/worker.ts return mirrorPdfs/alternatePdfs and fail over on 500/502/503/504
  assert.match(serverSrc, /alternatePdfs\.length > 0 \? \{ alternatePdfs \} : \{\}/);
  assert.match(serverSrc, /status === 500/);
  assert.match(serverSrc, /workableMirrors/);
  assert.match(formatResSrc, /scanPageUrls,/);
  assert.match(formatResSrc, /alternatePdfs: directIa\.alternatePdfs/);

  const workerSrc = fs.readFileSync(path.join(ROOT, 'cloudflare/worker.ts'), 'utf8');
  assert.match(serverSrc, /needsSiblingMirrors/);
  assert.match(serverSrc, /replace\(\/\[-_\]\+\/g, ' '\)/);
  assert.match(workerSrc, /needsSiblingMirrors/);
  assert.match(workerSrc, /replace\(\/\[-_\]\+\/g, ' '\)/);

  const httpClientSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/libraryAdapters/httpClient.ts'),
    'utf8'
  );
  assert.match(httpClientSrc, /isProxyOrSameOrigin/);
  assert.match(httpClientSrc, /DEFAULT_CLOUDFLARE_WORKER_URL\}\$\{candidateUrl\}/);
  assert.match(worldBooksSrc, /Stream stalled while downloading book data/);
});

test('Weak external PDF entries are penalized below open EPUB/IA editions and non-IA EPUB skips IA hijack', async () => {
  const { isWeakExternalPdfUrl, scoreWorldBookRelevance } = await import(
    '../src/services/searchRelevance.ts'
  );
  const { resolveVerifiedFormatsDetailed } = await import('../src/services/formatResolution.ts');

  assert.equal(
    isWeakExternalPdfUrl('https://books.google.com/books/download/Test.pdf?id=abc&output=pdf'),
    true
  );
  assert.equal(
    isWeakExternalPdfUrl('https://archive.org/download/sample/sample.pdf'),
    false
  );

  const googleWeakBook: WorldBookResult = {
    id: 'gb-1',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    subjects: ['Fiction'],
    sources: ['Google Books'],
    formats: { pdf: 'https://books.google.com/books/download/Pride.pdf?id=123&output=pdf' },
    language: 'en',
    downloadCount: 500,
    previewUrl: 'https://books.google.com/books?id=123',
  };
  const gutenbergBook: WorldBookResult = {
    id: 'gut-1342',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    subjects: ['Fiction'],
    sources: ['Gutendex'],
    formats: {
      epub: 'https://www.gutenberg.org/ebooks/1342.epub.images',
      txt: 'https://www.gutenberg.org/ebooks/1342.txt.utf-8',
    },
    language: 'en',
    downloadCount: 500,
    previewUrl: 'https://www.gutenberg.org/ebooks/1342',
  };

  assert.ok(
    scoreWorldBookRelevance(gutenbergBook, 'Pride and Prejudice', 'All Books') >
      scoreWorldBookRelevance(googleWeakBook, 'Pride and Prejudice', 'All Books')
  );

  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const resolved = await resolveVerifiedFormatsDetailed(gutenbergBook, undefined, false);
    assert.equal(fetchCalled, false);
    assert.equal(resolved.epub, gutenbergBook.formats.epub);
    assert.equal(resolved.txt, gutenbergBook.formats.txt);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Legacy arXiv slash-separated IDs preserve category slash in PDF URLs across adapter, server, and worker', () => {
  const arxivSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/libraryAdapters/arxivAdapter.ts'),
    'utf8'
  );
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const workerSrc = fs.readFileSync(path.join(ROOT, 'cloudflare/worker.ts'), 'utf8');

  assert.match(arxivSrc, /absUrl\.split\('\/abs\/'\)\.pop\(\)/);
  assert.match(serverSrc, /\/\\\/abs\\\/\(\[\^\?#\]\+\)\//);
  assert.match(workerSrc, /encodedArxivPath = arxivId[\s\S]*?\.join\('\/'\)/);
});
