import * as pdfjsLib from 'pdfjs-dist';
import { preserveAndRepairDevanagari } from '../utils/devanagariIntegrity';

export interface PdfLayoutBlock {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  maxHeight: number;
  fontSize: number;
  fixedFontSize: number;
  text: string;
  lineCount: number;
  isRtl?: boolean;
  textAlign?: 'left' | 'center' | 'right';
}

export interface RawLayoutSpan {
  str: string;
  x: number;
  baselineY: number;
  topY: number;
  width: number;
  height: number;
  fontSize: number;
}

export interface ColumnGutter {
  start: number;
  end: number;
  mid: number;
}

const LIST_START_RE = /^\s*(?:[-*•▪▸‣]|\(?\d{1,3}\s*[-–.)]|\(?[a-zA-Z][.)])\s+/;
const RTL_CHAR_RE = /[\u0590-\u08FF\uFB50-\uFEFF]/g;
const LTR_LETTER_RE = /[A-Za-z\u00C0-\u024F\u0900-\u097F\u0980-\u0DFF]/g;
const PURE_ASCII_NUM_OR_PUNCT_RE = /^\s*[()\[\]{}\-–—.,:/\\•*·\s\d]+\s*$/;

function isMostlyRtlText(text: string): boolean {
  const rtlMatches = text.match(RTL_CHAR_RE);
  if (!rtlMatches || rtlMatches.length === 0) return false;
  const ltrMatches = text.match(LTR_LETTER_RE);
  return rtlMatches.length >= (ltrMatches ? ltrMatches.length : 0);
}

/**
 * Detects persistent vertical column gutters across the page so multi-column articles,
 * side-by-side bilingual texts, and parallel tables are never collapsed across gutters.
 */
export function detectPageColumnGutters(
  spans: RawLayoutSpan[],
  pageWidth: number
): ColumnGutter[] {
  if (!spans || spans.length < 4 || pageWidth <= 40) return [];

  const sortedFonts = spans
    .filter((s) => s.str.trim().length > 0)
    .map((s) => s.fontSize)
    .sort((a, b) => a - b);
  const medFont = sortedFonts[Math.floor(sortedFonts.length / 2)] || 12;

  const narrowSpans = spans.filter((s) => {
    if (s.width <= 1 || s.width >= pageWidth * 0.78 || s.str.trim().length === 0) return false;
    // Skip page-centered titles/banners so full-width headings never mask column gutters below them
    if (s.fontSize >= medFont * 1.28) return false;
    const leftMargin = Math.max(0, s.x);
    const rightMargin = Math.max(0, pageWidth - (s.x + s.width));
    if (s.width >= pageWidth * 0.44 && Math.abs(leftMargin - rightMargin) <= pageWidth * 0.07) {
      return false;
    }
    return true;
  });
  if (narrowSpans.length < 4) return [];

  const bucketCount = Math.max(80, Math.min(360, Math.round(pageWidth / 2)));
  const bucketWidth = pageWidth / bucketCount;
  const occupancy = new Uint16Array(bucketCount);

  let minLeft = pageWidth;
  let maxRight = 0;
  let fontSum = 0;
  for (const s of narrowSpans) {
    const sLeft = Math.max(0, s.x);
    const sRight = Math.min(pageWidth, s.x + s.width);
    if (sRight <= sLeft) continue;
    minLeft = Math.min(minLeft, sLeft);
    maxRight = Math.max(maxRight, sRight);
    fontSum += s.fontSize;

    const bStart = Math.max(0, Math.floor(sLeft / bucketWidth));
    const bEnd = Math.min(bucketCount - 1, Math.floor((sRight - 0.01) / bucketWidth));
    for (let b = bStart; b <= bEnd; b++) {
      occupancy[b] += 1;
    }
  }

  const avgFont = fontSum / Math.max(1, narrowSpans.length);
  const minGutterWidth = Math.max(avgFont * 0.62, pageWidth * 0.0085);
  const startBucket = Math.min(bucketCount - 1, Math.ceil((minLeft + avgFont * 1.5) / bucketWidth));
  const endBucket = Math.max(0, Math.floor((maxRight - avgFont * 1.5) / bucketWidth));
  if (endBucket <= startBucket) return [];

  const gutters: ColumnGutter[] = [];
  let runStart = -1;
  for (let b = startBucket; b <= endBucket; b++) {
    if (occupancy[b] === 0) {
      if (runStart === -1) runStart = b;
    } else if (runStart !== -1) {
      const startX = runStart * bucketWidth;
      const endX = b * bucketWidth;
      if (endX - startX >= minGutterWidth) {
        // Verify meaningful multi-line content exists on BOTH sides of this gutter
        let leftLines = 0;
        let rightLines = 0;
        for (const s of narrowSpans) {
          if (s.x + s.width <= startX + 2) leftLines++;
          else if (s.x >= endX - 2) rightLines++;
        }
        if (leftLines >= 2 && rightLines >= 2) {
          gutters.push({ start: startX, end: endX, mid: (startX + endX) * 0.5 });
        }
      }
      runStart = -1;
    }
  }

  return gutters;
}

