import type { BookChapter, BookRecord, DocumentMetadataStatus, WorldBookResult } from '../types.ts';
import { isHtmlFallbackResponse, resolveApiUrl } from './platformConfig.ts';

/**
 * Extract total PDF page count directly from raw PDF bytes without booting a full worker.
 * Checks Linearized `/N` first, then `/Type /Pages` `/Count N`, and finally `/Type /Page` objects.
 */
export function extractPdfPageCountFromBytes(
  bytes: Uint8Array,
  options: { allowLeafScan?: boolean } = {}
): number | null {
  if (!bytes || bytes.length < 32) return null;
  const allowLeafScan = options.allowLeafScan !== false;

  // Decode using latin1-compatible byte mapping so binary streams never break regexes
  let text = '';
  const chunkLen = 65536;
  for (let i = 0; i < bytes.length; i += chunkLen) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkLen));
    text += String.fromCharCode(...slice);
  }

  // 1. Fast Web View / Linearized dictionary `/Linearized ... /N 123`
  const linMatch = text.match(/\/Linearized\b[\s\S]{0,400}?\/N\s+(\d{1,6})\b/);
  if (linMatch) {
    const n = Number(linMatch[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 200000) {
      return n;
    }
  }

  // 2. Root /Pages tree node `/Type /Pages ... /Count N` (supports large /Kids arrays up to 32KB)
  let maxPagesCount = 0;
  const pagesTreeRegex = /<<[\s\S]{0,32000}?\/Type\s*\/Pages\b[\s\S]{0,32000}?>>/g;
  let treeMatch: RegExpExecArray | null;
  while ((treeMatch = pagesTreeRegex.exec(text)) !== null) {
    const dict = treeMatch[0];
    const countMatch = dict.match(/\/Count\s+(\d{1,6})\b/);
    if (countMatch) {
      const count = Number(countMatch[1]);
      if (Number.isFinite(count) && count > maxPagesCount && count <= 200000) {
        maxPagesCount = count;
      }
    }
  }
  if (maxPagesCount > 0) return maxPagesCount;

  // Also check reversed attribute order `/Count N ... /Type /Pages`
  const reverseTreeRegex = /\/Count\s+(\d{1,6})\b[\s\S]{0,32000}?\/Type\s*\/Pages\b/g;
  while ((treeMatch = reverseTreeRegex.exec(text)) !== null) {
    const count = Number(treeMatch[1]);
    if (Number.isFinite(count) && count > maxPagesCount && count <= 200000) {
      maxPagesCount = count;
    }
  }
  if (maxPagesCount > 0) return maxPagesCount;

  // 3. Fallback: count `/Type /Page` (not `/Pages`) leaf dictionaries only when whole PDF is in memory
  if (allowLeafScan) {
    const leafMatches = text.match(/\/Type\s*\/Page(?!s)\b/g);
    if (leafMatches && leafMatches.length > 0) {
      return leafMatches.length;
    }
  }

  return null;
}

/**
 * Monotonically reconcile two page counts so higher-confidence exact PDF/reader
 * measurements upgrade missing or smaller estimates without regressing accurate counts.
 */
export function reconcilePageCountMonotonic(
  currentCount: number | undefined | null,
  candidateCount: number | undefined | null,
  source = 'unknown'
): { pageCount?: number; upgraded: boolean; source: string } {
  const cur = typeof currentCount === 'number' && Number.isFinite(currentCount) && currentCount > 0
    ? Math.round(currentCount)
    : 0;
  const cand = typeof candidateCount === 'number' && Number.isFinite(candidateCount) && candidateCount > 0
    ? Math.round(candidateCount)
    : 0;

  if (cand === 0 && cur === 0) {
    return { pageCount: undefined, upgraded: false, source };
  }
  if (cand === 0) {
    return { pageCount: cur, upgraded: false, source };
  }

  const isExactSource =
    source === 'pdfjs' ||
    source === 'pdf-header' ||
    source === 'pdf-bytes' ||
    source === 'ia-metadata' ||
    source === 'scan-payload';

  if (cur === 0) {
    return { pageCount: cand, upgraded: true, source };
  }

  if (isExactSource && cand !== cur) {
    // Exact PDF engine count supersedes estimated counts or truncated counts
    return { pageCount: cand, upgraded: true, source };
  }

  if (cand > cur) {
    return { pageCount: cand, upgraded: true, source };
  }

  return { pageCount: cur, upgraded: false, source };
}

