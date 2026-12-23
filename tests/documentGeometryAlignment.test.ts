import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildLayoutBlocksFromSpans,
  detectPageColumnGutters,
  normalizeOverlayBoundingBoxes,
  type PdfLayoutBlock,
  type RawLayoutSpan,
} from '../src/services/pdfLayoutEngine.ts';
import { groupOcrRegionsToCleanParagraphs } from '../src/services/scannedOcr.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('buildLayoutBlocksFromSpans preserves full-width title above separate side-by-side columns without cross-gutter merging', () => {
  const pageWidth = 800;
  const pageHeight = 1100;

  const spans: RawLayoutSpan[] = [
    // Full-width centered title across top
    { str: 'Chapter IV: Comparative Geometry', x: 180, baselineY: 80, topY: 58, width: 440, height: 24, fontSize: 22 },

    // Left column (x: 50..365), right column (x: 420..740) -> gutter 365..420
    { str: 'First paragraph in left column', x: 50, baselineY: 140, topY: 126, width: 310, height: 14, fontSize: 13 },
    { str: 'continues smoothly on line two', x: 50, baselineY: 160, topY: 146, width: 300, height: 14, fontSize: 13 },
    { str: 'and concludes cleanly on line three.', x: 50, baselineY: 180, topY: 166, width: 295, height: 14, fontSize: 13 },

    // Side-by-side right column (bilingual / parallel English or Arabic commentary)
    { str: 'Parallel commentary in right column', x: 420, baselineY: 140, topY: 126, width: 315, height: 14, fontSize: 13 },
    { str: 'stays confined strictly within its', x: 420, baselineY: 160, topY: 146, width: 305, height: 14, fontSize: 13 },
    { str: 'own column coordinates and gutter.', x: 420, baselineY: 180, topY: 166, width: 290, height: 14, fontSize: 13 },
  ];

  const gutters = detectPageColumnGutters(spans, pageWidth);
  assert.ok(gutters.length >= 1, 'Expected gutter between left and right columns to be detected');

  const blocks = buildLayoutBlocksFromSpans(spans, pageWidth, pageHeight);
  assert.equal(blocks.length, 3, 'Expected Title + Left Column + Right Column as 3 distinct blocks');

  const titleBlock = blocks.find((b) => b.text.includes('Comparative Geometry'));
  const leftBlock = blocks.find((b) => b.text.includes('left column'));
  const rightBlock = blocks.find((b) => b.text.includes('right column'));

  assert.ok(titleBlock && leftBlock && rightBlock);
  assert.ok(leftBlock.x + leftBlock.width <= 385, `Left column bled past gutter: ${leftBlock.x + leftBlock.width}`);
  assert.ok(rightBlock.x >= 405, `Right column crossed gutter leftwards: ${rightBlock.x}`);
  assert.ok(
    Math.abs(leftBlock.y - rightBlock.y) <= 6,
    'Side-by-side columns should preserve matching vertical alignment'
  );
});

test('buildLayoutBlocksFromSpans separates inline bilingual RTL/LTR pairs and preserves RTL right alignment', () => {
  const pageWidth = 800;
  const pageHeight = 1100;

  const spans: RawLayoutSpan[] = [
    // Line 1: LTR translation left, RTL Arabic original right across narrower gap
    { str: 'Praise be to God', x: 60, baselineY: 220, topY: 204, width: 220, height: 16, fontSize: 14 },
    { str: 'الحمد لله رب العالمين', x: 470, baselineY: 220, topY: 204, width: 270, height: 16, fontSize: 14 },
    // Line 2
    { str: 'Lord of all the worlds', x: 60, baselineY: 244, topY: 228, width: 230, height: 16, fontSize: 14 },
    { str: 'الرحمن الرحيم مالك يوم الدين', x: 465, baselineY: 244, topY: 228, width: 275, height: 16, fontSize: 14 },
  ];

  const blocks = buildLayoutBlocksFromSpans(spans, pageWidth, pageHeight);
  assert.equal(blocks.length, 2, 'Bilingual facing columns must stay separated even across narrow direction gaps');

  const ltrBlock = blocks.find((b) => b.text.includes('Praise be to God'));
  const rtlBlock = blocks.find((b) => b.isRtl);
  assert.ok(ltrBlock && rtlBlock);
  assert.equal(ltrBlock.textAlign, 'left');
  assert.equal(rtlBlock.textAlign, 'right');
  assert.ok(ltrBlock.x + ltrBlock.width < rtlBlock.x);
});