/**
 * Groups positioned spans into column-preserving layout blocks in viewport pixel coordinates.
 * Strictly respects multi-column gutters, side-by-side bilingual blocks, and independent column stacking.
 */
export function buildLayoutBlocksFromSpans(
  rawSpans: RawLayoutSpan[],
  pageWidth: number,
  pageHeight: number
): PdfLayoutBlock[] {
  if (!rawSpans || rawSpans.length === 0) return [];

  const spans = [...rawSpans];
  const columnGutters = detectPageColumnGutters(spans, pageWidth);
  const crossesGutter = (left: number, right: number): ColumnGutter | null => {
    for (const g of columnGutters) {
      if (left < g.mid - 1 && right > g.mid + 1) {
        return g;
      }
    }
    return null;
  };

  // Bucket spans into horizontal visual rows sorted top-to-bottom
  spans.sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  const rows: Array<{ baselineY: number; maxFont: number; items: RawLayoutSpan[] }> = [];
  for (const sp of spans) {
    const lastRow = rows[rows.length - 1];
    if (
      lastRow &&
      Math.abs(sp.baselineY - lastRow.baselineY) <= Math.max(lastRow.maxFont, sp.fontSize) * 0.48
    ) {
      lastRow.items.push(sp);
      lastRow.maxFont = Math.max(lastRow.maxFont, sp.fontSize);
      lastRow.baselineY =
        (lastRow.baselineY * (lastRow.items.length - 1) + sp.baselineY) / lastRow.items.length;
    } else {
      rows.push({ baselineY: sp.baselineY, maxFont: sp.fontSize, items: [sp] });
    }
  }

  // Step 1: Within each horizontal row, split by column gaps/gutters and order spans in true LTR or RTL reading direction
  interface LineSeg {
    x: number;
    right: number;
    topY: number;
    baselineY: number;
    bottomY: number;
    fontSize: number;
    text: string;
    isRtl: boolean;
    rowIndex: number;
  }

  const lineSegments: LineSeg[] = [];

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    const ltrSorted = [...row.items].sort((a, b) => a.x - b.x);
    const colChunks: RawLayoutSpan[][] = [];
    for (const sp of ltrSorted) {
      const activeChunk = colChunks[colChunks.length - 1];
      if (!activeChunk) {
        colChunks.push([sp]);
        continue;
      }
      const prevRight = Math.max(...activeChunk.map((c) => c.x + c.width));
      const gap = sp.x - prevRight;
      const prevItem = activeChunk[activeChunk.length - 1];
      const maxFont = Math.max(sp.fontSize, prevItem.fontSize);
      const minFont = Math.min(sp.fontSize, prevItem.fontSize);
      const fontRatioJump = maxFont / Math.max(1, minFont) >= 1.18;
      const prevRtl = isMostlyRtlText(activeChunk.map((c) => c.str).join(' '));
      const nextRtl = isMostlyRtlText(sp.str);
      const gapCrossesGutter = Boolean(crossesGutter(prevRight - 1, sp.x + 1));

      const shouldSplitColumn =
        gap > Math.max(minFont * 1.32, 9) ||
        (fontRatioJump && gap >= minFont * 0.55) ||
        (gapCrossesGutter && gap >= minFont * 0.35) ||
        (prevRtl !== nextRtl && gap > minFont * 0.75);

      if (!shouldSplitColumn) {
        activeChunk.push(sp);
      } else {
        colChunks.push([sp]);
      }
    }

    const rowSegments: LineSeg[] = [];
    for (const chunk of colChunks) {
      const chunkRawText = chunk.map((c) => c.str).join(' ');
      const chunkIsRtl = isMostlyRtlText(chunkRawText);

      // Sort RTL chunks right-to-left (descending horizontal midpoint) so Arabic lines read in true logical order
      const ordered = chunkIsRtl
        ? [...chunk].sort((a, b) => b.x + b.width * 0.5 - (a.x + a.width * 0.5))
        : chunk;

      let text = '';
      let minX = ordered[0].x;
      let maxRight = ordered[0].x + ordered[0].width;
      let topY = ordered[0].topY;
      let bottomY = ordered[0].topY + ordered[0].height;
      let fontSum = 0;

      for (let idx = 0; idx < ordered.length; idx++) {
        const sp = ordered[idx];
        fontSum += sp.fontSize;
        minX = Math.min(minX, sp.x);
        maxRight = Math.max(maxRight, sp.x + sp.width);
        topY = Math.min(topY, sp.topY);
        bottomY = Math.max(bottomY, sp.topY + sp.height);

        if (idx === 0) {
          text = sp.str.replace(/^\s+/, '');
        } else {
          const prev = ordered[idx - 1];
          const gap = chunkIsRtl
            ? prev.x - (sp.x + sp.width)
            : sp.x - (prev.x + prev.width);
          const needsSpace =
            gap > sp.fontSize * 0.14 && !/\s$/.test(text) && !/^\s/.test(sp.str);
          text += (needsSpace ? ' ' : '') + sp.str;
        }
      }

      const cleanedText = text.replace(/\s+/g, ' ').trim();
      if (!cleanedText || PURE_ASCII_NUM_OR_PUNCT_RE.test(cleanedText)) continue;

      rowSegments.push({
        x: minX,
        right: maxRight,
        topY,
        baselineY: row.baselineY,
        bottomY,
        fontSize: fontSum / ordered.length,
        text: cleanedText,
        isRtl: chunkIsRtl,
        rowIndex: rowIdx,
      });
    }

    // Preserve visual RTL column reading order on multi-column RTL rows
    if (rowSegments.length > 1 && rowSegments.some((s) => s.isRtl)) {
      rowSegments.sort((a, b) => b.x - a.x);
    }
    lineSegments.push(...rowSegments);
  }

  // Track segments per horizontal row so vertical merging never jumps across side-by-side column boundaries
  const rowHasMultiSegments = new Map<number, LineSeg[]>();
  for (const seg of lineSegments) {
    const arr = rowHasMultiSegments.get(seg.rowIndex) || [];
    arr.push(seg);
    rowHasMultiSegments.set(seg.rowIndex, arr);
  }

  // Step 2: Merge contiguous lines within the same column & font-size band (supporting left, right, and center alignment,
  // first-line book paragraph indents, and soft-hyphen de-hyphenation)
  const blocks: PdfLayoutBlock[] = [];
  const blockMeta: Array<{ bodyLeftX: number; lastRight: number; lastText: string }> = [];

  for (const seg of lineSegments) {
    if (!seg.text.trim()) continue;
    const segWidth = Math.max(12, seg.right - seg.x);
    const sameRowSegs = rowHasMultiSegments.get(seg.rowIndex) || [seg];
    let matchedIndex = -1;

    if (!LIST_START_RE.test(seg.text)) {
      for (let i = blocks.length - 1; i >= Math.max(0, blocks.length - 16); i--) {
        const cand = blocks[i];
        const meta = blockMeta[i];
        if (cand.text.length >= 2600) continue;
        if (Boolean(cand.isRtl) !== seg.isRtl) continue;

        const verticalGap = seg.topY - (cand.y + cand.height);
        if (verticalGap < -seg.fontSize * 0.35 || verticalGap > seg.fontSize * 0.88) continue;

        const fontRatio = seg.fontSize / Math.max(1, cand.fontSize);
        if (fontRatio < 0.85 || fontRatio > 1.18) continue;

        const candRight = cand.x + cand.width;
        const overlap = Math.min(candRight, seg.right) - Math.max(cand.x, seg.x);
        const minW = Math.min(cand.width, segWidth);

        // Guard 1: Never merge a narrow column line with a page-wide spanning title/header above columns
        if (cand.width > segWidth * 1.75 && sameRowSegs.length > 1) continue;
        if (cand.width > pageWidth * 0.65 && segWidth < pageWidth * 0.45 && sameRowSegs.length > 1) {
          continue;
        }

        // Guard 2: Never merge if the resulting horizontal bounds cross a gutter that neither spans individually
        const mergedLeft = Math.min(cand.x, seg.x);
        const mergedRight = Math.max(candRight, seg.right);
        const mergedCrossesGutter = crossesGutter(mergedLeft, mergedRight);
        if (
          mergedCrossesGutter &&
          !crossesGutter(cand.x, candRight) &&
          !crossesGutter(seg.x, seg.right)
        ) {
          continue;
        }

        // Guard 3: Never merge if another sibling segment on the exact same row sits inside candidate's X-range
        const siblingConflicts = sameRowSegs.some(
          (other) =>
            other !== seg &&
            Math.min(candRight, other.right) - Math.max(cand.x, other.x) > Math.min(cand.width, other.right - other.x) * 0.25
        );
        if (siblingConflicts) continue;

        // Guard 4: Detect standard book-paragraph first-line indent when paragraphs have zero extra blank line spacing
        const indentAmount = seg.x - meta.bodyLeftX;
        const looksLikeIndentedParaStart =
          !seg.isRtl &&
          cand.lineCount >= 1 &&
          indentAmount >= seg.fontSize * 0.65 &&
          indentAmount <= Math.max(seg.fontSize * 4.5, cand.width * 0.25) &&
          (/[.!?।॥"'”’):]$/.test(meta.lastText.trim()) ||
            meta.lastRight < candRight - seg.fontSize * 1.4 ||
            cand.width > segWidth * 1.05);
        if (looksLikeIndentedParaStart) continue;

        const alignedLeft = Math.abs(seg.x - meta.bodyLeftX) <= seg.fontSize * 2.1;
        const alignedRight = Math.abs(candRight - seg.right) <= seg.fontSize * 2.1;
        const alignedCenter =
          Math.abs(cand.x + cand.width / 2 - (seg.x + segWidth / 2)) <= seg.fontSize * 1.4;
        const sameColumn =
          overlap > minW * 0.38 ||
          ((alignedLeft || alignedRight || alignedCenter) && overlap >= -seg.fontSize * 0.5);

        if (sameColumn) {
          matchedIndex = i;
          break;
        }
      }
    }

    if (matchedIndex >= 0) {
      const matchedBlock = blocks[matchedIndex];
      const meta = blockMeta[matchedIndex];
      const rightEdge = Math.max(matchedBlock.x + matchedBlock.width, seg.right);
      matchedBlock.x = Math.min(matchedBlock.x, seg.x);
      matchedBlock.width = rightEdge - matchedBlock.x;
      matchedBlock.height = Math.max(matchedBlock.height, seg.bottomY - matchedBlock.y);

      const segText = seg.text.trim();
      const prevTrim = matchedBlock.text.trimEnd();
      const dehyphenate =
        /[A-Za-z\u00C0-\u024F]{2,}-$/.test(prevTrim) &&
        /^[a-z\u00C0-\u024F]/.test(segText);
      matchedBlock.text = dehyphenate
        ? `${prevTrim.slice(0, -1)}${segText}`
        : `${prevTrim} ${segText}`;
      matchedBlock.lineCount += 1;

      if (seg.x < meta.bodyLeftX) {
        meta.bodyLeftX = seg.x;
      }
      meta.lastRight = seg.right;
      meta.lastText = segText;
    } else {
      blocks.push({
        index: blocks.length,
        x: seg.x,
        y: seg.topY,
        width: Math.max(16, seg.right - seg.x),
        height: Math.max(10, seg.bottomY - seg.topY),
        maxHeight: Math.max(12, seg.bottomY - seg.topY),
        fontSize: seg.fontSize,
        fixedFontSize: seg.fontSize,
        text: seg.text.trim(),
        lineCount: 1,
        isRtl: seg.isRtl,
        textAlign: seg.isRtl ? 'right' : 'left',
      });
      blockMeta.push({
        bodyLeftX: seg.x,
        lastRight: seg.right,
        lastText: seg.text.trim(),
      });
    }
  }

  // Step 3: Normalize body font size, detect centered headings, and enforce column-safe maxHeight clearance
  const bodyBlocks = blocks.filter((b) => b.lineCount >= 2 || b.text.length > 45);
  let medianBodyFont = 0;
  if (bodyBlocks.length > 0) {
    const sortedSizes = bodyBlocks.map((b) => b.fontSize).sort((a, b) => a - b);
    medianBodyFont = sortedSizes[Math.floor(sortedSizes.length / 2)];
  }

  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (medianBodyFont > 0) {
      const ratio = cur.fontSize / medianBodyFont;
      cur.fixedFontSize = ratio >= 0.88 && ratio <= 1.12 ? medianBodyFont : cur.fontSize;
    }

    const blockCenter = cur.x + cur.width / 2;
    const pageCenter = pageWidth / 2;
    const isCenteredHeading =
      cur.width < pageWidth * 0.62 &&
      cur.lineCount <= 3 &&
      cur.y < pageHeight * 0.8 &&
      !LIST_START_RE.test(cur.text) &&
      Math.abs(blockCenter - pageCenter) <= pageWidth * 0.065;

    if (isCenteredHeading) {
      cur.textAlign = 'center';
    } else if (cur.isRtl) {
      cur.textAlign = 'right';
    } else {
      cur.textAlign = 'left';
    }

    const bottomMarginLimit =
      cur.y + cur.height <= pageHeight * 0.915
        ? pageHeight * 0.922
        : pageHeight - 16;

    let nextY = bottomMarginLimit;
    for (let j = i + 1; j < blocks.length; j++) {
      const nxt = blocks[j];
      if (nxt.y <= cur.y + cur.height * 0.5) continue;
      const horizOverlap =
        Math.min(cur.x + cur.width, nxt.x + nxt.width) - Math.max(cur.x, nxt.x);
      const minWidth = Math.min(cur.width, nxt.width);
      // Only constrain maxHeight against blocks genuinely stacked in the same column
      if (horizOverlap > Math.max(8, minWidth * 0.35)) {
        nextY = Math.min(nextY, nxt.y - 3);
        break;
      }
    }

    const clearance = Math.max(cur.height, nextY - cur.y);
    const maxAllowedGrowth = isCenteredHeading
      ? cur.height * 1.24 + 4
      : cur.y > pageHeight * 0.82
        ? cur.height * 1.28 + 4
        : cur.height * 1.38 + 6;
    cur.maxHeight = Math.max(cur.height, Math.min(clearance, maxAllowedGrowth));
  }

  return blocks;
}

