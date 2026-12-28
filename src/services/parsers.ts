import * as pdfjsLib from 'pdfjs-dist';
import ePub from 'epubjs';
import JSZip from 'jszip';
import {
  cropScannerBordersToWebp,
  generateTypographicCoverSvg,
  imageBlobToCroppedWebp,
} from './coverCropper';
import {
  buildPdfDocumentParams,
  buildPdfRangeUrlParams,
  openPdfDocumentSafely,
} from './pdfConfig';
import { createNativeBookPdfWithMapping } from './nativeBookPdf';
import { hasReadablePdfParagraphs, isReadablePdfText } from './pdfLayoutEngine';
import { normalizeWorldLanguageCode } from '../data/languages';
import { yieldToMainThread } from '../utils/asyncYield';
import { createSafeId } from '../utils/id';
import { parsePlainTextInWorker } from './textWorkerClient';
import { sanitizeBookTitle } from '../utils/bookTitle';
import type { BookChapter, BookRecord } from '../types';

if (typeof window !== 'undefined') {
  (window as unknown as { JSZip: typeof JSZip }).JSZip = JSZip;
}

const HEADING_REGEX =
  /^(?:CHAPTER|PART|BOOK|SECTION|अध्याय|भाग|खंड)\s+(?:[0-9]+|[IVXLC]+|एक|दो|तीन|चार|पाँच)[^\n]{0,80}$/gim;

export type ParseProgressCallback = (stage: string, percent: number) => void;