test('normalizeOverlayBoundingBoxes preserves side-by-side column boundaries, independent vertical room, and genuine large headings', () => {
  const sideBySide: PdfLayoutBlock[] = [
    {
      index: 0,
      x: 50,
      y: 60,
      width: 680,
      height: 28,
      maxHeight: 36,
      fontSize: 22,
      fixedFontSize: 22,
      text: 'Main Heading Title',
      lineCount: 1,
      textAlign: 'center',
    },
    {
      index: 1,
      x: 50,
      y: 120,
      width: 310,
      height: 110,
      maxHeight: 160,
      fontSize: 13,
      fixedFontSize: 13,
      text: 'Left column long prose block that spans far vertically.',
      lineCount: 5,
      textAlign: 'left',
    },
    {
      index: 2,
      x: 410,
      y: 120,
      width: 320,
      height: 60,
      maxHeight: 90,
      fontSize: 13,
      fixedFontSize: 13,
      text: 'Right column shorter paired note beside left column.',
      lineCount: 3,
      textAlign: 'right',
      isRtl: true,
    },
    {
      index: 3,
      x: 410,
      y: 220,
      width: 320,
      height: 60,
      maxHeight: 90,
      fontSize: 13,
      fixedFontSize: 13,
      text: 'Second block stacked in right column.',
      lineCount: 3,
      textAlign: 'right',
      isRtl: true,
    },
  ];

  const normalized = normalizeOverlayBoundingBoxes(sideBySide, 800, 1100);
  assert.equal(normalized.length, 4);

  const [heading, leftCol, rightTop, rightBot] = normalized;
  // Heading font height matches its 28px line height and is centered -> preserved cleanly
  assert.ok(heading.fixedFontSize >= 18, `Heading font was wrongly crushed: ${heading.fixedFontSize}`);

  // Left column and right column stay completely disjoint horizontally
  assert.ok(
    leftCol.x + leftCol.width < rightTop.x,
    `Left column (${leftCol.x + leftCol.width}) collided horizontally with Right column (${rightTop.x})`
  );

  // Right column bottom clearance never collides into right column's next stacked block, while left column keeps independent height
  assert.ok(rightTop.y + rightTop.maxHeight <= rightBot.y);
  assert.ok(leftCol.maxHeight >= 110);
});

test('groupOcrRegionsToCleanParagraphs stitches 2-column scanned OCR lines cleanly within each column', () => {
  // Sorted row-first like raw Tesseract line output: Col1_L1, Col2_L1, Col1_L2, Col2_L2
  const interleavedLines = [
    { text: 'First column opening line of', confidence: 88, bbox: { x0: 50, y0: 120, x1: 350, y1: 142 } },
    { text: 'Second column commentary line one', confidence: 89, bbox: { x0: 430, y0: 122, x1: 740, y1: 144 } },
    { text: 'this historical manuscript section.', confidence: 90, bbox: { x0: 50, y0: 148, x1: 340, y1: 170 } },
    { text: 'explaining the parallel passage.', confidence: 87, bbox: { x0: 430, y0: 150, x1: 730, y1: 172 } },
  ];

  const grouped = groupOcrRegionsToCleanParagraphs(interleavedLines, 800, 1100);
  assert.equal(grouped.length, 2, 'Two interleaved columns must produce 2 column-coherent paragraphs');
  assert.equal(
    grouped[0].text,
    'First column opening line of this historical manuscript section.'
  );
  assert.equal(
    grouped[1].text,
    'Second column commentary line one explaining the parallel passage.'
  );
  assert.ok(grouped[0].bbox.x1 <= 355);
  assert.ok(grouped[1].bbox.x0 >= 425);
});