/**
 * Extracts visually coherent text blocks (respecting RTL/LTR reading order, multi-column gaps,
 * font changes, list items, centered headings, and frame-safe bounding clearance) in viewport pixel coordinates.
 */
export async function extractPageLayoutBlocks(
  page: pdfjsLib.PDFPageProxy,
  viewport: pdfjsLib.PageViewport
): Promise<PdfLayoutBlock[]> {
  const content = await page.getTextContent();
  const spans: RawLayoutSpan[] = [];

  for (const rawItem of content.items as Array<{
    str?: string;
    transform?: number[];
    width?: number;
    height?: number;
  }>) {
    if (!rawItem.str || !Array.isArray(rawItem.transform)) continue;
    const normalized = preserveAndRepairDevanagari(
      rawItem.str
        .normalize('NFC')
        .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    );
    if (!normalized.trim()) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
    const fontSize = Math.max(
      7,
      Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || (rawItem.height || 10) * viewport.scale
    );

    // Trim leading/trailing whitespace width from raw PDF spans so trailing spaces don't bridge column gutters
    const rawLen = rawItem.str.length;
    const leadSpaces = rawLen - rawItem.str.trimStart().length;
    const trailSpaces = rawLen - rawItem.str.trimEnd().length;
    const rawW = Math.max(fontSize * 0.35, Math.abs((rawItem.width || 0) * viewport.scale));
    const charW = rawLen > 0 ? rawW / rawLen : 0;
    const leftTrim = charW > 0 && leadSpaces > 0 ? Math.min(rawW * 0.45, leadSpaces * charW * 0.75) : 0;
    const rightTrim = charW > 0 && trailSpaces > 0 ? Math.min(rawW * 0.45, trailSpaces * charW * 0.75) : 0;

    const w = Math.max(fontSize * 0.35, rawW - leftTrim - rightTrim);
    const h = fontSize * 1.18;
    const x = tx[4] + leftTrim;
    const baselineY = tx[5];
    const topY = baselineY - fontSize * 0.92;

    spans.push({
      str: normalized,
      x,
      baselineY,
      topY,
      width: w,
      height: h,
      fontSize,
    });
  }

  return buildLayoutBlocksFromSpans(spans, viewport.width, viewport.height);
}