export function detectTextLanguage(sample: string): string {
  const clean = sample.slice(0, 4000);
  if (!clean) return 'en';
  const count = (re: RegExp) => (clean.match(re) || []).length;
  const devanagari = count(/[\u0900-\u097F]/g);
  const bengali = count(/[\u0980-\u09FF]/g);
  const arabicScript = count(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  const tamil = count(/[\u0B80-\u0BFF]/g);
  const telugu = count(/[\u0C00-\u0C7F]/g);
  const gujarati = count(/[\u0A80-\u0AFF]/g);
  const gurmukhi = count(/[\u0A00-\u0A7F]/g);
  const kannada = count(/[\u0C80-\u0CFF]/g);
  const malayalam = count(/[\u0D00-\u0D7F]/g);
  const odia = count(/[\u0B00-\u0B7F]/g);
  const sinhala = count(/[\u0D80-\u0DFF]/g);
  const cyrillic = count(/[\u0400-\u04FF]/g);
  const greek = count(/[\u0370-\u03FF]/g);
  const hebrew = count(/[\u0590-\u05FF]/g);
  const kana = count(/[\u3040-\u30FF]/g);
  const hangul = count(/[\uAC00-\uD7AF\u1100-\u11FF]/g);
  const cjk = count(/[\u4E00-\u9FFF]/g);
  const thai = count(/[\u0E00-\u0E7F]/g);
  const khmer = count(/[\u1780-\u17FF]/g);
  const myanmar = count(/[\u1000-\u109F]/g);
  const georgian = count(/[\u10A0-\u10FF]/g);
  const armenian = count(/[\u0530-\u058F]/g);
  const ethiopic = count(/[\u1200-\u137F]/g);

  const total = Math.max(1, clean.replace(/\s+/g, '').length);
  if (devanagari / total > 0.12) return 'hi';
  if (bengali / total > 0.12) return 'bn';
  if (arabicScript / total > 0.12) {
    const urduMarkers = count(/[\u0679\u0688\u0691\u06BA\u06C1\u06D2\u06BE\u06AF\u0686\u067E\u0698]/g);
    const urduWords = count(/(?:^|\s)(?:کے|کی|کا|کو|میں|ہے|ہیں|نہیں|اور|سے|پر)(?=\s|$)/g);
    if (urduMarkers >= 2 || urduWords >= 2) return 'ur';

    const persianMarkers = count(/(?:^|\s)(?:است|در|را|به|از|این|می‌|شد|با)(?=\s|$)/g);
    if (persianMarkers >= 2) return 'fa';

    return 'ar';
  }
  if (tamil / total > 0.12) return 'ta';
  if (telugu / total > 0.12) return 'te';
  if (gujarati / total > 0.12) return 'gu';
  if (gurmukhi / total > 0.12) return 'pa';
  if (kannada / total > 0.12) return 'kn';
  if (malayalam / total > 0.12) return 'ml';
  if (odia / total > 0.12) return 'or';
  if (sinhala / total > 0.12) return 'si';
  if (cyrillic / total > 0.12) return 'ru';
  if (greek / total > 0.12) return 'el';
  if (hebrew / total > 0.12) return 'he';
  if (kana / total > 0.08) return 'ja';
  if (hangul / total > 0.12) return 'ko';
  if (cjk / total > 0.12) return 'zh-CN';
  if (thai / total > 0.12) return 'th';
  if (khmer / total > 0.12) return 'km';
  if (myanmar / total > 0.12) return 'my';
  if (georgian / total > 0.12) return 'ka';
  if (armenian / total > 0.12) return 'hy';
  if (ethiopic / total > 0.12) return 'am';
  return 'en';
}

const STRUCTURAL_LINE_RE = /^\s*(?:[-*•▪▸‣]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+/;

export function splitIntoParagraphs(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const out: string[] = [];

  for (const rawBlock of blocks) {
    const rawLines = rawBlock
      .split('\n')
      .map((l) => l.replace(/\t/g, '  ').replace(/ {3,}/g, '  ').trimEnd())
      .filter((l) => l.trim().length > 0);
    if (rawLines.length === 0) continue;

    if (rawLines.length === 1) {
      out.push(rawLines[0].trim());
      continue;
    }

    // Check if lines represent structured formatting (lists, verses, short headings, indented blocks)
    const hasStructuredLines = rawLines.some(
      (l, idx) =>
        STRUCTURAL_LINE_RE.test(l) ||
        /^\s{2,}\S/.test(l) ||
        (l.trim().length < 58 && idx < rawLines.length - 1 && !/[,;:\-]$/.test(l.trim()))
    );

    if (hasStructuredLines) {
      out.push(rawLines.map((l) => l.trimEnd()).join('\n').trim());
    } else {
      out.push(rawLines.map((l) => l.trim()).join(' '));
    }
  }

  return out.filter(Boolean);
}

function countWords(paragraphs: string[]): number {
  let count = 0;
  for (const p of paragraphs) {
    const tokens = p.trim().split(/\s+/);
    if (tokens[0] !== '') count += tokens.length;
  }
  return count;
}

/**
 * Tier 2 + Tier 3 Chapter Extraction from raw plain text:
 * - Tier 2: English + Devanagari heading regex detection
 * - Tier 3: Clean 2,500-word paragraph-boundary segments
 */
export function extractChaptersFromPlainText(rawText: string): BookChapter[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const headingIndices: { lineIndex: number; title: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 90) continue;
    HEADING_REGEX.lastIndex = 0;
    if (HEADING_REGEX.test(trimmed)) {
      headingIndices.push({ lineIndex: i, title: trimmed });
    }
  }

  // Tier 2: Regex headings found (require at least 2 headings or 1 meaningful heading with body)
  if (headingIndices.length >= 2) {
    const chapters: BookChapter[] = [];

    // Capture front matter before first heading if substantial
    if (headingIndices[0].lineIndex > 0) {
      const prefaceText = lines.slice(0, headingIndices[0].lineIndex).join('\n');
      const prefaceParas = splitIntoParagraphs(prefaceText);
      if (countWords(prefaceParas) > 40) {
        chapters.push({
          index: chapters.length,
          title: 'Front Matter & Preface',
          paragraphs: prefaceParas,
          wordCount: countWords(prefaceParas),
        });
      }
    }

    for (let i = 0; i < headingIndices.length; i++) {
      const start = headingIndices[i].lineIndex + 1;
      const end = i + 1 < headingIndices.length ? headingIndices[i + 1].lineIndex : lines.length;
      const bodyText = lines.slice(start, end).join('\n');
      const paragraphs = splitIntoParagraphs(bodyText);
      if (paragraphs.length === 0) continue;

      chapters.push({
        index: chapters.length,
        title: headingIndices[i].title,
        paragraphs,
        wordCount: countWords(paragraphs),
      });
    }

    if (chapters.length >= 1) {
      return chapters;
    }
  }

  // Tier 3: Clean 2,500-word paragraph-boundary segments
  const allParagraphs = splitIntoParagraphs(normalized);
  if (allParagraphs.length === 0) {
    return [
      {
        index: 0,
        title: 'Part 1',
        paragraphs: ['No readable text was found in this document.'],
        wordCount: 9,
      },
    ];
  }

  const chapters: BookChapter[] = [];
  let bucket: string[] = [];
  let bucketWords = 0;
  const TARGET_WORDS = 2500;

  for (const para of allParagraphs) {
    const w = para.split(/\s+/).filter(Boolean).length;
    if (bucket.length > 0 && bucketWords + w > TARGET_WORDS && bucketWords >= 1200) {
      chapters.push({
        index: chapters.length,
        title: `Part ${chapters.length + 1}`,
        paragraphs: bucket,
        wordCount: bucketWords,
      });
      bucket = [];
      bucketWords = 0;
    }
    bucket.push(para);
    bucketWords += w;
  }

  if (bucket.length > 0) {
    chapters.push({
      index: chapters.length,
      title: `Part ${chapters.length + 1}`,
      paragraphs: bucket,
      wordCount: bucketWords,
    });
  }

  return chapters;
}

function cleanFileTitle(fileName: string): string {
  return sanitizeBookTitle(fileName.replace(/[-]+/g, ' '));
}

export function readTxtWithFileReader(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Failed to read TXT file'));
    reader.readAsText(file, 'utf-8');
  });
}

export interface VerifiedPdfResult {
  pdfBlob: Blob;
  buffer: ArrayBuffer;
  numPages: number;
  byteLength: number;
}