test('ReaderView, PdfPageCanvas, server.ts, and App.tsx lock spatial geometry and column preservation end-to-end', () => {
  const reader = readProjectFile('src/components/ReaderView.tsx');
  const canvas = readProjectFile('src/components/PdfPageCanvas.tsx');
  const server = readProjectFile('server.ts');
  const app = readProjectFile('src/App.tsx');

  assert.ok(
    reader.includes('const isPdfGeometryLocked = hasPdfBlob;') &&
      reader.includes('const effectivePreservePdfLayout = isPdfGeometryLocked ? true : preservePdfLayout;') &&
      reader.includes('const effectivePdfFitWidth = isPdfGeometryLocked ? false : pdfFitWidth;'),
    'ReaderView must keep PDF spatial geometry locked and responsive fit-width bypassed'
  );
  assert.ok(
    reader.includes('grid-cols-2 min-w-[780px]') &&
      !reader.includes('grid-cols-1 sm:grid-cols-2'),
    'Dual Pane must lock side-by-side layout across all viewport widths without collapsing to 1 column'
  );
  assert.ok(
    reader.includes('whitespace-pre min-w-max') &&
      reader.includes('bypassResponsiveReflow={true}'),
    'ReaderView must preserve columnar text lines without wrapping and bypass responsive reflow in PdfPageCanvas'
  );
  const css = readProjectFile('src/index.css');
  assert.ok(
    css.includes('.bb-translation-bound') &&
      css.includes('overflow-wrap: break-word;') &&
      css.includes('word-break: break-word;') &&
      css.includes('overflow: auto;'),
    'CSS must define strict container bounds (overflow-wrap: break-word, word-break: break-word, overflow: auto) for the translation layer'
  );
  assert.ok(
    canvas.includes('bb-translation-bound') && reader.includes('bb-translation-bound'),
    'Both PdfPageCanvas overlay blocks and ReaderView translation containers must apply .bb-translation-bound'
  );
  assert.ok(
    canvas.includes('bypassResponsiveReflow = true') &&
      canvas.includes('minWidth: `${lockedPageWidthPx}px`') &&
      canvas.includes('data-strict-layout'),
    'PdfPageCanvas must lock container dimensions to logicalPageWidthPx instead of shrinking responsively'
  );
  assert.ok(
    reader.includes('isCustomTranslationEdited={editingTranslated}') &&
      canvas.includes('isCustomTranslationEdited || customTranslatedParagraphs.length === overlayBlocks.length'),
    'PdfPageCanvas must prevent unedited length-mismatched caches from wiping out column blocks'
  );
  assert.ok(
    canvas.includes("isRightAligned ? 'right' : undefined") &&
      canvas.includes("textAlign: (isCentered ? 'center' : itemIsRtl ? 'right' : 'left')"),
    'FittedOverlayBlock and OCR overlay builder must respect right-aligned RTL bounding boxes'
  );
  assert.ok(
    server.includes('DOCUMENT GEOMETRY & COLUMN PRESERVATION RULE') &&
      server.includes('ocrCacheKey = `v5::'),
    'Server Vision OCR prompt and cache namespace must enforce column & side-by-side preservation'
  );
  assert.ok(
    app.indexOf('extractPdfSinglePageParagraphs(\n                activeBook.rawPdfBlob!') <
      app.indexOf('activeBook.pageParagraphs?.[pgNum - 1]'),
    'Full-book translation should extract layout-aligned page paragraphs before flat pageParagraphs fallback'
  );
});