/**
 * Estimates the page's dominant paper background color by sampling sparse margin and gutter points.
 */
export function samplePagePaperBackgroundRgb(
  ctx: CanvasRenderingContext2D
): { r: number; g: number; b: number; lum: number } {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  if (cw < 8 || ch < 8) return { r: 251, g: 249, b: 245, lum: 249 };

  const samples: Array<[number, number, number]> = [];
  const xs = [0.03, 0.06, 0.5, 0.94, 0.97].map((f) => Math.max(0, Math.min(cw - 1, Math.floor(cw * f))));
  const ys = [0.03, 0.08, 0.25, 0.5, 0.75, 0.92, 0.97].map((f) =>
    Math.max(0, Math.min(ch - 1, Math.floor(ch * f)))
  );

  for (const py of ys) {
    for (const px of xs) {
      const d = ctx.getImageData(px, py, 1, 1).data;
      samples.push([d[0], d[1], d[2]]);
    }
  }

  samples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const pick = samples[Math.floor(samples.length * 0.82)] || [251, 249, 245];
  const lum = 0.2126 * pick[0] + 0.7152 * pick[1] + 0.0722 * pick[2];
  return { r: pick[0], g: pick[1], b: pick[2], lum };
}

/**
 * Samples the clean outer-halo paper color around a block so text masking blends smoothly
 * without dark stain/stroke patches on light paper.
 */
