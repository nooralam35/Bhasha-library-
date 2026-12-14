import * as pdfjsLib from 'pdfjs-dist';
import { findWorldLanguage } from '../data/languages';
import { detectTextLanguage } from './parsers';
import { buildPdfDocumentParams } from './pdfConfig';
import {
  extractPageLayoutBlocks,
  hasReadablePdfParagraphs,
  sampleBlockBackgroundRgb,
  type PdfLayoutBlock,
} from './pdfLayoutEngine';
import { recognizeScannedLayoutWithFallback } from './scannedOcr';
import { translateParagraphsAligned } from './translator';
import type { TranslationMode } from '../types';

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  // Preserve intentional single line breaks (\n) inside structured paragraphs (lists, verses, addresses)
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

/**
 * Builds a valid multi-page PDF 1.4 Blob directly from rendered Unicode Canvas JPEG pages
 * preserving exact aspect ratio per page across Latin, Devanagari, Arabic/RTL, and CJK scripts.
 */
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

export function hasDevanagariScript(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function buildUnicodeCanvasFont(
  weight: string | number,
  sizePx: number,
  sampleText: string,
  italic = false
): string {
  const prefix = `${italic ? 'italic ' : ''}${weight} ${sizePx}px`;
  if (hasDevanagariScript(sampleText)) {
    return `${prefix} "Noto Sans Devanagari", "Noto Serif Devanagari", "Kohinoor Devanagari", "Nirmala UI", "Mangal", "Noto Sans", system-ui, sans-serif`;
  }
  if (/[\u0980-\u09FF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Bengali", "Kohinoor Bangla", "Nirmala UI", "Vrinda", system-ui, sans-serif`;
  }
  if (/[\u0B80-\u0BFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Tamil", "Tamil MN", "Nirmala UI", "Latha", system-ui, sans-serif`;
  }
  if (/[\u0C00-\u0C7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Telugu", "Kohinoor Telugu", "Nirmala UI", "Gautami", system-ui, sans-serif`;
  }
  if (/[\u0A80-\u0AFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Gujarati", "Kohinoor Gujarati", "Nirmala UI", "Shruti", system-ui, sans-serif`;
  }
  if (/[\u0A00-\u0A7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Gurmukhi", "Gurmukhi MN", "Nirmala UI", "Raavi", system-ui, sans-serif`;
  }
  if (/[\u0C80-\u0CFF]/.test(sampleText)) {
    return `${prefix} "Noto Sans Kannada", "Kannada MN", "Nirmala UI", "Tunga", system-ui, sans-serif`;
  }
  if (/[\u0D00-\u0D7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Malayalam", "Malayalam MN", "Nirmala UI", "Kartika", system-ui, sans-serif`;
  }
  if (/[\u0B00-\u0B7F]/.test(sampleText)) {
    return `${prefix} "Noto Sans Oriya", "Oriya MN", "Nirmala UI", "Kalinga", system-ui, sans-serif`;
  }
  if (hasRtlScript(sampleText)) {
    return `${prefix} "Noto Naskh Arabic", "Noto Sans Arabic", "Geeza Pro", "Tahoma", system-ui, sans-serif`;
  }
  return `${prefix} "Source Serif 4", "Noto Serif", "Noto Sans Devanagari", "Noto Naskh Arabic", "Nirmala UI", "Noto Sans", Georgia, serif`;
}

export async function ensureUnicodePdfFontsReady(sampleText = ''): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    const loaders: Array<Promise<unknown>> = [document.fonts.ready];
    if (hasDevanagariScript(sampleText)) {
      loaders.push(document.fonts.load('400 18px "Noto Sans Devanagari"'));
      loaders.push(document.fonts.load('700 24px "Noto Sans Devanagari"'));
    }
    if (hasRtlScript(sampleText)) {
      loaders.push(document.fonts.load('400 18px "Noto Naskh Arabic"'));
      loaders.push(document.fonts.load('700 24px "Noto Naskh Arabic"'));
    }
    await Promise.race([
      Promise.allSettled(loaders),
      new Promise((resolve) => setTimeout(resolve, 1800)),
    ]);
  } catch {
    // Continue with system fallback fonts if font loading fails offline
  }
}

export function exportSectionsToPdfBlob(
  title: string,
  subtitle: string,
  sections: PdfExportSection[],
  onProgress?: (pct: number) => void
): Blob {
  const PAGE_W = 1190;
  const PAGE_H = 1684;
  const MARGIN_X = 96;
  const MARGIN_Y = 104;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;

  const pages: Array<{ bytes: Uint8Array; width: number; height: number }> = [];

  const createPageCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FBF9F5';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    return { canvas, ctx };
  };

  let { canvas, ctx } = createPageCanvas();
  let y = MARGIN_Y;

  const commitPage = () => {
    ctx.font = '400 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = '#78716C';
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    ctx.fillText(`BhashaBook · Page ${pages.length + 1}`, PAGE_W / 2, PAGE_H - 46);
    ctx.textAlign = 'left';

    const jpgUrl = canvas.toDataURL('image/jpeg', 0.88);
    pages.push({
      bytes: dataUrlToUint8Array(jpgUrl),
      width: PAGE_W,
      height: PAGE_H,
    });
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > PAGE_H - MARGIN_Y) {
      commitPage();
      const next = createPageCanvas();
      canvas = next.canvas;
      ctx = next.ctx;
      y = MARGIN_Y;
    }
  };

  const titleRtl = hasRtlScript(title);
  ctx.direction = titleRtl ? 'rtl' : 'ltr';
  ctx.textAlign = titleRtl ? 'right' : 'left';
  ctx.fillStyle = '#1C1917';
  ctx.font = buildUnicodeCanvasFont(700, 42, title);
  const titleLines = wrapCanvasLines(ctx, title, CONTENT_W);
  for (const line of titleLines) {
    ensureSpace(54);
    ctx.direction = titleRtl ? 'rtl' : 'ltr';
    ctx.textAlign = titleRtl ? 'right' : 'left';
    ctx.fillStyle = '#1C1917';
    ctx.font = buildUnicodeCanvasFont(700, 42, title);
    ctx.fillText(line, titleRtl ? PAGE_W - MARGIN_X : MARGIN_X, y);
    y += 52;
  }

  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#57534E';
  ctx.font = buildUnicodeCanvasFont(400, 24, subtitle);
  ctx.fillText(subtitle, MARGIN_X, y + 6);
  y += 38;

  ctx.strokeStyle = '#D6CEBE';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, y);
  ctx.lineTo(PAGE_W - MARGIN_X, y);
  ctx.stroke();
  y += 46;

  sections.forEach((sec, sIdx) => {
    ensureSpace(90);
    const secHeadRtl = Boolean(sec.rtl || hasRtlScript(sec.heading));
    const headFont = buildUnicodeCanvasFont(600, 30, sec.heading);
    ctx.font = headFont;
    const headLines = wrapCanvasLines(ctx, sec.heading, CONTENT_W);
    for (const hLine of headLines) {
      ensureSpace(44);
      ctx.direction = secHeadRtl ? 'rtl' : 'ltr';
      ctx.textAlign = secHeadRtl ? 'right' : 'left';
      ctx.fillStyle = '#9A3412';
      ctx.font = headFont;
      ctx.fillText(hLine, secHeadRtl ? PAGE_W - MARGIN_X : MARGIN_X, y);
      y += 40;
    }
    y += 14;

    for (const para of sec.paragraphs) {
      const paraRtl = Boolean(sec.rtl || hasRtlScript(para));
      const paraFont = buildUnicodeCanvasFont(400, 24, para);
      ctx.font = paraFont;
      const pLines = wrapCanvasLines(ctx, para, CONTENT_W);
      for (const pLine of pLines) {
        ensureSpace(38);
        ctx.direction = paraRtl ? 'rtl' : 'ltr';
        ctx.textAlign = paraRtl ? 'right' : 'left';
        ctx.fillStyle = '#1C1917';
        ctx.font = paraFont;
        ctx.fillText(pLine, paraRtl ? PAGE_W - MARGIN_X : MARGIN_X, y);
        y += 36;
      }
      y += 18;
    }
    y += 22;
    onProgress?.(Math.round(((sIdx + 1) / Math.max(1, sections.length)) * 90));
  });

  commitPage();
  onProgress?.(100);
  return assemblePdfFromJpegs(pages);
}

/**
 * Compiles one or more scanned page images into a crisp, multi-page PDF Blob.
 * If only metadata/cover exists, produces a clean archival record PDF.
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
    try {
      const bitmap = await createImageBitmap(blob);
      const srcW = Math.max(1, bitmap.width);
      const srcH = Math.max(1, bitmap.height);
      const minScale = srcW < 200 ? 200 / srcW : 1;
      const canvas = document.createElement('canvas');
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
      bitmap.close?.();
    } catch {
      // Skip unreadable scan frame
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

  return assemblePdfFromJpegs(pages);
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
  const pdfDoc = await pdfjsLib.getDocument(
    buildPdfDocumentParams(new Uint8Array(buffer.slice(0)))
  ).promise;

  const startPage = Math.max(1, pageRange?.start ?? 1);
  const endPage = Math.min(pdfDoc.numPages, pageRange?.end ?? pdfDoc.numPages);
  const totalPages = Math.max(1, endPage - startPage + 1);
  const targetMeta = findWorldLanguage(targetLang);
  const isRtl = Boolean(targetMeta?.rtl);
  const sampleHint =
    targetLang === 'hi' || targetLang === 'mr' || targetLang === 'ne' || targetLang === 'sa'
      ? '\u0905'
      : isRtl
      ? '\u0627'
      : '';
  await ensureUnicodePdfFontsReady(sampleHint);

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
          let fontSize = b.fontSize;
          let wrapped: string[] = [];
          const maxBoxWidth = Math.max(24, b.width);
          const maxAllowedHeight = Math.max(b.height * 1.25, b.fontSize * 1.4);

          while (fontSize >= 7) {
            ctx.font = buildUnicodeCanvasFont(400, Number(fontSize.toFixed(1)), tText);
            wrapped = wrapCanvasLines(ctx, tText, maxBoxWidth);
            const neededH = wrapped.length * fontSize * 1.18;
            if (neededH <= maxAllowedHeight || fontSize <= 7.5) break;
            fontSize -= 0.75;
          }

          const blockRtl = isRtl || hasRtlScript(tText);
          ctx.fillStyle = isDarkBg ? '#FBF9F5' : '#1C1917';
          ctx.direction = blockRtl ? 'rtl' : 'ltr';
          ctx.textAlign = b.textAlign === 'center' ? 'center' : blockRtl ? 'right' : 'left';
          const drawX =
            b.textAlign === 'center'
              ? b.x + maxBoxWidth / 2
              : blockRtl
              ? b.x + maxBoxWidth
              : b.x;
          let drawY = b.y + fontSize * 0.92;
          const lineStep = fontSize * 1.16;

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

      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    (pdfDoc as unknown as { destroy?: () => Promise<void> })?.destroy?.().catch(() => {});
  }

  onProgress?.(98, 'Assembling layout-preserved PDF…');
  const blob = assemblePdfFromJpegs(pagesOut);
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

function wrapMonoOrSerifWords(text: string, maxChars: number): string[] {
  const hardLines = text.split('\n');
  const out: string[] = [];
  for (const rawLine of hardLines) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const candidate = cur ? `${cur} ${w}` : w;
      if (candidate.length > maxChars && cur) {
        out.push(cur);
        cur = w;
      } else {
        cur = candidate;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

export interface NativeBookPdfPackage {
  pdfBlob: Blob;
  totalPages: number;
  pageParagraphs: string[][];
  chapterRanges: Array<{ startPage: number; endPage: number }>;
}

function isPredominantlyNonLatin(
  bookTitle: string,
  chapters: Array<{ title: string; paragraphs: string[] }>
): boolean {
  const sample = `${bookTitle} ${chapters
    .slice(0, 4)
    .map((c) => `${c.title} ${c.paragraphs.slice(0, 4).join(' ')}`)
    .join(' ')}`.slice(0, 2000);
  const cleaned = sample.replace(/\s+/g, '');
  if (!cleaned) return false;
  const nonWinAnsi = (cleaned.match(/[^\x20-\x7E\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/g) || []).length;
  return nonWinAnsi / cleaned.length > 0.12;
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

  const renderedPages: Array<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; paragraphs: string[] }> = [];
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

  let cur = startNewPage();
  let isFirstPage = true;
  const MAX_CANVAS_PAGES = 600;

  for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
    if (renderedPages.length >= MAX_CANVAS_PAGES) {
      const lastPage = Math.max(1, renderedPages.length);
      chapterRanges.push({ startPage: lastPage, endPage: lastPage });
      continue;
    }

    if (cIdx > 0 && cur.paragraphs.length > 0) {
      renderedPages.push({ canvas: cur.canvas, ctx: cur.ctx, paragraphs: cur.paragraphs });
      cur = startNewPage();
      isFirstPage = false;
    }

    const startPage = renderedPages.length + 1;

    if (isFirstPage) {
      const titleRtl = hasRtlScript(bookTitle);
      cur.ctx.direction = titleRtl ? 'rtl' : 'ltr';
      cur.ctx.textAlign = titleRtl ? 'right' : 'left';
      cur.ctx.font = buildUnicodeCanvasFont(700, 28, bookTitle);
      cur.ctx.fillStyle = '#9A3412';
      for (const ln of wrapCanvasLines(cur.ctx, bookTitle, CONTENT_W)) {
        cur.ctx.fillText(ln, titleRtl ? PAGE_W - MARGIN_X : MARGIN_X, cur.y);
        cur.y += 34;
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
      cur.ctx.fillText(ln, chTitleRtl ? PAGE_W - MARGIN_X : MARGIN_X, cur.y);
      cur.y += 28;
    }
    cur.y += 10;

    for (const para of chapters[cIdx].paragraphs) {
      const paraRtl = hasRtlScript(para);
      const paraFont = buildUnicodeCanvasFont(400, 18, para);
      cur.ctx.font = paraFont;
      const lines = wrapCanvasLines(cur.ctx, para, CONTENT_W);
      let pushedPara = false;
      for (const ln of lines) {
        if (cur.y > PAGE_H - 110) {
          if (renderedPages.length + 1 >= MAX_CANVAS_PAGES) break;
          renderedPages.push({ canvas: cur.canvas, ctx: cur.ctx, paragraphs: cur.paragraphs });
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
        cur.y += 27;
      }
      cur.y += 12;
      if (renderedPages.length >= MAX_CANVAS_PAGES) break;
    }

    const endPage = renderedPages.length + 1;
    chapterRanges.push({ startPage, endPage });
  }

  if (cur.paragraphs.length > 0 || renderedPages.length === 0) {
    renderedPages.push({ canvas: cur.canvas, ctx: cur.ctx, paragraphs: cur.paragraphs });
  }

  const totalPages = renderedPages.length;
  const jpegPages = renderedPages.map((pg, idx) => {
    pg.ctx.strokeStyle = '#D6CEBE';
    pg.ctx.lineWidth = 1;
    pg.ctx.beginPath();
    pg.ctx.moveTo(MARGIN_X, PAGE_H - 86);
    pg.ctx.lineTo(PAGE_W - MARGIN_X, PAGE_H - 86);
    pg.ctx.stroke();

    pg.ctx.direction = 'ltr';
    pg.ctx.font = '400 14px "Plus Jakarta Sans", system-ui, sans-serif';
    pg.ctx.fillStyle = '#57534E';
    pg.ctx.textAlign = 'center';
    pg.ctx.fillText(`Page ${idx + 1} of ${totalPages}`, PAGE_W / 2, PAGE_H - 58);
    pg.ctx.textAlign = 'left';

    const jpgUrl = pg.canvas.toDataURL('image/jpeg', 0.85);
    return {
      bytes: dataUrlToUint8Array(jpgUrl),
      width: PAGE_W,
      height: PAGE_H,
    };
  });

  return {
    pdfBlob: assemblePdfFromJpegs(jpegPages),
    totalPages,
    pageParagraphs: renderedPages.map((p) => (p.paragraphs.length > 0 ? p.paragraphs : [''])),
    chapterRanges,
  };
}

// Compact Adobe Times-Roman / Times-Bold / Times-Italic glyph width estimator (in 1000ths of an em)
function charWidthTimes(ch: string, bold = false): number {
  const code = ch.charCodeAt(0);
  if (ch === ' ') return 250;
  if ('iIljtf!|.,;:\'`"'.includes(ch)) return bold ? 315 : 280;
  if ('r-()[]/\\'.includes(ch)) return bold ? 380 : 340;
  if ('mwMWGOQ@#%&'.includes(ch)) return bold ? 860 : 790;
  if (code >= 65 && code <= 90) return bold ? 730 : 680; // Uppercase A-Z
  if (code >= 48 && code <= 57) return 510; // Digits 0-9
  return bold ? 530 : 495; // Lowercase & general Latin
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

/**
 * Generates a professionally typeset, fully paginated vector Type1 PDF 1.4 book document
 * with authentic book margins, wrapped title/author metadata, full-width justified paragraphs,
 * running headers, decorative rules, page numbers, and exact per-page paragraph mapping.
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

  if (typeof document !== 'undefined' && isPredominantlyNonLatin(bookTitle, safeChapters)) {
    return createUnicodeBookPdfWithMapping(bookTitle, author, safeChapters);
  }

  const displayTitle = formatReadableBookTitle(bookTitle);
  const cleanAuthor = (author || 'Unknown Author').replace(/\s+/g, ' ').trim();

  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN_X = 64;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 467pt
  const MIN_Y = 92;

  interface PageAccum {
    ops: string[];
    paragraphs: string[];
  }

  const pages: PageAccum[] = [];
  const chapterRanges: Array<{ startPage: number; endPage: number }> = [];

  const beginPage = (pageNum: number, omitHeader = false): { page: PageAccum; y: number } => {
    const ops: string[] = [];
    // Warm archival cream paper background
    ops.push(`0.984 0.976 0.961 rg 0 0 ${PAGE_W} ${PAGE_H} re f`);
    // Subtle book border frame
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

    // Chapter Title (only print generic Part N if not redundant, or render cleanly wrapped)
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

    // Body prose with exact measured widths, full-width book justification, and per-page paragraph tracking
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
