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
      reader.includes('const effectivePreservePdfLayout = isPdfGeometryLocked ? true : preservePdfLayout;'),
    'ReaderView must keep PDF spatial geometry locked on'
  );
  assert.ok(
    reader.includes('sm:grid-cols-2'),
    'Dual Pane must align Original and Translated panes side-by-side from small/medium screens upward'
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
      server.includes('ocrCacheKey = `v4::'),
    'Server Vision OCR prompt and cache namespace must enforce column & side-by-side preservation'
  );
  assert.ok(
    app.indexOf('extractPdfSinglePageParagraphs(\n                activeBook.rawPdfBlob!') <
      app.indexOf('activeBook.pageParagraphs?.[pgNum - 1]'),
    'Full-book translation should extract layout-aligned page paragraphs before flat pageParagraphs fallback'
  );
});