export function sampleBlockBackgroundRgb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  paperBaseline?: { r: number; g: number; b: number; lum: number }
): { bg: string; isDarkBg: boolean } {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const sx = Math.max(0, Math.floor(x) - 5);
  const sy = Math.max(0, Math.floor(y) - 5);
  const ex = Math.min(cw - 1, Math.ceil(x + w) + 5);
  const ey = Math.min(ch - 1, Math.ceil(y + h) + 5);

  if (ex <= sx || ey <= sy) {
    return paperBaseline
      ? { bg: `rgb(${paperBaseline.r}, ${paperBaseline.g}, ${paperBaseline.b})`, isDarkBg: paperBaseline.lum < 128 }
      : { bg: '#FFFFFF', isDarkBg: false };
  }

  const samples: Array<[number, number, number]> = [];
  const stepX = Math.max(1, Math.floor((ex - sx) / 8));
  const stepY = Math.max(1, Math.floor((ey - sy) / 5));

  const readPx = (px: number, py: number) => {
    const d = ctx.getImageData(px, py, 1, 1).data;
    samples.push([d[0], d[1], d[2]]);
  };

  for (let px = sx; px <= ex; px += stepX) {
    readPx(px, sy);
    readPx(px, ey);
  }
  for (let py = sy; py <= ey; py += stepY) {
    readPx(sx, py);
    readPx(ex, py);
  }

  if (samples.length === 0) return { bg: '#FFFFFF', isDarkBg: false };

  // Prefer the cleanest brightest 86th-percentile outer ring pixel (un-inked paper margin)
  samples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const pick = samples[Math.floor(samples.length * 0.86)];
  const p92 = samples[Math.floor(samples.length * 0.92)];
  const lum = 0.2126 * pick[0] + 0.7152 * pick[1] + 0.0722 * pick[2];
  const p92Lum = 0.2126 * p92[0] + 0.7152 * p92[1] + 0.0722 * p92[2];

  // If the page is light paper, guard against localized ink stamps, ruled lines, or shadows turning a mask brown/dark
  if (
    paperBaseline &&
    paperBaseline.lum > 165 &&
    lum < 160 &&
    (p92Lum > 155 || w < cw * 0.55 || h < ch * 0.08)
  ) {
    return {
      bg: `rgb(${paperBaseline.r}, ${paperBaseline.g}, ${paperBaseline.b})`,
      isDarkBg: false,
    };
  }

  return {
    bg: `rgb(${pick[0]}, ${pick[1]}, ${pick[2]})`,
    isDarkBg: lum < 128,
  };
}