/**
 * True single-page viewport descriptor — guarantees every scanned/PDF page
 * is displayed as an independent single unit without splitting or combining spreads.
 */
export function getSinglePageViewportPages(currentPage: number, totalPages: number): number[] {
  const safeTotal = Math.max(1, Math.round(totalPages || 1));
  const safePage = Math.max(1, Math.min(safeTotal, Math.round(currentPage || 1)));
  return [safePage];
}

export function inspectPhysicalLayout(
  width: number,
  height: number
): { isSpread: boolean; aspectRatio: number; layout: 'spread' | 'single' } {
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const aspectRatio = safeWidth / safeHeight;
  const isSpread = aspectRatio >= 1.25;
  return {
    isSpread,
    aspectRatio,
    layout: isSpread ? 'spread' : 'single',
  };
}

const DIRECT_PRINT_PLACEHOLDER_RE =
  /^(?:Original Print PDF pages \d+ to \d+ loaded directly without OCR\.|Direct Original Print section \(Pages \d+[–-]\d+\)\. Open Original Print view to read pages without OCR\.)$/i;

export function isDirectPrintPlaceholderBook(
  book: Pick<BookRecord, 'directPrintNoOcr' | 'chapters'>
): boolean {
  if (!book.chapters || book.chapters.length === 0) return false;
  return book.chapters.every(
    (ch) =>
      ch.paragraphs.length > 0 &&
      ch.paragraphs.every((p) => DIRECT_PRINT_PLACEHOLDER_RE.test((p || '').trim()))
  );
}

export async function isLegacySyntheticBookPdf(blob: Blob): Promise<boolean> {
  try {
    const head = await blob.slice(0, 140).text();
    return (
      head.startsWith('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>') &&
      !head.includes('BhashaBook-BookPDF-v2')
    );
  } catch {
    return false;
  }
}

export function isBookMetadataIncomplete(book: BookRecord): boolean {
  if (!book.totalPages || book.totalPages < 1) return true;
  if (book.metadataStatus === 'missing' || book.metadataStatus === 'estimated') {
    if (book.rawPdfBlob && book.rawPdfBlob.size > 0) return true;
  }
  if (
    book.chapters.length > 0 &&
    book.chapters.some((ch) => !ch.startPage || ch.startPage < 1 || !ch.endPage || ch.endPage < ch.startPage)
  ) {
    return true;
  }
  return false;
}

export function normalizeChaptersWithPageRanges(
  chapters: BookChapter[],
  totalPages: number
): BookChapter[] {
  if (!chapters || chapters.length === 0) return [];
  const safeTotal = Math.max(1, totalPages);
  const totalWords = chapters.reduce((sum, c) => sum + Math.max(1, c.wordCount || 1), 0);

  let runningWords = 0;
  return chapters.map((ch, idx) => {
    const chWords = Math.max(1, ch.wordCount || 1);
    const hasValidRange =
      typeof ch.startPage === 'number' &&
      ch.startPage >= 1 &&
      typeof ch.endPage === 'number' &&
      ch.endPage >= ch.startPage &&
      ch.endPage <= safeTotal;

    if (hasValidRange) {
      runningWords += chWords;
      return ch;
    }

    const startRatio = runningWords / Math.max(1, totalWords);
    runningWords += chWords;
    const endRatio = runningWords / Math.max(1, totalWords);

    const startPage = idx === 0 ? 1 : Math.max(1, Math.min(safeTotal, Math.floor(startRatio * safeTotal) + 1));
    const endPage = idx === chapters.length - 1
      ? safeTotal
      : Math.max(startPage, Math.min(safeTotal, Math.ceil(endRatio * safeTotal)));

    return {
      ...ch,
      startPage,
      endPage,
    };
  });
}

