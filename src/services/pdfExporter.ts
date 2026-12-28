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
import {
  buildUnicodeCanvasFont,
  createNativeBookPdfBlob,
  createNativeBookPdfWithMapping,
  dataUrlToUint8Array,
  hasArabicOrUrduRange,
  hasComplexShapingScript,
  hasDevanagariScript,
  hasRtlScript,
  hasUrduSpecificScript,
  isLegacySyntheticBookPdf,
  uint8ToBlob,
  wrapCanvasLines,
  type NativeBookPdfPackage,
} from './nativeBookPdf';
import type { TranslationMode } from '../types';

export {
  buildUnicodeCanvasFont,
  createNativeBookPdfBlob,
  createNativeBookPdfWithMapping,
  hasArabicOrUrduRange,
  hasComplexShapingScript,
  hasDevanagariScript,
  hasRtlScript,
  hasUrduSpecificScript,
  isLegacySyntheticBookPdf,
  type NativeBookPdfPackage,
};

const fontkitInstance =
  (fontkitNs as unknown as { default?: unknown }).default || fontkitNs;

export interface PdfExportSection {
  heading: string;
  paragraphs: string[];
  rtl?: boolean;
}

export async function ensureUnicodePdfFontsReady(
  sampleText = '',
  targetLang?: string
): Promise<LoadedPdfFontBundle> {
  return ensurePdfFontsLoaded(sampleText, targetLang);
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