/**
 * Verifies complete PDF download & structural integrity before saving or rendering:
 * - Rejects 0-byte or truncated buffers
 * - Validates %PDF- header and PDF trailer structure
 * - Confirms PDF.js parses the document with >= 1 readable page without detaching caller buffer
 */
export async function verifyPdfIntegrity(
  input: ArrayBuffer | Blob,
  onProgress?: ParseProgressCallback
): Promise<VerifiedPdfResult> {
  const blobInput = typeof Blob !== 'undefined' && input instanceof Blob ? input : null;
  const bufferInput = blobInput ? null : (input as ArrayBuffer);
  const byteLength = blobInput ? blobInput.size : bufferInput!.byteLength;
  if (byteLength === 0) {
    throw new Error('PDF file is empty (0 bytes).');
  }
  if (byteLength < 64) {
    throw new Error(`Downloaded PDF is incomplete (${byteLength} bytes).`);
  }

  const LARGE_PDF_THRESHOLD = 100 * 1024 * 1024;
  const headText = blobInput
    ? await blobInput.slice(0, 1024).text()
    : new TextDecoder('ascii').decode(bufferInput!.slice(0, 1024));
  if (!headText.includes('%PDF-')) {
    throw new Error('Downloaded file does not contain a valid PDF header (%PDF-).');
  }

  onProgress?.('Verifying PDF integrity…', 60);
  const verifiedBlob = blobInput ? blobInput : new Blob([bufferInput!], { type: 'application/pdf' });
  if (verifiedBlob.size === 0) {
    throw new Error('PDF blob allocation resulted in 0 bytes.');
  }

  // For massive PDFs (>100 MB), verify structure and parse via Blob object URL range loading
  // or header/trailer slice inspection so we never duplicate hundreds of megabytes in JS heap.
  if (byteLength > LARGE_PDF_THRESHOLD) {
    const tailSliceStart = Math.max(0, byteLength - 65536);
    const tailText = blobInput
      ? await blobInput.slice(tailSliceStart, byteLength).text()
      : new TextDecoder('latin1').decode(bufferInput!.slice(tailSliceStart, byteLength));
    if (!tailText.includes('%%EOF') && !tailText.includes('startxref')) {
      throw new Error('Downloaded large PDF appears truncated (missing trailer/EOF marker).');
    }

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objectUrl = URL.createObjectURL(verifiedBlob);
      let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
      try {
        pdfDoc = await openPdfDocumentSafely(() => buildPdfRangeUrlParams(objectUrl));
        const numPages = pdfDoc.numPages;
        if (!numPages || numPages < 1) {
          throw new Error('PDF document contains zero pages.');
        }
        await pdfDoc.getPage(1);
        return {
          pdfBlob: verifiedBlob,
          buffer: bufferInput || new ArrayBuffer(0),
          numPages,
          byteLength,
        };
      } finally {
        URL.revokeObjectURL(objectUrl);
        try {
          await (pdfDoc as unknown as { destroy?: () => Promise<void> } | null)?.destroy?.();
        } catch {
          // ignore
        }
      }
    }

    return {
      pdfBlob: verifiedBlob,
      buffer: bufferInput || new ArrayBuffer(0),
      numPages: 1,
      byteLength,
    };
  }

  const rawBuffer = blobInput ? await blobInput.arrayBuffer() : bufferInput!;
  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
  try {
    pdfDoc = await openPdfDocumentSafely(() =>
      buildPdfDocumentParams(new Uint8Array(rawBuffer.slice(0)))
    );
    const numPages = pdfDoc.numPages;
    if (!numPages || numPages < 1) {
      throw new Error('PDF document contains zero pages.');
    }
    await pdfDoc.getPage(1);
    return {
      pdfBlob: verifiedBlob,
      buffer: rawBuffer,
      numPages,
      byteLength: rawBuffer.byteLength,
    };
  } finally {
    try {
      await (pdfDoc as unknown as { destroy?: () => Promise<void> } | null)?.destroy?.();
    } catch {
      // ignore
    }
  }
}

export function ensureBookHasOriginalPdf(book: BookRecord): BookRecord {
  if (book.rawPdfBlob && book.rawPdfBlob.size >= 64) {
    return book.totalPages && book.totalPages > 0
      ? book
      : {
          ...book,
          totalPages: Math.max(book.pageParagraphs?.length || 0, book.chapters.length, 1),
          metadataStatus: book.metadataStatus || 'estimated',
        };
  }
  const pkg = createNativeBookPdfWithMapping(book.title, book.author, book.chapters);
  return {
    ...book,
    rawPdfBlob: pkg.pdfBlob,
    totalPages: pkg.totalPages,
    metadataStatus: 'complete',
    pageCountSource: 'pdf-synthesizer',
    pageParagraphs: pkg.pageParagraphs,
    chapters: book.chapters.map((ch, idx) => ({
      ...ch,
      startPage: pkg.chapterRanges[idx]?.startPage ?? ch.startPage,
      endPage: pkg.chapterRanges[idx]?.endPage ?? ch.endPage,
    })),
  };
}