test('asymmetric 64% main body + 19% right italic margin keeps columns separated, breaks indented paragraphs, and joins soft hyphens', () => {
  const pageWidth = 800;
  const pageHeight = 1100;

  // Model exact geometry of Preface screenshot: 64% wide body (x: 88..600) + narrow right margin (x: 615..780, 15px gutter)
  const spans: RawLayoutSpan[] = [
    { str: 'Preface', x: 360, baselineY: 160, topY: 138, width: 80, height: 22, fontSize: 19 },

    // Para 1 (indented first line at x=112, body flush left at x=88, zero extra gap before Para 2)
    { str: 'Thousands of years ago, power was mostly gained through physical vio-', x: 112, baselineY: 220, topY: 205, width: 488, height: 14, fontSize: 12.5 },
    { str: 'lence and maintained with brute strength. There was little need for', x: 88, baselineY: 237, topY: 222, width: 512, height: 14, fontSize: 12.5 },
    { str: 'a man do what they wanted in the home.', x: 88, baselineY: 254, topY: 239, width: 300, height: 14, fontSize: 12.5 },

    // Para 2 (indented immediately underneath with same line spacing!) + Right margin note across 15px gutter at smaller 8.5px font
    { str: 'Of course men had one weakness: their insatiable desire for sex. A', x: 112, baselineY: 271, topY: 256, width: 488, height: 14, fontSize: 12.5 },
    { str: 'Oppression and scorn,', x: 615, baselineY: 271, topY: 261, width: 140, height: 10, fontSize: 8.5 },

    { str: 'woman could always toy with this desire, and invented a way of turn-', x: 88, baselineY: 288, topY: 273, width: 512, height: 14, fontSize: 12.5 },
    { str: 'thus, were and must have', x: 615, baselineY: 288, topY: 278, width: 150, height: 10, fontSize: 8.5 },

    { str: 'ing the dynamic around, creating lasting power.', x: 88, baselineY: 305, topY: 290, width: 340, height: 14, fontSize: 12.5 },
    { str: 'been generally the share of', x: 615, baselineY: 305, topY: 295, width: 155, height: 10, fontSize: 8.5 },

    // Para 3 (long >1100 char paragraph indented underneath must NOT split mid-sentence)
    { str: 'These women among them Bathsheba from the Old Testament; Helen of Troy; the Chinese siren Hsi Shi; ' +
        'and the greatest of them all, Cleopatra, invented seduction. First they would draw a man in with an al-',
      x: 112, baselineY: 322, topY: 307, width: 488, height: 14, fontSize: 12.5 },
    { str: 'women in emerging', x: 615, baselineY: 322, topY: 312, width: 130, height: 10, fontSize: 8.5 },
    { str: 'luring appearance, designing their makeup and adornment to fashion the image of a goddess come to life. ' +
        'By showing only glimpses of flesh, they would tease a man imagination, stimulating the desire for something ' +
        'greater: the chance to possess a fantasy figure. Once they had their victims interest, these women would lure ' +
        'them away from the masculine world of war and politics and get them to spend time in the feminine world, ' +
        'a world of luxury, spectacle, and pleasure. They might also lead them astray literally down the Nile river ' +
        'until great rulers became the slaves of a woman.',
      x: 88, baselineY: 339, topY: 324, width: 512, height: 14, fontSize: 12.5 },
    { str: 'societies until centuries later.', x: 615, baselineY: 339, topY: 329, width: 155, height: 10, fontSize: 8.5 },
  ];

  const gutters = detectPageColumnGutters(spans, pageWidth);
  assert.ok(gutters.length >= 1, 'Expected gutter to be detected between 64% main body and right margin');

  const blocks = buildLayoutBlocksFromSpans(spans, pageWidth, pageHeight);
  const para1 = blocks.find((b) => b.text.includes('Thousands of years ago'));
  const para2 = blocks.find((b) => b.text.includes('Of course men had one weakness'));
  const para3 = blocks.find((b) => b.text.includes('These women among them'));
  const margin = blocks.find((b) => b.text.includes('Oppression and scorn'));

  assert.ok(para1 && para2 && para3 && margin, 'Expected all 3 body paragraphs plus separate margin block');
  assert.ok(!para2.text.includes('Oppression'), 'Right margin text leaked into body paragraph 2');
  assert.ok(!margin.text.includes('Of course'), 'Body text leaked into right margin block');
  assert.ok(para1.text.includes('physical violence'), 'Soft hyphen vio-/lence must join cleanly');
  assert.ok(para2.text.includes('turning the dynamic'), 'Soft hyphen turn-/ing must join cleanly');
  assert.ok(para3.text.includes('alluring appearance'), 'Soft hyphen al-/luring must join cleanly');
  assert.ok(
    para3.text.includes('slaves of a woman.'),
    'Long paragraph over 800 chars must stay intact instead of splitting mid-sentence'
  );
  assert.ok(para3.x + para3.width <= 605, `Main body bled past margin gutter: ${para3.x + para3.width}`);
  assert.ok(margin.x >= 610, `Margin crossed left into body column: ${margin.x}`);
});

