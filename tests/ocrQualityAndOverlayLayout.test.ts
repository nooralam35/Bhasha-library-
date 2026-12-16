import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildOcrCacheKey } from '../src/services/multiLayerCache.ts';
import { normalizeOverlayBoundingBoxes, type PdfLayoutBlock } from '../src/services/pdfLayoutEngine.ts';
import {
  cleanOcrParagraphText,
  groupOcrRegionsToCleanParagraphs,
  hasReadableOcrParagraphs,
  isCleanTranslatedOutput,
  isReadableOcrText,
} from '../src/services/scannedOcr.ts';
import { looksPhoneticOrBrokenTranslation } from '../src/services/translator.ts';

test('isReadableOcrText and hasReadableOcrParagraphs reject Tesseract hallucination gibberish while preserving genuine multilingual text', () => {
  const hallucinatedSamples = [
    'MocomRenoy aad fornilegenenas, te vomtal',
    'mi2vileQhg cf3c e arilowt',
    '<ee@days Sout Bees Biehit ihbvese th) yrdlen ings',
    'HOSAOV VD lagead ssintsiortn',
    '= ; > . ~ $0',
    'cf3c a2b 40x',
  ];

  for (const sample of hallucinatedSamples) {
    assert.equal(
      isReadableOcrText(sample),
      false,
      `Expected gibberish OCR string to be rejected: ${sample}`
    );
  }

  assert.equal(
    hasReadableOcrParagraphs(hallucinatedSamples),
    false,
    'Page-level OCR gate must reject predominantly garbled scans so nothing is stamped over the scan'
  );

  // Genuine multilingual content must pass cleanly
  const legitimateSamples = [
    'Chapter 1: Introduction to Ancient Indian Philosophy (1924).',
    'In the 1st and 2nd century CE, scholars documented astronomical tables.',
    'धर्मक्षेत्रे कुरुक्षेत्रे समवेता युयुत्सवः।',
    'भारत का संविधान और नागरिक अधिकार, अनुच्छेद 14-21.',
    'بسم الله الرحمن الرحيم الحمد لله رب العالمين',
  ];

  for (const cleanSample of legitimateSamples) {
    assert.equal(
      isReadableOcrText(cleanSample, 82),
      true,
      `Expected genuine text to pass OCR check: ${cleanSample}`
    );
  }

  assert.equal(hasReadableOcrParagraphs(legitimateSamples, 78), true);
  assert.equal(
    hasReadableOcrParagraphs(['Hello world this is readable prose'], 28),
    false,
    'Extremely low numeric page confidence should fail safely'
  );
});

test('cleanOcrParagraphText and groupOcrRegionsToCleanParagraphs merge wrapped OCR lines into coherent paragraphs', () => {
  assert.equal(
    cleanOcrParagraphText('= ; > Knowledge of phil-\nosophy grows steadily , with time .'),
    'Knowledge of philosophy grows steadily, with time.'
  );

  const rawLines = [
    {
      text: 'The ancient manuscript opens with a careful inquiry',
      confidence: 88,
      bbox: { x0: 80, y0: 120, x1: 720, y1: 146 },
    },
    {
      text: 'into language, grammar, and human under-',
      confidence: 86,
      bbox: { x0: 82, y0: 152, x1: 710, y1: 178 },
    },
    {
      text: 'standing across classical civilizations.',
      confidence: 90,
      bbox: { x0: 80, y0: 184, x1: 540, y1: 210 },
    },
    {
      text: 'MocomRenoy aad fornilegenenas',
      confidence: 35,
      bbox: { x0: 80, y0: 216, x1: 360, y1: 240 },
    },
    {
      text: 'Second distinct paragraph separated by a wider vertical gap.',
      confidence: 92,
      bbox: { x0: 80, y0: 290, x1: 720, y1: 318 },
    },
  ];

  const grouped = groupOcrRegionsToCleanParagraphs(rawLines, 800, 1100);
  assert.equal(grouped.length, 2);
  assert.equal(
    grouped[0].text,
    'The ancient manuscript opens with a careful inquiry into language, grammar, and human understanding across classical civilizations.'
  );
  assert.equal(grouped[0].bbox.y0, 120);
  assert.equal(grouped[0].bbox.y1, 210);
  assert.equal(
    grouped[1].text,
    'Second distinct paragraph separated by a wider vertical gap.'
  );
});