export async function parseTxtBook(
  file: File,
  metaOverrides?: Partial<Pick<BookRecord, 'title' | 'author' | 'category' | 'language' | 'sourceUrl'>>,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  onProgress?.('Reading text file...', 25);
  const raw = await readTxtWithFileReader(file);
  onProgress?.('Extracting chapters in background worker...', 65);

  const workerParsed = await parsePlainTextInWorker(
    raw,
    extractChaptersFromPlainText,
    detectTextLanguage
  );
  const chapters = workerParsed.chapters;
  const title = sanitizeBookTitle(metaOverrides?.title || '') || cleanFileTitle(file.name) || 'Untitled Text';
  const author = metaOverrides?.author || 'Imported Document';
  const category = metaOverrides?.category || 'Library Import';
  const language = metaOverrides?.language || workerParsed.language || 'en';
  const totalWords = chapters.reduce((acc, ch) => acc + ch.wordCount, 0);

  onProgress?.('Finalizing PDF book...', 100);
  return ensureBookHasOriginalPdf({
    id: createSafeId('book'),
    title,
    author,
    language,
    category,
    format: 'txt',
    coverSvgDataUrl: generateTypographicCoverSvg(title, author, category),
    chapters,
    totalWords,
    sourceUrl: metaOverrides?.sourceUrl,
    createdAt: Date.now(),
  });
}

interface PdfPageText {
  pageIndex: number;
  text: string;
}

function reconstructPdfPageText(
  items: Array<{ str?: string; hasEOL?: boolean; transform?: number[]; width?: number }>
): string {
  const positioned = items
    .filter((it) => typeof it.str === 'string' && it.str.length > 0 && Array.isArray(it.transform))
    .map((it) => ({
      str: it.str as string,
      x: it.transform![4] || 0,
      y: it.transform![5] || 0,
      w: it.width || 0,
    }));

  if (positioned.length === 0) return '';

  // Estimate baseline left margin (15th percentile of x)
  const sortedX = [...positioned].map((p) => p.x).sort((a, b) => a - b);
  const marginX = sortedX[Math.floor(sortedX.length * 0.12)] || 0;

  // Group into visual horizontal rows (Y descending in PDF coordinate space)
  positioned.sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));

  const rows: Array<{ y: number; items: typeof positioned }> = [];
  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow.y - item.y) <= 4.5) {
      lastRow.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  const lines: string[] = [];
  let prevRowY: number | null = null;

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    if (prevRowY !== null && prevRowY - row.y > 15) {
      lines.push('');
    }

    let lineStr = '';
    let prevEndX: number | null = null;
    for (const part of row.items) {
      if (prevEndX !== null) {
        const gap = part.x - prevEndX;
        if (gap > 56) {
          // Large column gap — separate columns cleanly instead of mashing together
          lineStr += '   ';
        } else if (gap > 1.8 && !lineStr.endsWith(' ') && !part.str.startsWith(' ')) {
          lineStr += ' ';
        }
      } else if (part.x - marginX > 14) {
        lineStr += '  ';
      }
      lineStr += part.str;
      prevEndX = part.x + Math.max(part.w, part.str.length * 3.5);
    }

    const cleaned = lineStr.trimEnd();
    if (cleaned.trim()) {
      lines.push(cleaned);
    }
    prevRowY = row.y;
  }

  return lines.join('\n');
}

