import * as fontkitNs from '@pdf-lib/fontkit';
import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { findWorldLanguage } from '../data/languages';
import {
  ensurePdfFontsLoaded,
  type LoadedPdfFontBundle,
} from './fontManager';
import { detectTextLanguage } from './parsers';
import { buildPdfDocumentParams, openPdfDocumentSafely } from './pdfConfig';
import {
  extractPageLayoutBlocks,
  hasReadablePdfParagraphs,
  sampleBlockBackgroundRgb,
  type PdfLayoutBlock,
} from './pdfLayoutEngine';
import { recognizeScannedLayoutWithFallback } from './scannedOcr';
import { translateParagraphsAligned } from './translator';
import type { TranslationMode } from '../types';

const fontkitInstance =
  (fontkitNs as unknown as { default?: unknown }).default || fontkitNs;

export interface PdfExportSection {
  heading: string;
  paragraphs: string[];
  rtl?: boolean;
}

export function hasRtlScript(text: string): boolean {
  return /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
    text
  );
}

export function hasArabicOrUrduRange(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
    text
  );
}

export function hasUrduSpecificScript(text: string, lang?: string): boolean {
  if (lang && /^(ur|fa|ps|ks)$/i.test(lang.trim())) return true;
  return /[\u0679\u067E\u0686\u0688\u0691\u0698\u06A9\u06AF\u06BA\u06BE\u06C1\u06C3\u06CC\u06D2]/.test(
    text
  );
}

export function hasDevanagariScript(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function hasComplexShapingScript(text: string): boolean {
  // Complex scripts requiring HarfBuzz GSUB/GPOS shaping or BiDi layout:
  // Devanagari/Indic (\u0900-\u0DFF), Arabic/Urdu/RTL (\u0590-\u08FF, \uFB50-\uFEFF),
  // SE Asian (\u0E00-\u109F, \u1780-\u17FF), CJK/Hangul (\u3000-\u9FFF, \uAC00-\uD7AF)
  return /[\u0590-\u109F\u1780-\u17FF\u3000-\u9FFF\uAC00-\uD7AF\uFB50-\uFEFF]/.test(text);
}

export function buildUnicodeCanvasFont(
  weight: string | number,
  sizePx: number,
  sampleText: string,
  italic = false,
  explicitLang?: string
): string {
  const prefix = `${italic ? 'italic ' : ''}${weight} ${sizePx}px`;
  if (hasDevanagariScript(sampleText)) {
    return `${prefix} "Noto Sans Devanagari", "Noto Serif Devanagari", "Kohinoor Devanagari", "Nirmala UI", "Mangal", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0980-\u09FF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Bengali", "Kohinoor Bangla", "Nirmala UI", "Vrinda", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0B80-\u0BFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Tamil", "Tamil MN", "Nirmala UI", "Latha", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0C00-\u0C7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Telugu", "Kohinoor Telugu", "Nirmala UI", "Gautami", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0A80-\u0AFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Gujarati", "Kohinoor Gujarati", "Nirmala UI", "Shruti", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0A00-\u0A7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Gurmukhi", "Gurmukhi MN", "Nirmala UI", "Raavi", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0C80-\u0CFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Kannada", "Kannada MN", "Nirmala UI", "Tunga", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0D00-\u0D7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Malayalam", "Malayalam MN", "Nirmala UI", "Kartika", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0B00-\u0B7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Oriya", "Oriya MN", "Nirmala UI", "Kalinga", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0D80-\u0DFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Sinhala", "Nirmala UI", "Iskoola Pota", "Noto Sans", system-ui, sans-serif`;
  }
  if (hasArabicOrUrduRange(sampleText)) {
    if (hasUrduSpecificScript(sampleText, explicitLang)) {
      return `${prefix} "Noto Nastaliq Urdu", "Noto Naskh Arabic", "Jameel Noori Nastaleeq", "Noto Sans", system-ui, sans-serif`;
    }
    return `${prefix} "Noto Naskh Arabic", "Noto Nastaliq Urdu", "Geeza Pro", "Tahoma", "Noto Sans", system-ui, sans-serif`;
  }
  if (hasRtlScript(sampleText)) {
    return `${prefix} "Noto Naskh Arabic", "Noto Sans", system-ui, sans-serif`;
  }
  return `${prefix} "Noto Sans", "Source Serif 4", "Noto Sans Devanagari", "Noto Naskh Arabic", "Nirmala UI", system-ui, sans-serif`;
}

export async function ensureUnicodePdfFontsReady(
  sampleText = '',
  targetLang?: string
): Promise<LoadedPdfFontBundle> {
  return ensurePdfFontsLoaded(sampleText, targetLang);
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const hardLines = text.split('\n');
  const lines: string[] = [];

  for (const hardLine of hardLines) {
    const indentMatch = hardLine.match(/^(\s+)/);
    const indentPrefix = indentMatch ? indentMatch[1] : '';
    const words = hardLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }

    let line = indentPrefix;
    for (const word of words) {
      const test = line.trim().length > 0 ? `${line} ${word}` : `${indentPrefix}${word}`;
      if (ctx.measureText(test).width > maxWidth && line.trim().length > 0) {
        lines.push(line);
        line = `${indentPrefix}${word}`;
      } else {
        line = test;
      }

      // Break single oversized token gracefully so it never clips margins
      if (ctx.measureText(line).width > maxWidth && !line.includes(' ')) {
        let slice = '';
        for (const ch of Array.from(line)) {
          const nextSlice = slice + ch;
          if (ctx.measureText(nextSlice).width > maxWidth && slice.length > 0) {
            lines.push(slice);
            slice = ch;
          } else {
            slice = nextSlice;
          }
        }
        line = slice;
      }
    }
    if (line.trim().length > 0) lines.push(line);
  }

  return lines;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ToBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

function assemblePdfFromJpegs(
  pages: Array<{ bytes: Uint8Array; width: number; height: number }>
): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let bytePos = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    bytePos += b.length;
  };

  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    bytePos += b.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const pageObjNums: number[] = [];
  let nextObj = 3;

  const pageRecords = pages.map((p) => {
    const imgObj = nextObj++;
    const contentObj = nextObj++;
    const pageObj = nextObj++;
    pageObjNums.push(pageObj);
    return { ...p, imgObj, contentObj, pageObj };
  });

  offsets[1] = bytePos;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = bytePos;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`
  );

  for (const rec of pageRecords) {
    const ptW = 595;
    const ptH = Math.max(100, Math.round(595 * (rec.height / Math.max(1, rec.width))));

    offsets[rec.imgObj] = bytePos;
    pushStr(
      `${rec.imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${rec.width} /Height ${rec.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${rec.bytes.length} >>\nstream\n`
    );
    pushBytes(rec.bytes);
    pushStr('\nendstream\nendobj\n');

    const streamCmd = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets[rec.contentObj] = bytePos;
    pushStr(
      `${rec.contentObj} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`
    );

    offsets[rec.pageObj] = bytePos;
    pushStr(
      `${rec.pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 ${rec.imgObj} 0 R >> >> /Contents ${rec.contentObj} 0 R >>\nendobj\n`
    );
  }

  const xrefStart = bytePos;
  const totalObjs = nextObj;
  pushStr(`xref\n0 ${totalObjs}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < totalObjs; i++) {
    const off = String(offsets[i] || 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy.buffer;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}

async function assemblePdfFromJpegsWithPdfLib(
  pages: Array<{ bytes: Uint8Array; width: number; height: number }>,
  title = 'Bhasha Library Document',
  author = 'Bhasha Library'
): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(title);
  pdfDoc.setAuthor(author);
  pdfDoc.setCreator('Bhasha Library Unicode Publisher');

  for (const p of pages) {
    const jpgImage = await pdfDoc.embedJpg(p.bytes);
    const ptW = 595.28;
    const ptH = Math.max(120, Math.round(ptW * (p.height / Math.max(1, p.width))));
    const page = pdfDoc.addPage([ptW, ptH]);
    page.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: ptW,
      height: ptH,
    });
  }

  const saved = await pdfDoc.save();
  return uint8ToBlob(saved);
}

