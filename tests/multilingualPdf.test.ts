import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { getCachedFontTtf, saveCachedFontTtf } from '../src/services/db';
import { detectNeededFontFamilies } from '../src/services/fontManager';
import {
  buildUnicodeCanvasFont,
  exportSectionsToPdfBlob,
  hasArabicOrUrduRange,
  hasComplexShapingScript,
  hasDevanagariScript,
  hasRtlScript,
  hasUrduSpecificScript,
} from '../src/services/pdfExporter';

test('detectNeededFontFamilies selects Devanagari, Nastaliq Urdu, Naskh Arabic, and Noto Sans accurately', () => {
  assert.deepEqual(detectNeededFontFamilies('Hello world', 'en'), ['Noto Sans']);

  const hindiFonts = detectNeededFontFamilies('क्ष त्र ज्ञ क्रि हिन्दी पाठ');
  assert.ok(hindiFonts.includes('Noto Sans'));
  assert.ok(hindiFonts.includes('Noto Sans Devanagari'));

  const urduFonts = detectNeededFontFamilies('کتاب پڑھیں اور اردو سیکھیں');
  assert.ok(urduFonts.includes('Noto Sans'));
  assert.ok(urduFonts.includes('Noto Nastaliq Urdu'));
  assert.ok(urduFonts.includes('Noto Naskh Arabic'));

  const arabicFonts = detectNeededFontFamilies('مرحبا بكم في المكتبة', 'ar');
  assert.ok(arabicFonts.includes('Noto Sans'));
  assert.ok(arabicFonts.includes('Noto Naskh Arabic'));
  assert.ok(!arabicFonts.includes('Noto Nastaliq Urdu'));
});

test('script detection and font stacks handle Devanagari conjuncts, Urdu RTL, Arabic, and English', () => {
  const devanagariSample = 'कक्षा, विज्ञान, त्रिशूल, कृष्ण और ज्ञानी';
  assert.equal(hasDevanagariScript(devanagariSample), true);
  assert.equal(hasComplexShapingScript(devanagariSample), true);
  assert.equal(hasRtlScript(devanagariSample), false);

  const devFont = buildUnicodeCanvasFont(400, 16, devanagariSample);
  assert.ok(devFont.includes('Noto Sans Devanagari'));

  const urduSample = 'یہ ایک خوبصورت اردو کتاب ہے';
  assert.equal(hasArabicOrUrduRange(urduSample), true);
  assert.equal(hasUrduSpecificScript(urduSample), true);
  assert.equal(hasRtlScript(urduSample), true);
  assert.equal(hasComplexShapingScript(urduSample), true);

  const urduFont = buildUnicodeCanvasFont(400, 16, urduSample, false, 'ur');
  assert.ok(urduFont.includes('Noto Nastaliq Urdu'));
  assert.ok(urduFont.includes('Noto Naskh Arabic'));

  const arabicSample = 'العربية الفصحى في الكتب القديمة';
  assert.equal(hasArabicOrUrduRange(arabicSample), true);
  assert.equal(hasUrduSpecificScript(arabicSample, 'ar'), false);
  const arabicFont = buildUnicodeCanvasFont(400, 16, arabicSample, false, 'ar');
  assert.ok(arabicFont.startsWith('400 16px "Noto Naskh Arabic"'));

  const latinSample = 'Clean English typography with pagination.';
  assert.equal(hasComplexShapingScript(latinSample), false);
  assert.equal(hasRtlScript(latinSample), false);
  const latinFont = buildUnicodeCanvasFont(600, 14, latinSample);
  assert.ok(latinFont.includes('"Noto Sans"'));
});

test('font TTF cache persists binary font buffers cleanly in offline/memory fallback mode', async () => {
  const dummyHeader = new Uint8Array(2048);
  dummyHeader[0] = 0x00;
  dummyHeader[1] = 0x01;
  dummyHeader[2] = 0x00;
  dummyHeader[3] = 0x00;
  dummyHeader[128] = 0xab;

  await saveCachedFontTtf('TestFont:400', dummyHeader.buffer, 'TestFont', 400);
  const loaded = await getCachedFontTtf('TestFont:400');
  assert.ok(loaded);
  assert.equal(loaded.byteLength, 2048);
  assert.equal(new Uint8Array(loaded)[128], 0xab);
});

test('exportSectionsToPdfBlob builds a valid multi-page pdf-lib document without throwing', async () => {
  const longParas = Array.from({ length: 35 }, (_, idx) =>
    `Paragraph ${idx + 1}: This verifies automatic page breaks, clean margins, running title headers, and multi-page pagination without bottom clipping in Bhasha Library.`
  );

  const blob = await exportSectionsToPdfBlob(
    'Multilingual Pagination Verification',
    'Bhasha Library Test Edition',
    [
      {
        heading: 'Chapter 1: Pagination & Layout',
        paragraphs: longParas,
      },
      {
        heading: 'अध्याय 2: हिन्दी संयुक्ताक्षर',
        paragraphs: ['क्ष त्र ज्ञ क्रि — देवनागरी संयुक्त अक्षर और मात्राएँ।'],
      },
      {
        heading: 'باب 3: اردو اور عربی',
        paragraphs: ['یہ اردو اور عربی متن دائیں سے بائیں (RTL) ترتیب میں ہے\u06D4'],
        rtl: true,
      },
    ]
  );

  assert.equal(blob.type, 'application/pdf');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const header = new TextDecoder().decode(bytes.slice(0, 5));
  assert.equal(header, '%PDF-');

  const parsedDoc = await PDFDocument.load(bytes);
  assert.ok(parsedDoc.getPageCount() >= 2, 'Long chapter must automatically paginate across >= 2 pages');
});