export async function parsePdfBook(
  fileOrBuffer: File | ArrayBuffer,
  fileName: string,
  metaOverrides?: Partial<Pick<BookRecord, 'title' | 'author' | 'category' | 'language' | 'sourceUrl'>>,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  onProgress?.('Verifying PDF file...', 5);
  const rawBuffer = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
  if (rawBuffer.byteLength < 64) {
    throw new Error('PDF file is empty (0 bytes) or corrupted.');
  }
  const intactBuffer = rawBuffer.slice(0);
  const pdf = await openPdfDocumentSafely(() =>
    buildPdfDocumentParams(new Uint8Array(intactBuffer.slice(0)))
  );

  let title = sanitizeBookTitle(metaOverrides?.title || '') || cleanFileTitle(fileName) || 'Untitled PDF';
  let author = metaOverrides?.author || 'PDF Document';
  const category = metaOverrides?.category || 'Library Import';

  try {
    const meta = await pdf.getMetadata();
    const info = meta?.info as Record<string, unknown> | undefined;
    if (!metaOverrides?.title && typeof info?.Title === 'string' && info.Title.trim().length > 1) {
      const sanitizedMetaTitle = sanitizeBookTitle(info.Title);
      if (sanitizedMetaTitle.length > 1) {
        title = sanitizedMetaTitle;
      }
    }
    if (!metaOverrides?.author && typeof info?.Author === 'string' && info.Author.trim().length > 1) {
      author = info.Author.trim();
    }
  } catch {
    // Metadata optional
  }

  // Render Page 1 onto off-screen canvas at 1.5x scale & crop scanner borders -> WebP
  onProgress?.('Extracting & cropping cover...', 15);
  let coverBlob: Blob | undefined;
  try {
    const firstPage = await pdf.getPage(1);
    const viewport = firstPage.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await firstPage.render({ canvasContext: ctx, viewport, canvas }).promise;
      coverBlob = await cropScannerBordersToWebp(canvas);
    }
  } catch {
    coverBlob = undefined;
  }

  // Extract pages incrementally without blocking UI thread
  const numPages = pdf.numPages;
  const pageTexts: PdfPageText[] = [];
  for (let p = 1; p <= numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const text = reconstructPdfPageText(
      content.items as Array<{ str?: string; hasEOL?: boolean; transform?: number[] }>
    );
    pageTexts.push({ pageIndex: p - 1, text });

    if (p % 8 === 0 || p === numPages) {
      const pct = 20 + Math.round((p / numPages) * 65);
      onProgress?.(`Parsing page ${p} of ${numPages}...`, pct);
      await yieldToMainThread({ timeoutMs: 24 });
    }
  }

  // Tier 1: Native PDF outline bookmarks
  onProgress?.('Structuring chapters...', 90);
  let chapters: BookChapter[] = [];
  try {
    const outline = await pdf.getOutline();
    if (outline && outline.length >= 2) {
      const resolved: { title: string; pageIndex: number }[] = [];
      for (const item of outline) {
        if (!item.title) continue;
        let dest = item.dest;
        if (typeof dest === 'string') {
          dest = await pdf.getDestination(dest);
        }
        if (Array.isArray(dest) && dest[0]) {
          try {
            const pageIndex = await pdf.getPageIndex(dest[0] as Parameters<typeof pdf.getPageIndex>[0]);
            resolved.push({ title: item.title.trim(), pageIndex });
          } catch {
            // Skip invalid dest
          }
        }
      }

      resolved.sort((a, b) => a.pageIndex - b.pageIndex);
      // Deduplicate same-page entries
      const unique: { title: string; pageIndex: number }[] = [];
      for (const entry of resolved) {
        if (unique.length === 0 || unique[unique.length - 1].pageIndex < entry.pageIndex) {
          unique.push(entry);
        }
      }

      if (unique.length >= 2) {
        for (let i = 0; i < unique.length; i++) {
          const startPage = unique[i].pageIndex;
          const endPage = i + 1 < unique.length ? unique[i + 1].pageIndex : numPages;
          const combined = pageTexts
            .slice(startPage, Math.max(startPage + 1, endPage))
            .map((pt) => pt.text)
            .join('\n\n');
          const paragraphs = splitIntoParagraphs(combined);
          if (paragraphs.length > 0) {
            chapters.push({
              index: chapters.length,
              title: unique[i].title,
              paragraphs,
              wordCount: countWords(paragraphs),
              startPage: startPage + 1,
              endPage: Math.max(startPage + 1, endPage),
            });
          }
        }
      }
    }
  } catch {
    chapters = [];
  }

  // Tier 2 & 3 fallback
  const fullText = pageTexts.map((pt) => pt.text).join('\n\n');
  if (chapters.length === 0) {
    chapters = extractChaptersFromPlainText(fullText);
    const totalChWords = Math.max(1, chapters.reduce((acc, c) => acc + c.wordCount, 0));
    let runningWords = 0;
    chapters = chapters.map((ch) => {
      const startFrac = runningWords / totalChWords;
      runningWords += ch.wordCount;
      const endFrac = runningWords / totalChWords;
      const startPage = Math.max(1, Math.min(numPages, Math.floor(startFrac * numPages) + 1));
      const endPage = Math.max(startPage, Math.min(numPages, Math.ceil(endFrac * numPages)));
      return { ...ch, startPage, endPage };
    });
  }

  const readableFullText = isReadablePdfText(fullText);
  const language =
    metaOverrides?.language ||
    (readableFullText && fullText.replace(/\s+/g, '').length >= 20
      ? detectTextLanguage(fullText)
      : 'auto');
  const totalWords = chapters.reduce((acc, ch) => acc + ch.wordCount, 0);
  const rawPdfBlob = new Blob([intactBuffer], { type: 'application/pdf' });
  if (rawPdfBlob.size === 0) {
    throw new Error('Failed to preserve non-empty PDF content.');
  }
  const pageParagraphs = pageTexts.map((pt) => {
    const paras = splitIntoParagraphs(pt.text);
    if (paras.length === 0 || !hasReadablePdfParagraphs(paras)) return [''];
    return paras;
  });

  onProgress?.('Complete', 100);
  return {
    id: createSafeId('book'),
    title,
    author,
    language,
    category,
    format: 'pdf',
    coverBlob,
    coverSvgDataUrl: generateTypographicCoverSvg(title, author, category),
    rawPdfBlob,
    totalPages: numPages,
    metadataStatus: 'complete',
    pageCountSource: 'pdfjs',
    pageParagraphs,
    chapters,
    totalWords,
    sourceUrl: metaOverrides?.sourceUrl,
    createdAt: Date.now(),
  };
}