/**
 * Automatically extract & reconcile exact page counts and chapter page ranges for a stored BookRecord.
 * Dynamically imports pdfjs-dist / pdfConfig only when running in a PDF browser context so Node tests stay clean.
 */
export async function extractAndReconcileBookMetadata(book: BookRecord): Promise<{
  book: BookRecord;
  changed: boolean;
}> {
  let detectedPages: number | undefined = book.totalPages;
  let source = book.pageCountSource || 'existing';
  let status: DocumentMetadataStatus = book.metadataStatus || (book.totalPages ? 'complete' : 'missing');

  if (book.rawPdfBlob && book.rawPdfBlob.size > 0) {
    try {
      const ab = await book.rawPdfBlob.arrayBuffer();
      const bytes = new Uint8Array(ab);
      const fastCount = extractPdfPageCountFromBytes(bytes);
      if (fastCount && fastCount > 0) {
        const reconciled = reconcilePageCountMonotonic(detectedPages, fastCount, 'pdf-bytes');
        if (reconciled.pageCount) {
          detectedPages = reconciled.pageCount;
          source = reconciled.source;
          status = 'complete';
        }
      }

      // If fast header parsing didn't find a count (e.g. compressed object streams), boot PDF.js lazily
      if (!detectedPages || detectedPages < 1) {
        const { buildPdfDocumentParams, openPdfDocumentSafely } = await import('./pdfConfig');
        const pdfDoc = await openPdfDocumentSafely(() => buildPdfDocumentParams(bytes));
        const numPages = pdfDoc.numPages;
        await (pdfDoc as unknown as { destroy?: () => Promise<void> }).destroy?.();
        if (numPages > 0) {
          detectedPages = numPages;
          source = 'pdfjs';
          status = 'complete';
        }
      }
    } catch {
      // Fall through to text/chapter estimation if PDF inspection cannot run in current env
    }
  }

  if ((!detectedPages || detectedPages < 1) && book.pageParagraphs && book.pageParagraphs.length > 0) {
    detectedPages = book.pageParagraphs.length;
    source = 'page-paragraphs';
    status = 'complete';
  }

  if (!detectedPages || detectedPages < 1) {
    const maxChapterPage = book.chapters.reduce(
      (max, ch) => Math.max(max, ch.endPage || 0, ch.startPage || 0),
      0
    );
    if (maxChapterPage > 0) {
      detectedPages = maxChapterPage;
      source = 'chapter-ranges';
      status = 'complete';
    } else {
      const words = Math.max(1, book.totalWords || book.chapters.reduce((s, c) => s + (c.wordCount || 0), 0));
      detectedPages = Math.max(1, Math.ceil(words / 275));
      source = 'word-estimate';
      status = 'estimated';
    }
  }

  const normalizedChapters = normalizeChaptersWithPageRanges(book.chapters, detectedPages);
  const chaptersChanged = normalizedChapters.some(
    (ch, i) =>
      ch.startPage !== book.chapters[i]?.startPage || ch.endPage !== book.chapters[i]?.endPage
  );
  const changed =
    detectedPages !== book.totalPages ||
    status !== book.metadataStatus ||
    source !== book.pageCountSource ||
    chaptersChanged;

  if (!changed) {
    return { book, changed: false };
  }

  return {
    changed: true,
    book: {
      ...book,
      totalPages: detectedPages,
      metadataStatus: status,
      pageCountSource: source,
      chapters: normalizedChapters,
    },
  };
}

const worldMetadataClientCache = new Map<string, { pageCount?: number; source?: string }>();
const worldMetadataInFlight = new Map<string, Promise<{ pageCount?: number; source?: string } | null>>();