function sanitizeForSingleByteVectorFont(text: string): string {
  // Replace non-NotoSans control chars or rare symbols cleanly while preserving punctuation
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function wrapVectorLines(text: string, font: PDFFont, fontSizePt: number, maxWidthPt: number): string[] {
  const hardLines = sanitizeForSingleByteVectorFont(text).split('\n');
  const lines: string[] = [];

  for (const hardLine of hardLines) {
    const trimmed = hardLine.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/).filter(Boolean);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, fontSizePt);
      } catch {
        width = candidate.length * fontSizePt * 0.55;
      }

      if (width > maxWidthPt && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

interface CanvasBlockMetrics {
  lines: string[];
  fontString: string;
  fontSizePx: number;
  lineHeightPx: number;
  rtl: boolean;
  alignRight: boolean;
  dpr: number;
}

function measureCanvasTextBlock(
  text: string,
  contentWidthPt: number,
  fontSizePt: number,
  weight: 400 | 600 | 700,
  forceRtl: boolean,
  italic = false
): CanvasBlockMetrics {
  const dpr = 2.5;
  const fontSizePx = fontSizePt * dpr;
  const rtl = forceRtl || hasArabicOrUrduRange(text) || hasRtlScript(text);
  const isUrduNastaliq = hasUrduSpecificScript(text);
  const lineHeightFactor = isUrduNastaliq
    ? 2.1
    : hasDevanagariScript(text) || hasArabicOrUrduRange(text)
    ? 1.56
    : 1.44;
  const lineHeightPx = fontSizePx * lineHeightFactor;

  const measureCanvas = document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d')!;
  const fontString = buildUnicodeCanvasFont(weight, fontSizePx, text, italic);
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.font = fontString;

  const maxWidthPx = Math.max(40, contentWidthPt * dpr - 8);
  const lines = wrapCanvasLines(ctx, text, maxWidthPx);

  return {
    lines,
    fontString,
    fontSizePx,
    lineHeightPx,
    rtl,
    alignRight: rtl,
    dpr,
  };
}

function renderCanvasLinesChunkToPngBytes(
  lines: string[],
  metrics: CanvasBlockMetrics,
  contentWidthPt: number,
  colorHex: string,
  centerAlign = false
): { bytes: Uint8Array; widthPt: number; heightPt: number } {
  const { dpr, fontString, fontSizePx, lineHeightPx, rtl } = metrics;
  const topPadPx = Math.ceil(fontSizePx * 0.45);
  const bottomPadPx = Math.ceil(fontSizePx * 0.52);
  const canvasW = Math.max(10, Math.round(contentWidthPt * dpr));
  const canvasH = Math.max(
    Math.ceil(lineHeightPx + topPadPx),
    Math.ceil(topPadPx + lines.length * lineHeightPx + bottomPadPx)
  );

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.direction = centerAlign ? 'ltr' : rtl ? 'rtl' : 'ltr';
  ctx.textAlign = centerAlign ? 'center' : rtl ? 'right' : 'left';
  ctx.font = fontString;
  ctx.fillStyle = colorHex;
  ctx.textBaseline = 'alphabetic';

  const drawX = centerAlign ? canvasW / 2 : rtl ? canvasW - 2 : 2;
  let drawY = topPadPx + fontSizePx * 0.92;

  for (const line of lines) {
    if (line.trim()) {
      ctx.fillText(line, drawX, drawY);
    }
    drawY += lineHeightPx;
  }

  const pngUrl = canvas.toDataURL('image/png');
  return {
    bytes: dataUrlToUint8Array(pngUrl),
    widthPt: contentWidthPt,
    heightPt: canvasH / dpr,
  };
}

/**
 * Generates a real, properly formatted, multilingual PDF using pdf-lib + @pdf-lib/fontkit
 * with dynamically fetched & IndexedDB-cached Google Fonts (.ttf).
 * Uses embedded Noto Sans TTF vector typography for pure Latin text & page chrome,
 * and HarfBuzz high-DPI shaped Canvas blocks for Devanagari (conjuncts/matras),
 * Arabic/Urdu (automatic \u0600-\u06FF RTL alignment), and Indic/CJK scripts.
 */
export async function exportSectionsToPdfBlob(
  title: string,
  subtitle: string,
  sections: PdfExportSection[],
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const sampleBufferParts: string[] = [title, subtitle];
  for (const sec of sections.slice(0, 6)) {
    sampleBufferParts.push(sec.heading);
    sampleBufferParts.push(...sec.paragraphs.slice(0, 5));
  }
  const fontSample = sampleBufferParts.join(' ');
  const loadedFonts = await ensureUnicodePdfFontsReady(fontSample);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkitInstance as Parameters<PDFDocument['registerFontkit']>[0]);
  pdfDoc.setTitle(title);
  pdfDoc.setSubject(subtitle);
  pdfDoc.setCreator('Bhasha Library Unicode Publisher');

  let notoRegular: PDFFont | null = null;
  let notoBold: PDFFont | null = null;

  if (loadedFonts.notoSansRegular) {
    try {
      notoRegular = await pdfDoc.embedFont(loadedFonts.notoSansRegular, { subset: true });
    } catch {
      notoRegular = null;
    }
  }
  if (loadedFonts.notoSansBold) {
    try {
      notoBold = await pdfDoc.embedFont(loadedFonts.notoSansBold, { subset: true });
    } catch {
      notoBold = notoRegular;
    }
  } else {
    notoBold = notoRegular;
  }

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 48;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const TOP_Y = 768;
  const BOTTOM_Y = 66;

  const COLOR_PAPER = rgb(0.984, 0.976, 0.961);
  const COLOR_BORDER = rgb(0.839, 0.808, 0.745);
  const COLOR_INK = rgb(0.11, 0.098, 0.09);
  const COLOR_MUTED = rgb(0.341, 0.325, 0.306);
  const COLOR_ACCENT = rgb(0.604, 0.204, 0.071);

  const pages: PDFPage[] = [];
  let page: PDFPage;
  let y = TOP_Y;

  const canUseCanvas = typeof document !== 'undefined';

  const drawTextOrShapedBlock = async (
    text: string,
    opts: {
      fontSizePt: number;
      weight: 400 | 600 | 700;
      colorHex: string;
      colorRgb: ReturnType<typeof rgb>;
      lineHeightPt: number;
      forceRtl?: boolean;
      italic?: boolean;
      gapAfterPt?: number;
      minKeepLines?: number;
    }
  ) => {
    const cleanText = text.trim();
    if (!cleanText) return;

    const needsShaping =
      hasComplexShapingScript(cleanText) ||
      Boolean(opts.forceRtl) ||
      hasRtlScript(cleanText);

    const fontToUse = opts.weight >= 600 ? notoBold || notoRegular : notoRegular;

    // Pure Latin/ASCII path using embedded Noto Sans TTF vector glyphs (selectable text)
    if (!needsShaping && fontToUse) {
      const lines = wrapVectorLines(cleanText, fontToUse, opts.fontSizePt, CONTENT_W);
      if (
        opts.minKeepLines &&
        y - opts.minKeepLines * opts.lineHeightPt < BOTTOM_Y &&
        y < TOP_Y - 10
      ) {
        startNewPage(true);
      }

      for (const ln of lines) {
        if (y - opts.lineHeightPt < BOTTOM_Y) {
          startNewPage(true);
        }
        if (ln.trim()) {
          page.drawText(ln, {
            x: MARGIN_X,
            y: y - opts.fontSizePt,
            size: opts.fontSizePt,
            font: fontToUse,
            color: opts.colorRgb,
          });
        }
        y -= opts.lineHeightPt;
      }
      y -= opts.gapAfterPt ?? 8;
      return;
    }

    // Complex Script (Devanagari/Hindi conjuncts & matras, Urdu/Arabic RTL, Indic) path:
    // High-DPI HarfBuzz Canvas text-to-image block with loaded Google FontFaces
    if (canUseCanvas) {
      const metrics = measureCanvasTextBlock(
        cleanText,
        CONTENT_W,
        opts.fontSizePt,
        opts.weight,
        Boolean(opts.forceRtl),
        Boolean(opts.italic)
      );
      const linePt = metrics.lineHeightPx / metrics.dpr;
      const topBottomPadPt = (metrics.fontSizePx * 0.97) / metrics.dpr;

      if (
        opts.minKeepLines &&
        y - (opts.minKeepLines * linePt + topBottomPadPt) < BOTTOM_Y &&
        y < TOP_Y - 10
      ) {
        startNewPage(true);
      }

      let cursor = 0;
      while (cursor < metrics.lines.length) {
        const availablePt = y - BOTTOM_Y;
        const maxLinesHere = Math.floor((availablePt - topBottomPadPt) / Math.max(8, linePt));
        if (maxLinesHere < 1) {
          startNewPage(true);
          continue;
        }
        const chunk = metrics.lines.slice(cursor, cursor + maxLinesHere);
        cursor += chunk.length;

        const rendered = renderCanvasLinesChunkToPngBytes(
          chunk,
          metrics,
          CONTENT_W,
          opts.colorHex
        );
        const pngImg = await pdfDoc.embedPng(rendered.bytes);
        page.drawImage(pngImg, {
          x: MARGIN_X,
          y: y - rendered.heightPt,
          width: rendered.widthPt,
          height: rendered.heightPt,
        });
        y -= rendered.heightPt;
      }
      y -= opts.gapAfterPt ?? 8;
      return;
    }

    // Node headless fallback (only reached outside browsers when DOM Canvas doesn't exist)
    if (fontToUse) {
      const safe = cleanText.replace(/[^\x20-\x7E]/g, '?');
      const lines = wrapVectorLines(safe, fontToUse, opts.fontSizePt, CONTENT_W);
      for (const ln of lines) {
        if (y - opts.lineHeightPt < BOTTOM_Y) {
          startNewPage(true);
        }
        page.drawText(ln, {
          x: MARGIN_X,
          y: y - opts.fontSizePt,
          size: opts.fontSizePt,
          font: fontToUse,
          color: opts.colorRgb,
        });
        y -= opts.lineHeightPt;
      }
      y -= opts.gapAfterPt ?? 8;
    }
  };

  const drawRunningHeaderSync = async (targetPage: PDFPage) => {
    const headerTitle = title.length > 68 ? `${title.slice(0, 65).trimEnd()}...` : title;
    const headerComplex = hasComplexShapingScript(headerTitle) || hasRtlScript(headerTitle);

    if (!headerComplex && notoRegular) {
      try {
        targetPage.drawText(sanitizeForSingleByteVectorFont(headerTitle), {
          x: MARGIN_X,
          y: PAGE_H - 38,
          size: 9.5,
          font: notoRegular,
          color: COLOR_MUTED,
        });
      } catch {
        // ignore glyph edge cases
      }
    } else if (canUseCanvas) {
      const m = measureCanvasTextBlock(
        headerTitle,
        CONTENT_W,
        9.5,
        400,
        hasRtlScript(headerTitle),
        true
      );
      const rendered = renderCanvasLinesChunkToPngBytes([m.lines[0] || headerTitle], m, CONTENT_W, '#57534E');
      const img = await pdfDoc.embedPng(rendered.bytes);
      targetPage.drawImage(img, {
        x: MARGIN_X,
        y: PAGE_H - 38 - rendered.heightPt * 0.35,
        width: rendered.widthPt,
        height: rendered.heightPt,
      });
    }

    targetPage.drawLine({
      start: { x: MARGIN_X, y: PAGE_H - 48 },
      end: { x: PAGE_W - MARGIN_X, y: PAGE_H - 48 },
      thickness: 0.6,
      color: COLOR_BORDER,
    });
  };

  const pendingHeaderPromises: Array<Promise<void>> = [];

  const startNewPage = (withRunningHeader: boolean) => {
    page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);

    page.drawRectangle({
      x: 0,
      y: 0,
      width: PAGE_W,
      height: PAGE_H,
      color: COLOR_PAPER,
    });
    page.drawRectangle({
      x: 24,
      y: 24,
      width: PAGE_W - 48,
      height: PAGE_H - 48,
      borderColor: COLOR_BORDER,
      borderWidth: 0.75,
    });

    if (withRunningHeader) {
      pendingHeaderPromises.push(drawRunningHeaderSync(page));
      y = PAGE_H - 64;
    } else {
      y = TOP_Y;
    }
  };

  startNewPage(false);

  // Document Title Banner
  await drawTextOrShapedBlock(title, {
    fontSizePt: 21,
    weight: 700,
    colorHex: '#1C1917',
    colorRgb: COLOR_INK,
    lineHeightPt: 27,
    forceRtl: hasRtlScript(title),
    gapAfterPt: 4,
  });

  if (subtitle.trim()) {
    await drawTextOrShapedBlock(subtitle, {
      fontSizePt: 11.5,
      weight: 400,
      colorHex: '#57534E',
      colorRgb: COLOR_MUTED,
      lineHeightPt: 16,
      forceRtl: hasRtlScript(subtitle),
      gapAfterPt: 10,
    });
  }

  page!.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_W - MARGIN_X, y },
    thickness: 1,
    color: COLOR_BORDER,
  });
  y -= 20;

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    const secRtl = Boolean(sec.rtl || hasRtlScript(sec.heading));

    if (sec.heading.trim()) {
      await drawTextOrShapedBlock(sec.heading, {
        fontSizePt: 15,
        weight: 600,
        colorHex: '#9A3412',
        colorRgb: COLOR_ACCENT,
        lineHeightPt: 21,
        forceRtl: secRtl,
        gapAfterPt: 6,
        minKeepLines: 2,
      });
    }

    for (const para of sec.paragraphs) {
      if (!para.trim()) continue;
      const paraRtl = Boolean(
        hasArabicOrUrduRange(para) || hasRtlScript(para) || sec.rtl
      );
      await drawTextOrShapedBlock(para, {
        fontSizePt: 12,
        weight: 400,
        colorHex: '#1C1917',
        colorRgb: COLOR_INK,
        lineHeightPt: 18,
        forceRtl: paraRtl,
        gapAfterPt: 8,
      });
    }

    y -= 10;
    onProgress?.(Math.round(((sIdx + 1) / Math.max(1, sections.length)) * 90));
  }

  await Promise.all(pendingHeaderPromises);

  // Page numbers & footer on every page using embedded Noto Sans (or Canvas fallback)
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    const pg = pages[i];
    pg.drawLine({
      start: { x: MARGIN_X, y: 54 },
      end: { x: PAGE_W - MARGIN_X, y: 54 },
      thickness: 0.5,
      color: COLOR_BORDER,
    });

    const footerLabel = `Bhasha Library · Page ${i + 1} of ${totalPages}`;
    if (notoRegular) {
      let labelW = 140;
      try {
        labelW = notoRegular.widthOfTextAtSize(footerLabel, 9.5);
      } catch {
        labelW = footerLabel.length * 5;
      }
      pg.drawText(footerLabel, {
        x: (PAGE_W - labelW) / 2,
        y: 38,
        size: 9.5,
        font: notoRegular,
        color: COLOR_MUTED,
      });
    } else if (canUseCanvas) {
      const m = measureCanvasTextBlock(footerLabel, CONTENT_W, 9.5, 400, false);
      const rendered = renderCanvasLinesChunkToPngBytes([footerLabel], m, CONTENT_W, '#78716C', true);
      const img = await pdfDoc.embedPng(rendered.bytes);
      pg.drawImage(img, {
        x: MARGIN_X,
        y: 32,
        width: rendered.widthPt,
        height: rendered.heightPt,
      });
    }
  }

  const savedBytes = await pdfDoc.save();
  onProgress?.(100);
  return uint8ToBlob(savedBytes);
}