/**
 * Direct Original Print PDF loader (Without OCR):
 * Opens scanned or printed PDFs instantaneously by preserving rawPdfBlob & native outline
 * without scanning every page for text or triggering OCR.
 */
export async function parsePdfBookDirectNoOcr(
  fileOrBuffer: File | ArrayBuffer,
  fileName: string,
  metaOverrides?: Partial<Pick<BookRecord, 'title' | 'author' | 'category' | 'language' | 'sourceUrl'>> & {
    fastOpen?: boolean;
  },
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  onProgress?.('Opening PDF engine…', 58);
  const rawPdfBlob =
    fileOrBuffer instanceof Blob
      ? fileOrBuffer
      : new Blob([fileOrBuffer], { type: 'application/pdf' });
  if (rawPdfBlob.size < 64) {
    throw new Error('Original PDF file is empty (0 bytes) or incomplete.');
  }

  const rawBuffer =
    fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
  if (rawBuffer.byteLength < 64) {
    throw new Error('Original PDF file is empty (0 bytes) or incomplete.');
  }
  const headerSlice = new TextDecoder('ascii').decode(rawBuffer.slice(0, 1024));
  if (!headerSlice.includes('%PDF-')) {
    throw new Error('Downloaded file does not contain a valid PDF header (%PDF-).');
  }

  // Zero-copy Uint8Array on primary pass; re-hydrates from Blob only if worker detaches rawBuffer
  const pdf = await openPdfDocumentSafely(async () => {
    const activeBuf = rawBuffer.byteLength > 0 ? rawBuffer : await rawPdfBlob.arrayBuffer();
    return buildPdfDocumentParams(new Uint8Array(activeBuf));
  });

  let title = sanitizeBookTitle(metaOverrides?.title || '') || cleanFileTitle(fileName) || 'Untitled Print Book';
  let author = metaOverrides?.author || 'Original Print Edition';
  const category = metaOverrides?.category || 'Original Print';

  onProgress?.('Indexing pages & chapters…', 74);

  const [metaResult, outlineResult] = await Promise.all([
    !metaOverrides?.title || !metaOverrides?.author
      ? pdf.getMetadata().catch(() => null)
      : Promise.resolve(null),
    pdf.getOutline().catch(() => null),
  ]);

  if (metaResult) {
    const info = metaResult?.info as Record<string, unknown> | undefined;
    if (!metaOverrides?.title && typeof info?.Title === 'string' && info.Title.trim().length > 1) {
      const sanitizedMetaTitle = sanitizeBookTitle(info.Title);
      if (sanitizedMetaTitle.length > 1) {
        title = sanitizedMetaTitle;
      }
    }
    if (!metaOverrides?.author && typeof info?.Author === 'string' && info.Author.trim().length > 1) {
      author = info.Author.trim();
    }
  }

  let detectedLanguage = metaOverrides?.language
    ? normalizeWorldLanguageCode(metaOverrides.language)
    : 'auto';

  let coverBlob: Blob | undefined;
  const shouldSkipCoverRender = Boolean(metaOverrides?.fastOpen);
  const needLangProbe = detectedLanguage === 'auto';

  if (!shouldSkipCoverRender || needLangProbe) {
    try {
      const firstPage = await pdf.getPage(1);
      if (needLangProbe) {
        try {
          const textContent = await firstPage.getTextContent();
          const sample = (textContent.items as Array<{ str?: string }>)
            .map((it) => it.str || '')
            .join(' ')
            .trim();
          if (sample.length >= 24 && isReadablePdfText(sample)) {
            detectedLanguage = detectTextLanguage(sample);
          }
        } catch {
          // Text extraction optional for scanned PDFs
        }
      }
      if (!shouldSkipCoverRender) {
        onProgress?.('Rendering cover preview…', 82);
        const viewport = firstPage.getViewport({ scale: 1.15 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await firstPage.render({ canvasContext: ctx, viewport, canvas }).promise;
          coverBlob = await cropScannerBordersToWebp(canvas);
        }
      }
    } catch {
      coverBlob = undefined;
    }
  }

  const numPages = pdf.numPages;
  onProgress?.('Finalizing chapters…', 90);

  let chapters: BookChapter[] = [];
  try {
    if (outlineResult && outlineResult.length >= 2) {
      const resolved = (
        await Promise.all(
          outlineResult.slice(0, 120).map(async (item) => {
            if (!item.title) return null;
            let dest = item.dest;
            if (typeof dest === 'string') {
              dest = await pdf.getDestination(dest).catch(() => null);
            }
            if (Array.isArray(dest) && dest[0]) {
              try {
                const pageIndex = await pdf.getPageIndex(dest[0] as Parameters<typeof pdf.getPageIndex>[0]);
                return { title: item.title.trim(), pageIndex };
              } catch {
                return null;
              }
            }
            return null;
          })
        )
      ).filter((entry): entry is { title: string; pageIndex: number } => Boolean(entry));

      resolved.sort((a, b) => a.pageIndex - b.pageIndex);
      const unique: { title: string; pageIndex: number }[] = [];
      for (const entry of resolved) {
        if (unique.length === 0 || unique[unique.length - 1].pageIndex < entry.pageIndex) {
          unique.push(entry);
        }
      }
      if (unique.length >= 2) {
        chapters = unique.map((entry, idx) => {
          const startPage = entry.pageIndex + 1;
          const endPage = idx + 1 < unique.length ? Math.max(startPage, unique[idx + 1].pageIndex) : numPages;
          return {
            index: idx,
            title: entry.title,
            paragraphs: [
              `Direct Original Print section (Pages ${startPage}–${endPage}). Open Original Print view to read pages without OCR.`,
            ],
            wordCount: 16,
            startPage,
            endPage,
          };
        });
      }
    }
  } catch {
    chapters = [];
  }

  if (chapters.length === 0) {
    const sectionSize = numPages > 60 ? 25 : 15;
    for (let start = 1; start <= numPages; start += sectionSize) {
      const end = Math.min(numPages, start + sectionSize - 1);
      chapters.push({
        index: chapters.length,
        title: `Original Print Pages ${start}–${end}`,
        paragraphs: [
          `Original Print PDF pages ${start} to ${end} loaded directly without OCR.`,
        ],
        wordCount: 12,
        startPage: start,
        endPage: end,
      });
    }
  }

  try {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  } catch {
    // ignore
  }

  if (rawPdfBlob.size === 0) {
    throw new Error('Original PDF integrity check failed (0 bytes).');
  }
  onProgress?.('Ready (Without OCR)', 100);
  return {
    id: createSafeId('book'),
    title,
    author,
    language: detectedLanguage,
    category,
    format: 'pdf',
    coverBlob,
    coverSvgDataUrl: generateTypographicCoverSvg(title, author, category),
    rawPdfBlob,
    directPrintNoOcr: true,
    totalPages: numPages,
    metadataStatus: 'complete',
    pageCountSource: 'pdfjs',
    chapters,
    totalWords: chapters.reduce((acc, ch) => acc + ch.wordCount, 0),
    sourceUrl: metaOverrides?.sourceUrl,
    createdAt: Date.now(),
  };
}

function extractParagraphsFromHtml(htmlString: string): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');
  doc.querySelectorAll('script, style, nav, svg').forEach((el) => el.remove());

  // Preserve <br> line breaks inside paragraphs and verses
  doc.querySelectorAll('br').forEach((br) => {
    br.replaceWith('\n');
  });

  const blocks = doc.querySelectorAll('h1, h2, h3, h4, p, blockquote, li, pre');
  const paragraphs: string[] = [];

  blocks.forEach((el) => {
    if (el.tagName !== 'LI' && el.closest('li')) return;
    const raw = (el.textContent || '').replace(/\r\n/g, '\n');
    const lines = raw
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    let text = lines.join('\n');
    if (el.tagName === 'LI' && !STRUCTURAL_LINE_RE.test(text)) {
      const parentOl = el.closest('ol');
      if (parentOl) {
        const siblings = Array.from(parentOl.children).filter((c) => c.tagName === 'LI');
        const idx = siblings.indexOf(el) + 1;
        text = `${idx}. ${text}`;
      } else {
        text = `• ${text}`;
      }
    }
    paragraphs.push(text);
  });

  if (paragraphs.length === 0 && doc.body) {
    return splitIntoParagraphs(doc.body.textContent || '');
  }
  return paragraphs;
}