/**
 * Resolves overlapping overlay bounding boxes, adds gutter-aware scan-mask bleed within neighbor bounds
 * (without ever bleeding across side-by-side column gutters or clipping adjacent columns vertically),
 * normalizes impossible OCR font spikes while preserving multi-tier typography, and clamps maxHeight cleanly.
 */
export function normalizeOverlayBoundingBoxes<T extends PdfLayoutBlock>(
  blocks: T[],
  pageWidth: number,
  pageHeight: number
): T[] {
  if (!blocks || blocks.length === 0 || pageWidth <= 0 || pageHeight <= 0) return [];

  const padX = Math.min(8, Math.max(3, pageWidth * 0.006));
  const padY = Math.min(6, Math.max(3, pageHeight * 0.005));

  const cloned: T[] = blocks.map((b, idx) => {
    const origLeft = b.x;
    const origRight = b.x + b.width;
    let leftPad = padX;
    let rightPad = padX;

    // Never expand padX into an adjacent side-by-side column on an overlapping vertical band
    for (let j = 0; j < blocks.length; j++) {
      if (j === idx) continue;
      const other = blocks[j];
      const vertOverlap =
        Math.min(b.y + b.height, other.y + other.height) - Math.max(b.y, other.y);
      if (vertOverlap <= 2) continue;

      const otherRight = other.x + other.width;
      if (otherRight <= origLeft) {
        const gapLeft = origLeft - otherRight;
        leftPad = Math.min(leftPad, Math.max(0, (gapLeft - 2) * 0.5));
      } else if (other.x >= origRight) {
        const gapRight = other.x - origRight;
        rightPad = Math.min(rightPad, Math.max(0, (gapRight - 2) * 0.5));
      }
    }

    const x = Math.max(0, Math.min(pageWidth - 16, origLeft - leftPad));
    const y = Math.max(0, Math.min(pageHeight - 12, b.y - padY));
    const width = Math.max(16, Math.min(pageWidth - x, b.width + leftPad + rightPad));
    const height = Math.max(12, Math.min(pageHeight - y, b.height + padY * 2));
    return {
      ...b,
      x,
      y,
      width,
      height,
      maxHeight: Math.min(pageHeight - y, Math.max(height, b.maxHeight || height)),
    };
  });

  // Sort top-to-bottom, left-to-right per horizontal row
  cloned.sort((a, b) => {
    const band = Math.min(a.height, b.height) * 0.45;
    if (Math.abs(a.y - b.y) <= band) {
      return a.x - b.x;
    }
    return a.y - b.y || a.x - b.x;
  });

  // Normalize extreme body font spikes while preserving intentional larger verse/heading tiers
  const bodyCandidates = cloned.filter((b) => b.lineCount >= 2 || b.text.length >= 24);
  if (bodyCandidates.length >= 2) {
    const sortedFonts = bodyCandidates.map((b) => b.fixedFontSize).sort((a, b) => a - b);
    const medFont = sortedFonts[Math.floor(sortedFonts.length / 2)];
    for (const blk of cloned) {
      const ratio = blk.fixedFontSize / Math.max(1, medFont);
      const unpaddedHeight = Math.max(10, blk.height - padY * 2);
      const estLineHeight = unpaddedHeight / Math.max(1, blk.lineCount);
      const physicallyImpossibleSpike = blk.fixedFontSize > estLineHeight * 1.08;
      if (ratio >= 0.85 && ratio <= 1.2) {
        blk.fixedFontSize = medFont;
      } else if (
        blk.text.length >= 16 &&
        blk.fixedFontSize > medFont * 1.45 &&
        physicallyImpossibleSpike
      ) {
        blk.fixedFontSize = Number((medFont * 1.18).toFixed(2));
      }
    }
  }

  // De-overlap pairs strictly within same horizontal column OR side-by-side horizontally offset columns
  for (let i = 0; i < cloned.length; i++) {
    const a = cloned[i];
    for (let j = i + 1; j < cloned.length; j++) {
      const b = cloned[j];
      const horizOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      if (horizOverlap <= 0) continue;

      const minWidth = Math.min(a.width, b.width);
      const minHeight = Math.min(a.height, b.height);
      const vertOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (vertOverlap <= 0) continue;

      const offsetColumns =
        Math.abs(a.x - b.x) > 12 &&
        horizOverlap < minWidth * 0.45 &&
        vertOverlap > 4;
      const sameRow =
        Math.abs(a.y - b.y) <= minHeight * 0.48 ||
        offsetColumns;

      if (sameRow && (b.x > a.x + 4 || a.x > b.x + 4)) {
        const leftBlk = a.x <= b.x ? a : b;
        const rightBlk = a.x <= b.x ? b : a;
        const midX = Math.max(
          leftBlk.x + 12,
          Math.min(rightBlk.x + rightBlk.width - 12, (leftBlk.x + leftBlk.width + rightBlk.x) * 0.5)
        );
        leftBlk.width = Math.max(12, midX - 1 - leftBlk.x);
        const rRight = rightBlk.x + rightBlk.width;
        rightBlk.x = Math.min(rRight - 12, Math.max(rightBlk.x, midX + 1));
        rightBlk.width = Math.max(12, rRight - rightBlk.x);
      } else if (!sameRow && horizOverlap >= Math.max(8, minWidth * 0.45)) {
        const midY = Math.max(
          a.y + 10,
          Math.min(b.y + b.height - 10, (a.y + a.height + b.y) * 0.5)
        );
        a.height = Math.max(10, midY - a.y);
        const bBottom = b.y + b.height;
        b.y = Math.max(b.y, midY);
        b.height = Math.max(10, bBottom - b.y);
      }
    }
  }

  // Clamp maxHeight strictly up to the nearest stacked block in the SAME column
  for (let i = 0; i < cloned.length; i++) {
    const cur = cloned[i];
    let minNextY = pageHeight - 1;
    for (let j = i + 1; j < cloned.length; j++) {
      const nxt = cloned[j];
      if (nxt.y < cur.y + Math.min(10, cur.height * 0.65)) continue;
      const horizOverlap = Math.min(cur.x + cur.width, nxt.x + nxt.width) - Math.max(cur.x, nxt.x);
      const minWidth = Math.min(cur.width, nxt.width);
      if (horizOverlap > Math.max(8, minWidth * 0.35)) {
        minNextY = Math.min(minNextY, nxt.y);
      }
    }
    const maxSlack = Math.min(12, cur.height * 0.18);
    cur.maxHeight = Math.max(
      cur.height,
      Math.min(minNextY - cur.y, cur.height + maxSlack)
    );
    cur.index = i;
  }

  return cloned;
}