/**
 * Compiles one or more scanned page images into a crisp, multi-page PDF Blob via pdf-lib.
 */
export async function exportScanImagesToPdfBlob(
  title: string,
  author: string,
  imageBlobs: Blob[],
  fallbackSections?: PdfExportSection[]
): Promise<Blob> {
  if (imageBlobs.length === 0) {
    return exportSectionsToPdfBlob(
      title,
      author,
      fallbackSections && fallbackSections.length > 0
        ? fallbackSections
        : [
            {
              heading: 'Edition Record',
              paragraphs: [
                `${title} — ${author}.`,
                'Archived catalog edition prepared via BhashaBook.',
              ],
            },
          ]
    );
  }

  const pages: Array<{ bytes: Uint8Array; width: number; height: number }> = [];
  for (const blob of imageBlobs) {
    let bitmap: ImageBitmap | null = null;
    const canvas = document.createElement('canvas');
    try {
      bitmap = await createImageBitmap(blob);
      const srcW = Math.max(1, bitmap.width);
      const srcH = Math.max(1, bitmap.height);
      const minScale = srcW < 200 ? 200 / srcW : 1;
      canvas.width = Math.round(srcW * minScale);
      canvas.height = Math.round(srcH * minScale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FBF9F5';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const jpgUrl = canvas.toDataURL('image/jpeg', 0.9);
        pages.push({
          bytes: dataUrlToUint8Array(jpgUrl),
          width: canvas.width,
          height: canvas.height,
        });
      }
    } catch {
      // Skip unreadable scan frame
    } finally {
      bitmap?.close?.();
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (pages.length === 0) {
    return exportSectionsToPdfBlob(
      title,
      author,
      fallbackSections && fallbackSections.length > 0
        ? fallbackSections
        : [{ heading: title, paragraphs: [`Author: ${author}`] }]
    );
  }

  return assemblePdfFromJpegsWithPdfLib(pages, title, author);
}

/**
 * Translates a PDF page-by-page while maintaining 100% of the original visual layout,
 * multi-column structure, figures, charts, borders, margins, and paragraph geometry.
 */
export async function exportLayoutPreservedPdfBlob(
  pdfBlob: Blob,
  sourceLang: string,
  targetLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  onProgress?: (pct: number, stage?: string) => void,
  signal?: AbortSignal,
  pageRange?: { start: number; end: number },
  simpleOutput = false,
  onPageTranslated?: (pageNumber: number, sourceParagraphs: string[], translatedParagraphs: string[]) => void
): Promise<Blob> {
  if (!pdfBlob || pdfBlob.size < 64) {
    throw new Error('Source PDF file is empty (0 bytes) or incomplete.');
  }
  const buffer = await pdfBlob.arrayBuffer();
  if (buffer.byteLength < 64) {
    throw new Error('Source PDF buffer is empty or truncated.');
  }
  const pdfDoc = await openPdfDocumentSafely(() =>
    buildPdfDocumentParams(new Uint8Array(buffer.slice(0)))
  );

  const startPage = Math.max(1, pageRange?.start ?? 1);
  const endPage = Math.min(pdfDoc.numPages, pageRange?.end ?? pdfDoc.numPages);
  const totalPages = Math.max(1, endPage - startPage + 1);
  const targetMeta = findWorldLanguage(targetLang);
  const isRtl = Boolean(targetMeta?.rtl);
  const sampleHint =
    targetLang === 'hi' || targetLang === 'mr' || targetLang === 'ne' || targetLang === 'sa'
      ? '\u0905'
      : isRtl
      ? targetLang === 'ur' || targetLang === 'fa'
        ? '\u067E\u06CC\u06D2'
        : '\u0627'
      : '';
  await ensureUnicodePdfFontsReady(sampleHint, targetLang);

  const pagesOut: Array<{ bytes: Uint8Array; width: number; height: number }> = [];

  try {
    for (let p = startPage; p <= endPage; p++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const doneCount = p - startPage;
      onProgress?.(
        Math.round((doneCount / totalPages) * 92),
        `Preserving visual layout on page ${p} of ${endPage}…`
      );

      const page = await pdfDoc.getPage(p);
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

      // Always paint clean paper backdrop before PDF page render
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      const rawBlocks = await extractPageLayoutBlocks(page, viewport);
      const embeddedTexts = rawBlocks.map((b) => b.text);
      const hasReadableEmbedded =
        rawBlocks.length > 0 && hasReadablePdfParagraphs(embeddedTexts);

      let blocksToDraw: Array<{ block: PdfLayoutBlock; translatedText: string }> = [];

      if (hasReadableEmbedded) {
        const inferredSource =
          !sourceLang || sourceLang === 'auto'
            ? detectTextLanguage(embeddedTexts.slice(0, 6).join(' '))
            : sourceLang;
        const detectedSample = detectTextLanguage(embeddedTexts.slice(0, 4).join(' '));
        const effectiveSource =
          detectedSample && detectedSample !== inferredSource ? detectedSample : inferredSource;

        if (effectiveSource !== targetLang || translationMode === 'transliterate') {
          const translated = await translateParagraphsAligned(
            embeddedTexts,
            effectiveSource || 'auto',
            targetLang,
            () => {},
            signal,
            { mode: translationMode, keepTechTerms, simple: simpleOutput }
          );
          blocksToDraw = rawBlocks.map((b, idx) => ({
            block: b,
            translatedText: (translated[idx] || b.text).trim(),
          }));
          onPageTranslated?.(
            p,
            embeddedTexts,
            blocksToDraw.map((item) => item.translatedText)
          );
        }
      } else {
        // Scanned or garbled-font PDF page -> invoke automatic OCR + translation pipeline
        onProgress?.(
          Math.round(((doneCount + 0.35) / totalPages) * 92),
          `Running OCR & translating scanned page ${p} of ${endPage}…`
        );
        const abortSig = signal || new AbortController().signal;
        const ocrLangHint =
          (sourceLang && sourceLang !== 'auto'
            ? findWorldLanguage(sourceLang)?.ocrLang
            : undefined) ||
          targetMeta?.ocrLang ||
          'eng';
        const ocrOutcome = await recognizeScannedLayoutWithFallback(
          canvas,
          sourceLang || 'auto',
          targetLang,
          ocrLangHint,
          translationMode,
          keepTechTerms,
          abortSig,
          simpleOutput
        );
        if (ocrOutcome.items.length > 0) {
          const cw = Math.max(1, canvas.width);
          const ch = Math.max(1, canvas.height);
          blocksToDraw = ocrOutcome.items.map((item, idx) => {
            const x = Math.max(0, (item.xmin / 1000) * cw);
            const y = Math.max(0, (item.ymin / 1000) * ch);
            const width = Math.max(24, ((item.xmax - item.xmin) / 1000) * cw);
            const height = Math.max(14, ((item.ymax - item.ymin) / 1000) * ch);
            const approxLines = Math.max(
              1,
              Math.ceil((item.text.length * 11) / Math.max(40, width))
            );
            const estFont = Math.max(11, Math.min(24, (height / approxLines) * 0.68));
            const isCentered =
              width < cw * 0.62 &&
              approxLines <= 3 &&
              y < ch * 0.8 &&
              Math.abs(x + width / 2 - cw / 2) <= cw * 0.065;
            return {
              block: {
                index: idx,
                x,
                y,
                width,
                height,
                maxHeight: height * 1.25 + 6,
                fontSize: estFont,
                fixedFontSize: estFont,
                text: item.text,
                lineCount: approxLines,
                textAlign: isCentered ? 'center' : 'left',
              },
              translatedText: (item.translatedText || item.text).trim(),
            };
          });
          onPageTranslated?.(
            p,
            ocrOutcome.items.map((it) => it.text),
            blocksToDraw.map((item) => item.translatedText)
          );
        }
      }

      if (blocksToDraw.length > 0) {
        // Ensure every script encountered on this page has FontFaces ready
        const pageSample = blocksToDraw.map((b) => b.translatedText).slice(0, 6).join(' ');
        await ensureUnicodePdfFontsReady(pageSample, targetLang);

        const bgSamples = blocksToDraw.map(({ block: b }) =>
          sampleBlockBackgroundRgb(ctx, b.x, b.y, b.width, b.height)
        );

        blocksToDraw.forEach(({ block: b, translatedText: tText }, idx) => {
          const { bg, isDarkBg } = bgSamples[idx];

          // Cleanly mask original text box with sampled background color
          ctx.fillStyle = bg;
          ctx.fillRect(
            Math.max(0, b.x - 1.5),
            Math.max(0, b.y - 1.5),
            b.width + 3,
            b.height + 3
          );

          // Fit font size so translated lines fit neatly inside the original box without overlap
          const blockRtl = isRtl || hasArabicOrUrduRange(tText) || hasRtlScript(tText);
          const isUrduBlock = hasUrduSpecificScript(tText, targetLang);
          const lineFactor = isUrduBlock ? 1.48 : 1.2;

          let fontSize = b.fontSize;
          let wrapped: string[] = [];
          const maxBoxWidth = Math.max(24, b.width);
          const maxAllowedHeight = Math.max(b.height * 1.25, b.fontSize * 1.45);

          ctx.direction = blockRtl ? 'rtl' : 'ltr';
          ctx.textAlign = b.textAlign === 'center' ? 'center' : blockRtl ? 'right' : 'left';

          while (fontSize >= 7) {
            ctx.font = buildUnicodeCanvasFont(
              400,
              Number(fontSize.toFixed(1)),
              tText,
              false,
              targetLang
            );
            wrapped = wrapCanvasLines(ctx, tText, maxBoxWidth);
            const neededH = wrapped.length * fontSize * lineFactor;
            if (neededH <= maxAllowedHeight || fontSize <= 7.5) break;
            fontSize -= 0.75;
          }

          ctx.fillStyle = isDarkBg ? '#FBF9F5' : '#1C1917';
          const drawX =
            b.textAlign === 'center'
              ? b.x + maxBoxWidth / 2
              : blockRtl
              ? b.x + maxBoxWidth
              : b.x;
          let drawY = b.y + fontSize * 0.92;
          const lineStep = fontSize * lineFactor;

          for (const ln of wrapped) {
            if (drawY > b.y + maxAllowedHeight + fontSize * 0.3) break;
            ctx.fillText(ln, drawX, drawY);
            drawY += lineStep;
          }
        });
      }

      const jpgUrl = canvas.toDataURL('image/jpeg', 0.88);
      pagesOut.push({
        bytes: dataUrlToUint8Array(jpgUrl),
        width: canvas.width,
        height: canvas.height,
      });
      canvas.width = 0;
      canvas.height = 0;

      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    (pdfDoc as unknown as { destroy?: () => Promise<void> })?.destroy?.().catch(() => {});
  }

  onProgress?.(98, 'Assembling layout-preserved PDF…');
  const blob = await assemblePdfFromJpegsWithPdfLib(
    pagesOut,
    `Translated (${targetMeta?.shortLabel || targetLang})`,
    'Bhasha Library'
  );
  onProgress?.(100, 'Complete');
  return blob;
}

function escapePdfString(text: string): string {
  const ascii = text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, ' -- ')
    .replace(/\u2013/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, ' ');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function charWidthTimes(ch: string, bold = false): number {
  const code = ch.charCodeAt(0);
  if (ch === ' ') return 250;
  if ('iIljtf!|.,;:\'`"'.includes(ch)) return bold ? 315 : 280;
  if ('r-()[]/\\'.includes(ch)) return bold ? 380 : 340;
  if ('mwMWGOQ@#%&'.includes(ch)) return bold ? 860 : 790;
  if (code >= 65 && code <= 90) return bold ? 730 : 680;
  if (code >= 48 && code <= 57) return 510;
  return bold ? 530 : 495;
}

function measureTimesWidthPt(text: string, fontSize: number, bold = false): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    units += charWidthTimes(text[i], bold);
  }
  return (units / 1000) * fontSize;
}

function wrapByPdfWidth(
  text: string,
  maxWidthPt: number,
  fontSize: number,
  bold = false
): Array<{ text: string; isLastInPara: boolean }> {
  const safeMaxPt = maxWidthPt * 0.96;
  const hardLines = text.split('\n');
  const out: Array<{ text: string; isLastInPara: boolean }> = [];

  for (let hIdx = 0; hIdx < hardLines.length; hIdx++) {
    const rawLine = hardLines[hIdx];
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push({ text: '', isLastInPara: true });
      continue;
    }

    let cur = '';
    for (const w of words) {
      const candidate = cur ? `${cur} ${w}` : w;
      if (measureTimesWidthPt(candidate, fontSize, bold) > safeMaxPt && cur) {
        out.push({ text: cur, isLastInPara: false });
        cur = w;
      } else {
        cur = candidate;
      }
    }
    if (cur) {
      out.push({ text: cur, isLastInPara: true });
    }
  }

  return out;
}