test('isCleanTranslatedOutput and looksPhoneticOrBrokenTranslation reject broken/phonetic Devanagari compounds and accept natural Hindi', () => {
  const src = 'The committee examined every historical record carefully before publishing its findings.';

  assert.equal(
    isCleanTranslatedOutput(
      src,
      'बेगियोर्सिस्टसैंग्योइज़मैक बट्स टाइटफाइ बेटाटोवेल',
      'hi',
      'free'
    ),
    false,
    'Unnatural 20+ char phonetic Devanagari compound must be rejected in translation mode'
  );

  assert.equal(
    isCleanTranslatedOutput(
      src,
      'मेरे MocomRenoy aad fornilegenenas, te vomtal के रूप में',
      'hi',
      'free'
    ),
    false,
    'Mixed Latin gibberish leftover in Hindi translation must be rejected'
  );

  assert.equal(
    looksPhoneticOrBrokenTranslation(
      src,
      'टॉमटैट बटोमटैट कॉस्ट्स वॉप्ट सॉउट लॉग्स',
      'hi',
      'free'
    ),
    true,
    'Excessive chandra-vowel phonetic English transliteration must escalate to accurate translation'
  );

  assert.equal(
    isCleanTranslatedOutput(
      src,
      'समिति ने अपने निष्कर्ष प्रकाशित करने से पहले प्रत्येक ऐतिहासिक अभिलेख की सावधानीपूर्वक जांच की।',
      'hi',
      'free'
    ),
    true,
    'Clean natural Hindi translation must be accepted'
  );

  assert.equal(
    isCleanTranslatedOutput(src, 'द कमेटी एग्जामिन्ड एवरी रिकॉर्ड', 'hi', 'transliterate'),
    true,
    'Transliterate mode explicitly permits phonetic script output'
  );
});

test('normalizeOverlayBoundingBoxes eliminates vertical/horizontal collisions, closes inter-paragraph slits, and smooths body font spikes', () => {
  const overlappingBlocks: PdfLayoutBlock[] = [
    {
      index: 0,
      x: 50,
      y: 100,
      width: 400,
      height: 34,
      maxHeight: 50, // previously invaded block 1
      fontSize: 25, // erratic outlier spike
      fixedFontSize: 25,
      text: 'This is a normal body paragraph that had an oversized bounding box height.',
      lineCount: 2,
      textAlign: 'left',
    },
    {
      index: 1,
      x: 52,
      y: 128, // overlaps block 0 (100+34 = 134 > 128)
      width: 396,
      height: 36,
      maxHeight: 50,
      fontSize: 13,
      fixedFontSize: 13,
      text: 'Second body paragraph directly underneath the first block.',
      lineCount: 2,
      textAlign: 'left',
    },
    {
      index: 2,
      x: 50,
      y: 170,
      width: 390,
      height: 32,
      maxHeight: 48,
      fontSize: 13,
      fixedFontSize: 13,
      text: 'Third body paragraph in consistent reading sequence.',
      lineCount: 2,
      textAlign: 'left',
    },
  ];

  const normalized = normalizeOverlayBoundingBoxes(overlappingBlocks, 800, 1100);
  assert.equal(normalized.length, 3);

  for (let i = 0; i < normalized.length - 1; i++) {
    const cur = normalized[i];
    const nxt = normalized[i + 1];
    assert.ok(
      cur.y + cur.height <= nxt.y,
      `Block ${i} bottom (${cur.y + cur.height}) must not overlap Block ${i + 1} top (${nxt.y})`
    );
    assert.ok(
      cur.y + cur.maxHeight <= nxt.y,
      `Block ${i} maxHeight expansion (${cur.y + cur.maxHeight}) must stay above Block ${i + 1} top (${nxt.y})`
    );
  }

  // Outlier 25px body font should be smoothed down toward the 13px median
  assert.ok(
    normalized[0].fixedFontSize < 20,
    `Outlier body fontSize (${normalized[0].fixedFontSize}) should normalize cleanly toward median body size`
  );
});

test('buildOcrCacheKey uses v3 namespace so stale IndexedDB OCR gibberish is bypassed', () => {
  const key = buildOcrCacheKey('abc123', 'auto', 'hi', 'free', false);
  assert.ok(key.startsWith('ocr::abc123::auto::hi::free::0'));
  assert.ok(key.endsWith('::v3'), 'OCR cache key must append ::v3 version suffix');
});

test('Overlay masking, compact header toolbar, and bottom document padding are configured cleanly', () => {
  const canvasComp = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PdfPageCanvas.tsx'),
    'utf8'
  );
  const topNav = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TopNav.tsx'),
    'utf8'
  );
  const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const readerTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ReaderView.tsx'),
    'utf8'
  );

  assert.ok(
    canvasComp.includes('boxShadow: `0 0 0 2.5px ${block.bgColor}`'),
    'Overlay blocks must paint an opaque matching halo to block scan ink bleed-through'
  );
  assert.ok(topNav.includes('h-[44px]'), 'TopNav should use compact 44px height');
  assert.ok(
    appTsx.includes('pb-24 sm:pb-20'),
    'Main document wrapper must reserve bottom padding so pinned audio player never covers content'
  );
  assert.ok(
    readerTsx.includes('pb-20 sm:pb-16'),
    'Reader continuation footer must include extra bottom scroll padding'
  );
});