export async function extractWorldResultMetadata(
  item: WorldBookResult
): Promise<{ pageCount?: number; source?: string } | null> {
  if (
    typeof item.pageCount === 'number' &&
    item.pageCount > 0 &&
    (item.pageCountSource === 'pdf-header' ||
      item.pageCountSource === 'pdfjs' ||
      item.pageCountSource === 'pdf-bytes')
  ) {
    return { pageCount: item.pageCount, source: item.pageCountSource };
  }
  const pdfUrl = item.formats?.pdf;
  const iaIdentifier = item.iaIdentifier;
  if (!pdfUrl && !iaIdentifier) return null;

  const cacheKey = `${iaIdentifier || ''}::${pdfUrl || ''}`;
  const cached = worldMetadataClientCache.get(cacheKey);
  if (cached) return cached;

  const existing = worldMetadataInFlight.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/extract-metadata'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pdfUrl,
          iaIdentifier,
        }),
      });
      if (!res.ok || isHtmlFallbackResponse(res)) return null;
      const data = (await res.json()) as { pageCount?: number; source?: string };
      if (typeof data.pageCount === 'number' && data.pageCount > 0) {
        const result = { pageCount: data.pageCount, source: data.source || 'metadata-probe' };
        worldMetadataClientCache.set(cacheKey, result);
        return result;
      }
      return null;
    } catch {
      return null;
    } finally {
      worldMetadataInFlight.delete(cacheKey);
    }
  })();

  worldMetadataInFlight.set(cacheKey, promise);
  return promise;
}

const DIGIT_BLOCK_BASES: Array<[number, number]> = [
  [0x0966, 0x096f], // Devanagari (०-९)
  [0x0660, 0x0669], // Arabic-Indic (٠-٩)
  [0x06f0, 0x06f9], // Extended Arabic-Urdu (۰-۹)
  [0x09e6, 0x09ef], // Bengali
  [0x0a66, 0x0a6f], // Gurmukhi
  [0x0ae6, 0x0aef], // Gujarati
  [0x0be6, 0x0bef], // Tamil
  [0x0c66, 0x0c6f], // Telugu
  [0x0ce6, 0x0cef], // Kannada
  [0x0d66, 0x0d6f], // Malayalam
  [0xff10, 0xff19], // Fullwidth (０-９)
];

/**
 * Convert localized numeric numerals (Devanagari, Urdu/Arabic, Indic scripts, Fullwidth)
 * into ASCII 0-9 digits so page-number parsing works across all keyboard layouts.
 */
export function normalizeLocalizedDigits(raw: string): string {
  if (!raw) return '';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    let mapped = raw[i];
    for (let b = 0; b < DIGIT_BLOCK_BASES.length; b++) {
      const [start, end] = DIGIT_BLOCK_BASES[b];
      if (code >= start && code <= end) {
        mapped = String.fromCharCode(48 + (code - start));
        break;
      }
    }
    out += mapped;
  }
  return out;
}

export interface PageJumpResolution {
  targetPage: number;
  chapterIndex: number;
}

/**
 * Resolve user page-number input into a valid clamped page and matching chapter index.
 */
export function resolvePageJumpTarget(
  rawInput: string,
  totalPages: number,
  chapters?: Array<Pick<BookChapter, 'index' | 'startPage' | 'endPage'>>,
  options: { allowZeroClamp?: boolean } = {}
): PageJumpResolution | null {
  const normalized = normalizeLocalizedDigits(rawInput || '').trim();
  if (!normalized) return null;

  const match = normalized.match(/^[#\s\-.,]*(\d+)[\s\-.,/]*$/);
  if (!match) return null;

  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < 1 && options.allowZeroClamp === false) return null;

  const safeTotal = Math.max(1, Math.round(totalPages || 1));
  const targetPage = Math.max(1, Math.min(safeTotal, parsed));

  let chapterIndex = Math.max(0, targetPage - 1);
  if (chapters && chapters.length > 0) {
    const matchedChapter = chapters.find(
      (c) =>
        typeof c.startPage === 'number' &&
        targetPage >= c.startPage &&
        (typeof c.endPage !== 'number' || targetPage <= c.endPage)
    );
    if (matchedChapter) {
      chapterIndex = Math.max(0, Math.min(chapters.length - 1, matchedChapter.index));
    } else {
      chapterIndex = Math.max(0, Math.min(chapters.length - 1, targetPage - 1));
    }
  }

  return { targetPage, chapterIndex };
}

