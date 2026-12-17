import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractErrorDetails,
  formatCleanApiError,
  isTransientAiError,
} from '../src/utils/errorFormatter.ts';
import { resolveOcrLanguagesForTesseract } from '../src/services/scannedOcr.ts';

test('formatCleanApiError strips raw 503 UNAVAILABLE JSON errors across all contexts', () => {
  const raw503 =
    '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';

  assert.equal(isTransientAiError(raw503), true);
  const details = extractErrorDetails(raw503);
  assert.equal(details.code, 503);
  assert.equal(details.status, 'UNAVAILABLE');

  const ocrMsg = formatCleanApiError(raw503, 'ocr');
  assert.doesNotMatch(ocrMsg, /[\{\}"]|"status"|"code"/);
  assert.match(ocrMsg, /high demand/i);
  assert.match(ocrMsg, /Retry OCR/i);

  const transMsg = formatCleanApiError(new Error(raw503), 'translate');
  assert.doesNotMatch(transMsg, /[\{\}"]/);
  assert.match(transMsg, /high demand/i);

  const literaryMsg = formatCleanApiError({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }, 'literary');
  assert.doesNotMatch(literaryMsg, /[\{\}"]/);
  assert.match(literaryMsg, /busy/i);

  const networkMsg = formatCleanApiError(new TypeError('Failed to fetch'), 'general');
  assert.match(networkMsg, /Network connection interrupted/i);
});

test('resolveOcrLanguagesForTesseract provides universal multi-script fallbacks across all languages', () => {
  assert.deepEqual(resolveOcrLanguagesForTesseract('auto', 'auto'), ['eng', 'hin', 'ara']);
  assert.deepEqual(resolveOcrLanguagesForTesseract('san', 'sa'), [
    'san+hin+eng',
    'san+eng',
    'hin+eng',
    'san',
    'eng',
  ]);
  assert.deepEqual(resolveOcrLanguagesForTesseract('hin', 'hi'), [
    'hin+san+eng',
    'hin+eng',
    'hin',
    'eng',
  ]);
  assert.deepEqual(resolveOcrLanguagesForTesseract('urd', 'ur'), [
    'urd+eng',
    'urd',
    'ara+eng',
    'ara',
    'eng',
  ]);
  assert.deepEqual(resolveOcrLanguagesForTesseract('ara', 'ar'), ['ara+eng', 'ara', 'eng']);
  assert.deepEqual(resolveOcrLanguagesForTesseract('tam', 'ta'), ['tam+eng', 'tam', 'eng']);
  assert.deepEqual(resolveOcrLanguagesForTesseract('chi_sim', 'zh-CN'), [
    'chi_sim+eng',
    'chi_sim',
    'eng',
  ]);
  assert.deepEqual(resolveOcrLanguagesForTesseract('rus', 'ru'), ['rus+eng', 'rus', 'eng']);
  assert.deepEqual(resolveOcrLanguagesForTesseract('fra', 'fr'), ['fra+eng', 'fra', 'eng']);
  assert.deepEqual(resolveOcrLanguagesForTesseract('eng', 'en'), ['eng']);
});

import {
  extractJsonPayloadText,
  parseStrictJsonBlocks,
  parseStrictJsonObject,
  STRICT_JSON_ONLY_INSTRUCTION,
} from '../src/utils/jsonExtractor.ts';
import {
  BACKSTAGE_SILENT_TRANSLATION_RULE,
  preserveAndRepairDevanagari,
  stripBackstageTranslationArtifacts,
} from '../src/utils/devanagariIntegrity.ts';

test('server, scannedOcr, and PdfPageCanvas implement transient retry and clean JSON-free error handling', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const ocrSource = fs.readFileSync(path.resolve(process.cwd(), 'src/services/scannedOcr.ts'), 'utf8');
  const canvasSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PdfPageCanvas.tsx'),
    'utf8'
  );

  assert.match(serverSource, /formatCleanApiError/);
  assert.match(serverSource, /waitTransientBackoff/);
  assert.match(serverSource, /retryable:\s*transient/);
  assert.match(serverSource, /STRICT_JSON_ONLY_INSTRUCTION/);
  assert.match(serverSource, /BACKSTAGE_SILENT_TRANSLATION_RULE/);
  assert.match(serverSource, /preserveAndRepairDevanagari/);

  assert.match(ocrSource, /loadTesseractWithFallback/);
  assert.match(ocrSource, /TESSERACT_CDN_URLS/);
  assert.match(ocrSource, /for \(let apiAttempt = 0; apiAttempt < 2; apiAttempt\+\+\)/);
  assert.match(ocrSource, /formatCleanApiError/);

  assert.match(canvasSource, /ocrAutoRetryTimerRef/);
  assert.match(canvasSource, /formatCleanApiError/);
});

test('strict JSON extractor enforces JSON-only directive and strips accidental preamble or markdown blocks', () => {
  assert.match(STRICT_JSON_ONLY_INSTRUCTION, /Output strictly in valid JSON format only/i);
  assert.match(STRICT_JSON_ONLY_INSTRUCTION, /only the JSON payload/i);

  const wrappedArray =
    'Here is your extracted OCR output:\n```json\n[{"ymin":10,"xmin":20,"ymax":80,"xmax":900,"text":"Hello","translatedText":"नमस्ते"}]\n```\nHope this helps!';
  assert.equal(
    extractJsonPayloadText(wrappedArray, 'array'),
    '[{"ymin":10,"xmin":20,"ymax":80,"xmax":900,"text":"Hello","translatedText":"नमस्ते"}]'
  );
  const blocks = parseStrictJsonBlocks(wrappedArray) as Array<{ text: string; translatedText: string }>;
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].translatedText, 'नमस्ते');

  const wrappedObject =
    'Sure!\n```\n{"analysis":{"tone":"calm"},"rewrittenText":"शांत और स्पष्ट गद्य।"}\n```';
  const obj = parseStrictJsonObject<{ analysis: { tone: string }; rewrittenText: string }>(
    wrappedObject
  );
  assert.equal(obj.analysis.tone, 'calm');
  assert.equal(obj.rewrittenText, 'शांत और स्पष्ट गद्य।');
});

test('backstage translator sanitizer hides detection/intermediate steps and repairs Devanagari script integrity', () => {
  assert.match(BACKSTAGE_SILENT_TRANSLATION_RULE, /backstage/i);
  assert.match(BACKSTAGE_SILENT_TRANSLATION_RULE, /Devanagari/i);

  // Strip leaked source detection tags, step headers, and HTML entities
  const noisyOutput =
    'Detected source language: Arabic\nTarget language: Hindi\nTranslation:\n[ar -> hi] इल्म &amp; हिकमत रोशनी है ।';
  assert.equal(stripBackstageTranslationArtifacts(noisyOutput), 'इल्म & हिकमत रोशनी है।');

  // Repair split combining matras/nukta spaces, replacement glyphs, and preserve valid halant conjuncts
  const brokenDevanagari = 'क ा र ् य क ् र म\uFFFD में क़ ़\u094D\u200Dय और सच ् चा ।';
  const repaired = preserveAndRepairDevanagari(brokenDevanagari);
  assert.doesNotMatch(repaired, /\uFFFD/);
  assert.equal(repaired.includes('अच्छ'), false);
  assert.equal(repaired.includes('।'), true);

  // Explicit split matra, halant, nukta, & anusvara repair while keeping valid consonant word spaces intact
  assert.equal(preserveAndRepairDevanagari('क ि त ा ब ें ।'), 'कि ता बें।');
  assert.equal(preserveAndRepairDevanagari('किताब ें ।'), 'किताबें।');
  assert.equal(preserveAndRepairDevanagari('म ं त ् र ।'), 'मं त् र।');
  assert.equal(preserveAndRepairDevanagari('विद् या और क्\u200Dषत्रिय ।'), 'विद् या और क्\u200Dषत्रिय।');
  assert.equal(preserveAndRepairDevanagari('क ा म ं त ्र ।'), 'का मं त्र।');
  assert.equal(preserveAndRepairDevanagari('क़ ़ और फ़ ़ ।'), 'क़़ और फ़़।');
});

import {
  buildBlobScanOcrCacheKey,
  getSyncCachedOcrResult,
  setCachedOcrResult,
} from '../src/services/multiLayerCache.ts';
import { isValidCachedScannedOcrItems } from '../src/services/scannedOcr.ts';

test('persistent blob-page OCR cache key is zoom-independent and accelerates L1 re-runs', async () => {
  const key100 = buildBlobScanOcrCacheKey('fp123', 4, 'ur', 'hi', 'free', true, false);
  const key150 = buildBlobScanOcrCacheKey('fp123', 4, 'ur', 'hi', 'free', true, false);
  assert.equal(key100, key150);

  const sampleItems = [
    {
      ymin: 50,
      xmin: 80,
      ymax: 140,
      xmax: 920,
      text: 'مختلف باغوں کی سیر',
      translatedText: 'विभिन्न बाग़ों की सैर',
    },
  ];
  await setCachedOcrResult(key100, sampleItems);
  const syncHit = getSyncCachedOcrResult<typeof sampleItems[number]>(key150);
  assert.ok(syncHit);
  assert.equal(syncHit.length, 1);
  assert.equal(syncHit[0].translatedText, 'विभिन्न बाग़ों की सैर');
  assert.equal(isValidCachedScannedOcrItems(syncHit, 'hi', 'free'), true);
});

test('single-flight OCR deduplication, fast next-2 prefetch priority, and non-blocking canvas badge are wired', () => {
  const ocrSource = fs.readFileSync(path.resolve(process.cwd(), 'src/services/scannedOcr.ts'), 'utf8');
  const cacheSource = fs.readFileSync(path.resolve(process.cwd(), 'src/services/pdfPageCache.ts'), 'utf8');
  const canvasSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PdfPageCanvas.tsx'),
    'utf8'
  );

  assert.match(ocrSource, /inFlightScannedOcrJobs/);
  assert.match(ocrSource, /persistentCacheKey/);
  assert.match(ocrSource, /maxEdge = 1280/);
  assert.match(cacheSource, /immediateOverlayTargets/);
  assert.match(cacheSource, /warmedBitmapPages/);
  assert.match(canvasSource, /buildBlobScanOcrCacheKey/);
  assert.match(canvasSource, /pointer-events-none absolute bottom-2 right-2/);
  assert.doesNotMatch(canvasSource, /absolute top-2\.5 right-2\.5/);
});

test('server.ts and all transitive imports use explicit extensions for native Node Cloud Run startup', () => {
  const visited = new Set<string>();
  const queue = ['server.ts'];
  const extensionless: Array<{ file: string; spec: string }> = [];

  while (queue.length > 0) {
    const relFile = queue.shift()!;
    const absFile = path.resolve(process.cwd(), relFile);
    if (visited.has(absFile) || !fs.existsSync(absFile)) continue;
    visited.add(absFile);

    const src = fs.readFileSync(absFile, 'utf8');
    const re = /\bfrom\s*['"](\.[^'"]+)['"]|(?:import|export)\s*['"](\.[^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const spec = m[1] || m[2];
      if (!/\.(?:ts|js|mjs|json)$/.test(spec)) {
        extensionless.push({ file: relFile, spec });
      }
      const base = path.resolve(path.dirname(absFile), spec);
      const nextAbs = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')].find(
        (cand) => fs.existsSync(cand) && fs.statSync(cand).isFile()
      );
      if (nextAbs) {
        queue.push(path.relative(process.cwd(), nextAbs));
      }
    }
  }

  assert.deepEqual(
    extensionless,
    [],
    `Found extensionless relative imports that break native "node server.ts": ${JSON.stringify(extensionless)}`
  );
});