test('normalizeOverlayBoundingBoxes never slices a tall body column vertically against an overlapping right-margin note', () => {
  const blocks: PdfLayoutBlock[] = [
    {
      index: 0,
      x: 88,
      y: 256,
      width: 525, // slightly wide edge near 613
      height: 220, // tall multi-line main paragraph (256..476)
      maxHeight: 235,
      fontSize: 12.5,
      fixedFontSize: 12.5,
      text: 'Long main column paragraph running down the left column without interruption.',
      lineCount: 11,
      textAlign: 'left',
    },
    {
      index: 1,
      x: 608, // grazes/overlaps by 5-15px horizontally and sits mid-way vertically (330..490)
      y: 330,
      width: 170,
      height: 160,
      maxHeight: 175,
      fontSize: 8.5,
      fixedFontSize: 8.5,
      text: 'Right margin italic commentary sitting alongside the main body column.',
      lineCount: 10,
      textAlign: 'left',
    },
  ];

  const normalized = normalizeOverlayBoundingBoxes(blocks, 800, 1100);
  assert.equal(normalized.length, 2);
  const [bodyBlk, marginBlk] = normalized;
  assert.ok(bodyBlk.height >= 215, `Tall main column height was falsely sliced to ${bodyBlk.height}`);
  assert.ok(bodyBlk.maxHeight >= 215, `Tall main column maxHeight was crushed to ${bodyBlk.maxHeight}`);
  assert.ok(bodyBlk.x + bodyBlk.width < marginBlk.x, 'Horizontally resolved body and margin must stay disjoint');
});

test('groupOcrRegionsToCleanParagraphs isolates narrow right margin and indented body paragraphs across page', () => {
  const lines = [
    { text: 'First paragraph ends at the home.', confidence: 90, bbox: { x0: 88, y0: 200, x1: 380, y1: 222 } },
    { text: 'Of course men had one weakness:', confidence: 90, bbox: { x0: 114, y0: 226, x1: 590, y1: 248 } },
    { text: 'Oppression and scorn,', confidence: 88, bbox: { x0: 615, y0: 228, x1: 775, y1: 244 } },
    { text: 'their insatiable desire for sex.', confidence: 90, bbox: { x0: 88, y0: 252, x1: 585, y1: 274 } },
    { text: 'thus were the share of women.', confidence: 88, bbox: { x0: 615, y0: 254, x1: 775, y1: 270 } },
  ];

  const grouped = groupOcrRegionsToCleanParagraphs(lines, 800, 1100);
  const body1 = grouped.find((g) => g.text.includes('First paragraph'));
  const body2 = grouped.find((g) => g.text.includes('Of course men'));
  const margin = grouped.find((g) => g.text.includes('Oppression and scorn'));

  assert.ok(body1 && body2 && margin, 'Expected separate body paragraphs and separate margin commentary');
  assert.ok(!body2.text.includes('Oppression'));
  assert.ok(!margin.text.includes('weakness'));
});