/**
 * Validates whether text extracted from a PDF ToUnicode/text layer is genuinely readable
 * versus garbled custom-font glyphs, PUA characters, replacement chars (\uFFFD), or legacy mojibake.
 * Returns false so the caller seamlessly falls back to Vision/Tesseract OCR.
 */
export function isReadablePdfText(text: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;

  const nonWsChars = clean.replace(/\s+/g, '');
  const nonWs = nonWsChars.length;
  if (nonWs === 0) return false;

  const puaCount = (clean.match(/[\uE000-\uF8FF]/g) || []).length;
  if (puaCount >= 2 || puaCount / nonWs > 0.01) return false;

  const replAndCtrl = (clean.match(/[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/g) || []).length;
  if (replAndCtrl >= 2 || replAndCtrl / nonWs > 0.02) return false;

  const letters = (clean.match(/\p{L}/gu) || []).length;
  if (letters === 0) return false;

  const latin1Garbage = (clean.match(/[\u00A1-\u00BF\u00D7\u00F7]/g) || []).length;
  if (latin1Garbage >= 3 && latin1Garbage / Math.max(1, letters) > 0.08) return false;

  const midWordCorrupt = (
    clean.match(/[A-Za-z][{}\[\]|\\~^`´¨¸°£¥§©®±×÷¼½¾][A-Za-z]/g) || []
  ).length;
  const wordCount = Math.max(1, clean.split(/\s+/).filter(Boolean).length);
  if (midWordCorrupt >= 3 && midWordCorrupt / wordCount > 0.14) return false;

  const symbols = (clean.match(/[\p{S}]/gu) || []).length;
  if (nonWs >= 16 && letters < 3) return false;
  if (nonWs >= 20 && letters / nonWs < 0.3 && symbols / nonWs > 0.25) return false;

  return true;
}

export function hasReadablePdfParagraphs(paragraphs: string[]): boolean {
  const nonEmpty = (paragraphs || []).map((p) => (p || '').trim()).filter(Boolean);
  if (nonEmpty.length === 0) return false;
  const sample = nonEmpty.slice(0, 14).join(' ');
  return isReadablePdfText(sample);
}