function truncateToPdfWidth(text: string, maxWidthPt: number, fontSize: number, bold = false): string {
  if (measureTimesWidthPt(text, fontSize, bold) <= maxWidthPt) return text;
  let end = text.length;
  while (end > 4 && measureTimesWidthPt(`${text.slice(0, end).trimEnd()}...`, fontSize, bold) > maxWidthPt) {
    end -= 2;
  }
  return `${text.slice(0, Math.max(1, end)).trimEnd()}...`;
}

function formatReadableBookTitle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Untitled Book';
  if (trimmed.includes('-') && !trimmed.includes(' ')) {
    return trimmed
      .replace(/-+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return trimmed;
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

export async function isSyntheticBookPdf(blob: Blob): Promise<boolean> {
  try {
    const head = await blob.slice(0, 200).text();
    return (
      head.includes('BhashaBook-BookPDF-v2') ||
      head.startsWith('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>')
    );
  } catch {
    return false;
  }
}

export interface NativeBookPdfPackage {
  pdfBlob: Blob;
  totalPages: number;
  pageParagraphs: string[][];
  chapterRanges: Array<{ startPage: number; endPage: number }>;
}

function hasAnyNonWinAnsiText(
  bookTitle: string,
  author: string,
  chapters: Array<{ title: string; paragraphs: string[] }>
): boolean {
  const sample = `${bookTitle} ${author} ${chapters
    .slice(0, 8)
    .map((c) => `${c.title} ${c.paragraphs.slice(0, 10).join(' ')}`)
    .join(' ')}`;
  return /[^\x09\x0A\x0D\x20-\x7E\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/.test(sample);
}

function createUnicodeBookPdfWithMapping(
  bookTitle: string,
  author: string,
  chapters: Array<{ title: string; paragraphs: string[] }>
): NativeBookPdfPackage {
  const PAGE_W = 892;
  const PAGE_H = 1262;
  const MARGIN_X = 78;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;

  const jpegPages: Array<{ bytes: Uint8Array; width: number; height: number }> = [];
  const pageParagraphs: string[][] = [];
  const chapterRanges: Array<{ startPage: number; endPage: number }> = [];

  const startNewPage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FBF9F5';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = '#D6CEBE';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(42, 42, PAGE_W - 84, PAGE_H - 84);

    const headerStr = `${bookTitle}  —  ${author}`.slice(0, 72);
    const headerRtl = hasRtlScript(headerStr);
    ctx.direction = headerRtl ? 'rtl' : 'ltr';
    ctx.textAlign = headerRtl ? 'right' : 'left';
    ctx.font = buildUnicodeCanvasFont(400, 15, headerStr, true);
    ctx.fillStyle = '#57534E';
    ctx.fillText(headerStr, headerRtl ? PAGE_W - MARGIN_X : MARGIN_X, 82);
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, 94);
    ctx.lineTo(PAGE_W - MARGIN_X, 94);
    ctx.stroke();

    return { canvas, ctx, paragraphs: [] as string[], y: 128 };
  };

  // Finalize each canvas directly to JPEG bytes and release GPU canvas backing store immediately
  // so multi-hundred and multi-thousand page Unicode books never truncate or exhaust memory.
  const finalizePage = (pg: ReturnType<typeof startNewPage>) => {
    const pageNum = jpegPages.length + 1;
    pg.ctx.strokeStyle = '#D6CEBE';
    pg.ctx.lineWidth = 1;
    pg.ctx.beginPath();
    pg.ctx.moveTo(MARGIN_X, PAGE_H - 86);
    pg.ctx.lineTo(PAGE_W - MARGIN_X, PAGE_H - 86);
    pg.ctx.stroke();

    pg.ctx.direction = 'ltr';
    pg.ctx.font = '400 14px "Noto Sans", "Plus Jakarta Sans", system-ui, sans-serif';
    pg.ctx.fillStyle = '#57534E';
    pg.ctx.textAlign = 'center';
    pg.ctx.fillText(`Page ${pageNum}`, PAGE_W / 2, PAGE_H - 58);
    pg.ctx.textAlign = 'left';

    const jpgUrl = pg.canvas.toDataURL('image/jpeg', 0.85);
    jpegPages.push({
      bytes: dataUrlToUint8Array(jpgUrl),
      width: PAGE_W,
      height: PAGE_H,
    });
    pageParagraphs.push(pg.paragraphs.length > 0 ? pg.paragraphs : ['']);
    pg.canvas.width = 0;
    pg.canvas.height = 0;
  };

  let cur = startNewPage();
  let isFirstPage = true;

  for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
    if (cIdx > 0 && cur.paragraphs.length > 0) {
      finalizePage(cur);
      cur = startNewPage();
      isFirstPage = false;
    }

    const startPage = jpegPages.length + 1;

    if (isFirstPage) {
      const titleRtl = hasRtlScript(bookTitle);
      cur.ctx.direction = titleRtl ? 'rtl' : 'ltr';
      cur.ctx.textAlign = titleRtl ? 'right' : 'left';
      cur.ctx.font = buildUnicodeCanvasFont(700, 28, bookTitle);
      cur.ctx.fillStyle = '#9A3412';
      for (const ln of wrapCanvasLines(cur.ctx, bookTitle, CONTENT_W)) {
        cur.ctx.fillText(ln, titleRtl ? PAGE_W - MARGIN_X : MARGIN_X, cur.y);
        cur.y += hasUrduSpecificScript(bookTitle) ? 46 : 36;
      }
      const authorLine = `by ${author}`;
      const authorRtl = hasRtlScript(authorLine);
      cur.ctx.direction = authorRtl ? 'rtl' : 'ltr';
      cur.ctx.textAlign = authorRtl ? 'right' : 'left';
      cur.ctx.font = buildUnicodeCanvasFont(400, 17, authorLine, true);
      cur.ctx.fillStyle = '#57534E';
      cur.ctx.fillText(authorLine, authorRtl ? PAGE_W - MARGIN_X : MARGIN_X, cur.y);
      cur.y += 28;
      isFirstPage = false;
    }

    const chTitleRtl = hasRtlScript(chapters[cIdx].title);
    cur.ctx.direction = chTitleRtl ? 'rtl' : 'ltr';
    cur.ctx.textAlign = chTitleRtl ? 'right' : 'left';
    cur.ctx.font = buildUnicodeCanvasFont(700, 21, chapters[cIdx].title);
    cur.ctx.fillStyle = '#1C1917';
    for (const ln of wrapCanvasLines(cur.ctx, chapters[cIdx].title, CONTENT_W)) {
      if (cur.y > PAGE_H - 110) {
        finalizePage(cur);
        cur = startNewPage();
        cur.ctx.direction = chTitleRtl ? 'rtl' : 'ltr';
        cur.ctx.textAlign = chTitleRtl ? 'right' : 'left';
        cur.ctx.font = buildUnicodeCanvasFont(700, 21, chapters[cIdx].title);
        cur.ctx.fillStyle = '#1C1917';
      }
      cur.ctx.fillText(ln, chTitleRtl ? PAGE_W - MARGIN_X : MARGIN_X, cur.y);
      cur.y += hasUrduSpecificScript(chapters[cIdx].title) ? 38 : 28;
    }
    cur.y += 10;

    for (const para of chapters[cIdx].paragraphs) {
      const paraRtl = hasArabicOrUrduRange(para) || hasRtlScript(para);
      const paraFont = buildUnicodeCanvasFont(400, 18, para);
      const stepY = hasUrduSpecificScript(para) ? 38 : 28;
      cur.ctx.direction = paraRtl ? 'rtl' : 'ltr';
      cur.ctx.textAlign = paraRtl ? 'right' : 'left';
      cur.ctx.font = paraFont;
      const lines = wrapCanvasLines(cur.ctx, para, CONTENT_W);
      let pushedPara = false;
      for (const ln of lines) {
        if (cur.y > PAGE_H - 110) {
          finalizePage(cur);
          cur = startNewPage();
          pushedPara = false;
        }
        if (ln.trim()) {
          cur.ctx.direction = paraRtl ? 'rtl' : 'ltr';
          cur.ctx.textAlign = paraRtl ? 'right' : 'left';
          cur.ctx.font = paraFont;
          cur.ctx.fillStyle = '#292524';
          cur.ctx.fillText(ln, paraRtl ? PAGE_W - MARGIN_X : MARGIN_X, cur.y);
          if (!pushedPara) {
            cur.paragraphs.push(para);
            pushedPara = true;
          }
        }
        cur.y += stepY;
      }
      cur.y += 12;
    }

    const endPage = jpegPages.length + 1;
    chapterRanges.push({ startPage, endPage });
  }

  if (cur.paragraphs.length > 0 || jpegPages.length === 0) {
    finalizePage(cur);
  } else {
    cur.canvas.width = 0;
    cur.canvas.height = 0;
  }

  return {
    pdfBlob: assemblePdfFromJpegs(jpegPages),
    totalPages: jpegPages.length,
    pageParagraphs,
    chapterRanges,
  };
}