export async function parseEpubBook(
  fileOrBuffer: File | ArrayBuffer,
  fileName: string,
  metaOverrides?: Partial<Pick<BookRecord, 'title' | 'author' | 'category' | 'language' | 'sourceUrl'>>,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  onProgress?.('Opening EPUB archive...', 10);
  const buffer = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();

  const book = ePub(buffer);
  await book.ready;

  const metadata = await book.loaded.metadata;
  const navigation = await book.loaded.navigation;
  const spine = await book.loaded.spine;

  const title =
    sanitizeBookTitle(metaOverrides?.title || '') ||
    sanitizeBookTitle(metadata?.title || '') ||
    cleanFileTitle(fileName) ||
    'Untitled EPUB';
  const author = metaOverrides?.author || metadata?.creator?.trim() || 'EPUB Author';
  const category = metaOverrides?.category || 'Library Import';

  // Extract cover image via epubjs coverUrl or JSZip fallback
  onProgress?.('Extracting cover artwork...', 22);
  let coverBlob: Blob | undefined;
  try {
    const coverHref = await book.coverUrl();
    if (coverHref) {
      const resp = await fetch(coverHref);
      if (resp.ok) {
        const rawBlob = await resp.blob();
        coverBlob = await imageBlobToCroppedWebp(rawBlob);
      }
    }
  } catch {
    coverBlob = undefined;
  }

  // Fallback cover scan inside JSZip if epubjs coverUrl returned empty
  const zip = await JSZip.loadAsync(buffer);
  if (!coverBlob) {
    try {
      const coverEntryName = Object.keys(zip.files).find((name) =>
        /cover.*\.(jpe?g|png|webp)$/i.test(name)
      );
      if (coverEntryName) {
        const rawBlob = await zip.files[coverEntryName].async('blob');
        coverBlob = await imageBlobToCroppedWebp(rawBlob);
      }
    } catch {
      coverBlob = undefined;
    }
  }

  // Build map of TOC href -> label
  const tocMap = new Map<string, string>();
  const flattenToc = (items: Array<{ href?: string; label?: string; subitems?: unknown[] }>) => {
    for (const item of items) {
      if (item.href && item.label) {
        const cleanHref = item.href.split('#')[0].replace(/^\.\//, '');
        if (!tocMap.has(cleanHref)) {
          tocMap.set(cleanHref, item.label.trim());
        }
      }
      if (Array.isArray(item.subitems)) {
        flattenToc(item.subitems as Array<{ href?: string; label?: string; subitems?: unknown[] }>);
      }
    }
  };
  if (navigation?.toc) {
    flattenToc(navigation.toc as Array<{ href?: string; label?: string; subitems?: unknown[] }>);
  }

  // Extract spine chapters using epubjs archive/section loader with JSZip fallback
  const spineItems = ((spine as unknown as { spineItems?: Array<{ href: string; canonical?: string; load?: (r: unknown) => Promise<Document> }> })?.spineItems || []);
  const chapters: BookChapter[] = [];
  const allRawTextChunks: string[] = [];

  for (let i = 0; i < spineItems.length; i++) {
    const item = spineItems[i];
    const pct = 30 + Math.round(((i + 1) / Math.max(1, spineItems.length)) * 60);
    onProgress?.(`Reading spine ${i + 1} of ${spineItems.length}...`, pct);
    if (i > 0 && i % 4 === 0) {
      await yieldToMainThread({ timeoutMs: 24 });
    }

    let paragraphs: string[] = [];
    try {
      // Try reading directly from zip using href suffix match
      const cleanHref = (item.canonical || item.href || '').split('#')[0].replace(/^\/+/, '');
      const zipKey =
        Object.keys(zip.files).find((k) => k === cleanHref || k.endsWith('/' + cleanHref) || k.endsWith(cleanHref)) ||
        '';
      if (zipKey && !zip.files[zipKey].dir) {
        const htmlText = await zip.files[zipKey].async('string');
        paragraphs = extractParagraphsFromHtml(htmlText);
      } else if (typeof book.load === 'function') {
        const doc = await book.load(item.href);
        if (doc && typeof doc === 'object' && 'body' in doc) {
          paragraphs = extractParagraphsFromHtml((doc as Document).documentElement.outerHTML);
        }
      }
    } catch {
      paragraphs = [];
    }

    const wc = countWords(paragraphs);
    if (wc < 12) continue;

    allRawTextChunks.push(paragraphs.join('\n\n'));

    const cleanKey = item.href.split('#')[0].replace(/^\.\//, '');
    let tocTitle = tocMap.get(cleanKey);
    if (!tocTitle) {
      // Check suffix match
      for (const [k, v] of tocMap.entries()) {
        if (cleanKey.endsWith(k) || k.endsWith(cleanKey)) {
          tocTitle = v;
          break;
        }
      }
    }

    chapters.push({
      index: chapters.length,
      title: tocTitle || (paragraphs[0].length < 75 ? paragraphs[0] : `Chapter ${chapters.length + 1}`),
      paragraphs,
      wordCount: wc,
    });
  }

  let finalChapters = chapters;
  const fullText = allRawTextChunks.join('\n\n');
  if (finalChapters.length === 0) {
    finalChapters = extractChaptersFromPlainText(fullText);
  }

  try {
    book.destroy();
  } catch {
    // Ignore cleanup errors
  }

  const language = metaOverrides?.language
    ? normalizeWorldLanguageCode(metaOverrides.language)
    : metadata?.language
    ? normalizeWorldLanguageCode(metadata.language)
    : detectTextLanguage(fullText);
  const totalWords = finalChapters.reduce((acc, ch) => acc + ch.wordCount, 0);

  onProgress?.('Complete', 100);
  return ensureBookHasOriginalPdf({
    id: createSafeId('book'),
    title,
    author,
    language,
    category,
    format: 'epub',
    coverBlob,
    coverSvgDataUrl: generateTypographicCoverSvg(title, author, category),
    chapters: finalChapters,
    totalWords,
    sourceUrl: metaOverrides?.sourceUrl,
    createdAt: Date.now(),
  });
}

export async function parseUploadedFile(
  file: File,
  onProgress?: ParseProgressCallback
): Promise<BookRecord> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) {
    return parsePdfBookDirectNoOcr(file, file.name, undefined, onProgress);
  }
  if (lower.endsWith('.epub')) {
    return parseEpubBook(file, file.name, undefined, onProgress);
  }
  if (lower.endsWith('.txt')) {
    return parseTxtBook(file, undefined, onProgress);
  }
  throw new Error('Unsupported file format. Please upload a .pdf, .epub, or .txt file.');
}
