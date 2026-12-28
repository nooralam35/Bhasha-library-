import { isLegacySyntheticBookPdf } from './documentMetadata';

export { isLegacySyntheticBookPdf };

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

export function wrapCanvasLines(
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

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function uint8ToBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

export function assemblePdfFromJpegs(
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
 * for imported TXT/EPUB books stored in IndexedDB without loading pdf-lib/fontkit.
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