/**
 * Generates a synchronous internal paginated PDF with exact per-page paragraph mapping
 * for imported TXT/EPUB books stored in IndexedDB.
 */
export function createNativeBookPdfWithMapping(
  bookTitle: string,
  author: string,
  chapters: Array<{ title: string; paragraphs: string[] }>
): NativeBookPdfPackage {
  const safeChapters =
    chapters.length > 0
      ? chapters
      : [{ title: bookTitle || 'Document', paragraphs: [''] }];

  if (typeof document !== 'undefined' && hasAnyNonWinAnsiText(bookTitle, author, safeChapters)) {
    return createUnicodeBookPdfWithMapping(bookTitle, author, safeChapters);
  }

  const displayTitle = formatReadableBookTitle(bookTitle);
  const cleanAuthor = (author || 'Unknown Author').replace(/\s+/g, ' ').trim();

  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN_X = 64;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const MIN_Y = 92;

  interface PageAccum {
    ops: string[];
    paragraphs: string[];
  }

  const pages: PageAccum[] = [];
  const chapterRanges: Array<{ startPage: number; endPage: number }> = [];

  const beginPage = (pageNum: number, omitHeader = false): { page: PageAccum; y: number } => {
    const ops: string[] = [];
    ops.push(`0.984 0.976 0.961 rg 0 0 ${PAGE_W} ${PAGE_H} re f`);
    ops.push(`0.839 0.808 0.745 RG 0.7 w 36 36 ${PAGE_W - 72} ${PAGE_H - 72} re S`);

    if (!omitHeader) {
      ops.push(`0.341 0.325 0.306 rg`);
      const headerBase = `${displayTitle}  -  ${cleanAuthor}`;
      const headerSafe = truncateToPdfWidth(headerBase, CONTENT_W - 58, 9.5, false);
      const pageTag = `p. ${pageNum}`;
      const pageTagW = measureTimesWidthPt(pageTag, 9.5, false);
      ops.push(`BT /F3 9.5 Tf ${MARGIN_X} 776 Td (${escapePdfString(headerSafe)}) Tj ET`);
      ops.push(
        `BT /F1 9.5 Tf ${(PAGE_W - MARGIN_X - pageTagW).toFixed(1)} 776 Td (${escapePdfString(pageTag)}) Tj ET`
      );
      ops.push(`0.839 0.808 0.745 RG 0.6 w ${MARGIN_X} 766 m ${PAGE_W - MARGIN_X} 766 l S`);
      return { page: { ops, paragraphs: [] }, y: 734 };
    }

    return { page: { ops, paragraphs: [] }, y: 760 };
  };

  for (let cIdx = 0; cIdx < safeChapters.length; cIdx++) {
    const ch = safeChapters[cIdx];
    const startPage = pages.length + 1;
    const isFrontispiece = cIdx === 0 && startPage === 1;
    let { page, y } = beginPage(startPage, isFrontispiece);

    if (isFrontispiece) {
      page.ops.push(`0.604 0.204 0.071 rg`);
      const titleLines = wrapByPdfWidth(displayTitle, CONTENT_W, 19, true).slice(0, 3);
      for (const tLine of titleLines) {
        page.ops.push(`BT /F2 19 Tf ${MARGIN_X} ${y} Td (${escapePdfString(tLine.text)}) Tj ET`);
        y -= 23;
      }
      page.ops.push(`0.341 0.325 0.306 rg`);
      const authorLines = wrapByPdfWidth(`by ${cleanAuthor}`, CONTENT_W, 11, false).slice(0, 3);
      for (const aLine of authorLines) {
        page.ops.push(`BT /F3 11 Tf ${MARGIN_X} ${y} Td (${escapePdfString(aLine.text)}) Tj ET`);
        y -= 15;
      }
      y -= 2;
      page.ops.push(`0.604 0.204 0.071 RG 1.1 w ${MARGIN_X} ${y} m ${MARGIN_X + 120} ${y} l S`);
      y -= 28;
    }

    page.ops.push(`0.110 0.098 0.090 rg`);
    const headingLines = wrapByPdfWidth(ch.title, CONTENT_W, 14.5, true);
    for (const hLine of headingLines) {
      if (y < MIN_Y + 24) {
        pages.push(page);
        ({ page, y } = beginPage(pages.length + 1));
        page.ops.push(`0.110 0.098 0.090 rg`);
      }
      page.ops.push(`BT /F2 14.5 Tf ${MARGIN_X} ${y} Td (${escapePdfString(hLine.text)}) Tj ET`);
      y -= 20;
    }
    y -= 10;

    const BODY_SIZE = 11.2;
    const BODY_LEADING = 16.8;
    page.ops.push(`0.161 0.145 0.141 rg`);

    for (const para of ch.paragraphs) {
      const wrapped = wrapByPdfWidth(para, CONTENT_W, BODY_SIZE, false);
      let recordedOnCurrentPage = false;

      for (const lineObj of wrapped) {
        if (y < MIN_Y) {
          pages.push(page);
          ({ page, y } = beginPage(pages.length + 1));
          page.ops.push(`0.161 0.145 0.141 rg`);
          recordedOnCurrentPage = false;
        }
        const ln = lineObj.text.trim();
        if (ln) {
          const spaces = (ln.match(/ /g) || []).length;
          const naturalW = measureTimesWidthPt(ln, BODY_SIZE, false);
          const extraW = CONTENT_W - naturalW;
          let twOp = '0 Tw ';
          if (!lineObj.isLastInPara && spaces >= 2 && extraW > 1 && naturalW >= CONTENT_W * 0.62) {
            const wordSpacing = Math.min(8.5, extraW / spaces);
            twOp = `${wordSpacing.toFixed(2)} Tw `;
          }
          page.ops.push(
            `BT /F1 ${BODY_SIZE} Tf ${twOp}${MARGIN_X} ${y.toFixed(1)} Td (${escapePdfString(ln)}) Tj 0 Tw ET`
          );
          if (!recordedOnCurrentPage) {
            page.paragraphs.push(para);
            recordedOnCurrentPage = true;
          }
        }
        y -= BODY_LEADING;
      }
      y -= 9;
    }

    pages.push(page);
    chapterRanges.push({ startPage, endPage: pages.length });
  }

  const totalPages = Math.max(1, pages.length);
  const streams = pages.map((p, idx) => {
    const pageNum = idx + 1;
    const footerLabel = `Page ${pageNum} of ${totalPages}`;
    const footerW = measureTimesWidthPt(footerLabel, 9.5, false);
    p.ops.push(`0.839 0.808 0.745 RG 0.5 w ${MARGIN_X} 70 m ${PAGE_W - MARGIN_X} 70 l S`);
    p.ops.push(`0.341 0.325 0.306 rg`);
    p.ops.push(
      `BT /F1 9.5 Tf ${((PAGE_W - footerW) / 2).toFixed(1)} 54 Td (${escapePdfString(footerLabel)}) Tj ET`
    );
    return p.ops.join('\n');
  });

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let bytePos = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    bytePos += b.length;
  };

  pushStr('%PDF-1.4\n% BhashaBook-BookPDF-v2\n');

  offsets[1] = bytePos;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const pageObjNums: number[] = [];
  let nextObj = 6;
  const pageRecords = streams.map((stream) => {
    const contentObj = nextObj++;
    const pageObj = nextObj++;
    pageObjNums.push(pageObj);
    return { stream, contentObj, pageObj };
  });

  offsets[2] = bytePos;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`
  );

  offsets[3] = bytePos;
  pushStr('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>\nendobj\n');
  offsets[4] = bytePos;
  pushStr('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');
  offsets[5] = bytePos;
  pushStr('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding /WinAnsiEncoding >>\nendobj\n');

  for (const rec of pageRecords) {
    const streamBytes = encoder.encode(rec.stream);
    offsets[rec.contentObj] = bytePos;
    pushStr(`${rec.contentObj} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    chunks.push(streamBytes);
    bytePos += streamBytes.length;
    pushStr('\nendstream\nendobj\n');

    offsets[rec.pageObj] = bytePos;
    pushStr(
      `${rec.pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${rec.contentObj} 0 R >>\nendobj\n`
    );
  }

  const xrefStart = bytePos;
  pushStr(`xref\n0 ${nextObj}\n0000000000 65535 f \n`);
  for (let i = 1; i < nextObj; i++) {
    pushStr(`${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${nextObj} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);

  const parts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy.buffer;
  });

  return {
    pdfBlob: new Blob(parts, { type: 'application/pdf' }),
    totalPages,
    pageParagraphs: pages.map((p) => (p.paragraphs.length > 0 ? p.paragraphs : [''])),
    chapterRanges,
  };
}

export function createNativeBookPdfBlob(
  bookTitle: string,
  author: string,
  chapters: Array<{ title: string; paragraphs: string[] }>
): Blob {
  return createNativeBookPdfWithMapping(bookTitle, author, chapters).pdfBlob;
}
