import { findWorldLanguage } from '../data/languages';
import { yieldToMainThread } from '../utils/asyncYield';
import { formatCleanApiError, isTransientAiError } from '../utils/errorFormatter';
import {
  preserveAndRepairDevanagari,
  stripBackstageTranslationArtifacts,
} from '../utils/devanagariIntegrity';
import {
  buildOcrCacheKey,
  getCachedOcrResult,
  getSyncCachedOcrResult,
  setCachedOcrResult,
} from './multiLayerCache';
import { isReadablePdfText } from './pdfLayoutEngine';
import { translateParagraphsAligned } from './translator';
import { fetchApiWithFallback, isHtmlFallbackResponse } from './platformConfig';
import type { TranslationMode } from '../types';

export interface ScannedOcrItem {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  text: string;
  translatedText?: string;
}

const VALID_SHORT_ALLCAPS_WHITELIST = new Set([
  'MR', 'MS', 'DR', 'ST', 'PM', 'AM', 'CE', 'BC', 'AD', 'UK', 'US', 'TV', 'ID', 'NO',
  'IN', 'ON', 'AT', 'TO', 'BY', 'OF', 'OR', 'IF', 'IS', 'IT', 'AS', 'AN', 'VS',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII',
]);

const VALID_UNIT_SUFFIX_RE = /^\d+(?:st|nd|rd|th|px|pt|cm|mm|km|kg|mg|ml|hr|am|pm)$/i;
const VERSION_OR_CHAPTER_CODE_RE = /^(?:v|p|ch|fig|sec)\d+$/i;

/**
 * Evaluates a single raw OCR block or line before translation to detect Tesseract hallucinations
 * (erratic mid-word camelCase like "MocomRenoy", interleaved digits like "mi2vileQhg" / "cf3c",
 * stray border/symbol junk like "<ee@days" / "= ; >", or vowel-starved consonant strings).
 * Safely accepts genuine prose in English, European, Devanagari/Sanskrit, Arabic/Urdu, and Indic scripts.
 */
export function isReadableOcrText(rawText: string, confidence?: number): boolean {
  const clean = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean || !isReadablePdfText(clean)) return false;

  if (typeof confidence === 'number' && Number.isFinite(confidence)) {
    if (confidence < 30) return false;
    if (confidence < 44 && clean.length < 28) return false;
  }

  const nonWs = clean.replace(/\s+/g, '');
  if (nonWs.length === 0) return false;

  const strayNoiseSymbols = (clean.match(/[@\\|~$^_=<>`]/g) || []).length;
  if (strayNoiseSymbols >= 2 && strayNoiseSymbols / nonWs.length > 0.08) {
    return false;
  }
  if (clean.length < 22 && /^[=:;>\\~<*|$@`]+/.test(clean)) {
    return false;
  }

  const latinLetters = (clean.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  const allLetters = (clean.match(/\p{L}/gu) || []).length;
  const nonLatinLetters = Math.max(0, allLetters - latinLetters);

  if (latinLetters >= nonLatinLetters && latinLetters >= 3) {
    const rawTokens = clean.split(/\s+/).filter(Boolean);
    const wordTokens: string[] = [];
    let noisyWords = 0;

    for (const rawTok of rawTokens) {
      const stripped = rawTok.replace(/^[("'\[\u2018\u201C]+|[)"'\],.;:!?'\u2019\u201D]+$/g, '');
      if (!stripped) continue;
      // Numeric values / years / ordinals are valid tokens
      if (/^\d+(?:[-–.,:/]\d+)*$/.test(stripped) || VALID_UNIT_SUFFIX_RE.test(stripped)) {
        continue;
      }
      if (!/[A-Za-z\u00C0-\u024F]/.test(stripped)) {
        // Standalone dangling symbol token like "<" "=" ">" "\"
        if (/[@\\|~$^_=<>`()]/.test(rawTok)) {
          wordTokens.push(rawTok);
          noisyWords++;
        }
        continue;
      }

      wordTokens.push(stripped);
      const lettersOnly = stripped.replace(/[^A-Za-z]/g, '');
      let tokenNoisy = false;

      // 1. Digits interleaved inside letters ("mi2vileQhg", "cf3c", "40ped", "0b")
      if (
        !VERSION_OR_CHAPTER_CODE_RE.test(stripped) &&
        (/[A-Za-z]\d+[A-Za-z]/.test(stripped) ||
          /\d+[A-Za-z]{2,}/.test(stripped) ||
          /[A-Za-z]{2,}\d+/.test(stripped))
      ) {
        tokenNoisy = true;
      }

      // 2. Stray internal OCR punctuation/brackets inside a word ("<ee@days", "th)", "a|b")
      if (
        !tokenNoisy &&
        (/[A-Za-z][@\\|~$^_=<>)\]({][A-Za-z]/.test(rawTok) ||
          /^[@\\|~$^_=<>)\]]/.test(rawTok) ||
          /[A-Za-z][)\\(<@~^$]$/.test(rawTok))
      ) {
        tokenNoisy = true;
      }

      // 3. Erratic mid-word camelCase ("MocomRenoy") in ordinary prose
      if (
        !tokenNoisy &&
        /[a-z][A-Z][a-z]/.test(stripped) &&
        !/^(?:Mc|Mac|De|La|Van|Von|Le|O')[A-Z]/.test(stripped)
      ) {
        tokenNoisy = true;
      }

      // 4. Unnatural doubled onset ("aad", "ssintsiortn") or vowel-starved consonant clusters
      if (
        !tokenNoisy &&
        ((/^(?:aa|ii|uu)[b-df-hj-np-tv-z]/i.test(lettersOnly) &&
          !/^(?:aaron|aardvark)/i.test(lettersOnly)) ||
          /^(?:bb|cc|dd|ff|gg|hh|jj|kk|mm|nn|pp|qq|rr|ss|tt|vv|ww|xx|zz)[a-z]{2,}/i.test(
            lettersOnly
          ))
      ) {
        tokenNoisy = true;
      }
      if (!tokenNoisy && lettersOnly.length >= 2) {
        const vowels = (lettersOnly.match(/[aeiouyAEIOUY]/g) || []).length;
        const isAllCaps = lettersOnly === lettersOnly.toUpperCase();
        if (lettersOnly.length >= 4 && vowels === 0) {
          tokenNoisy = true;
        } else if (
          isAllCaps &&
          lettersOnly.length >= 2 &&
          vowels === 0 &&
          !VALID_SHORT_ALLCAPS_WHITELIST.has(lettersOnly)
        ) {
          tokenNoisy = true;
        } else if (
          lettersOnly.length >= 5 &&
          (/[bcdfghjklmnpqrstvwxz]{6,}/i.test(lettersOnly) ||
            /(?:hbv|yrdl|qhg|vileq|zmf|qz|jq|zx|xj|qx|vx|zq)/i.test(lettersOnly) ||
            vowels / lettersOnly.length < 0.14)
        ) {
          tokenNoisy = true;
        }
      }

      if (tokenNoisy) {
        noisyWords++;
      }
    }

    if (wordTokens.length === 1 && noisyWords === 1 && clean.length >= 3) {
      return false;
    }
    if (wordTokens.length >= 2 && noisyWords / wordTokens.length > 0.28) {
      return false;
    }
  }

  return true;
}

const LIST_OR_HEADING_START_RE = /^\s*(?:[-*•▪▸‣]|\(?\d{1,3}\s*[-–.)]|\(?[a-zA-Z][.)])\s+/;

/**
 * Normalizes raw OCR fragments into clean, readable prose:
 * joins hyphenated line-wraps, strips stray leading margin punctuation, and normalizes spacing.
 */
export function cleanOcrParagraphText(rawText: string): string {
  let out = preserveAndRepairDevanagari((rawText || '').replace(/\r\n?/g, '\n'));
  // Join English/Latin hyphenated line breaks ("impor-\ntant" -> "important")
  out = out.replace(/([A-Za-z\u00C0-\u024F]{2,})-\s*\n+\s*([a-z\u00C0-\u024F]{2,})/g, '$1$2');
  out = out
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .trim();
  // Strip stray leading margin symbols captured before prose
  out = out.replace(/^[=:;>\\~|<*^`\s]*[=:;>\\~|<*^`]\s+(?=[\p{L}0-9"'])/u, '');
  out = out.replace(/\s+([,.;:!?।॥])/g, '$1');
  return preserveAndRepairDevanagari(out.replace(/\s+/g, ' ').trim());
}

const NON_LATIN_TARGET_LANGS = new Set([
  'hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne', 'brx',
  'ur', 'ar', 'fa', 'ps', 'sd', 'ks', 'ug', 'ckb',
  'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'as', 'si',
  'ru', 'uk', 'bg', 'sr', 'el', 'he', 'ja', 'ko', 'zh', 'th', 'km', 'lo', 'my',
]);

const DEVANAGARI_TARGET_LANGS = new Set([
  'hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne',
]);

/**
 * Detects broken, gibberish, or phonetic transliteration artifacts in a translated block
 * when accurate natural translation (`mode !== 'transliterate'`) was requested.
 */
export function isCleanTranslatedOutput(
  sourceText: string,
  translatedText: string,
  targetLang: string,
  mode: TranslationMode = 'free'
): boolean {
  const cleanOut = cleanOcrParagraphText(translatedText);
  if (!cleanOut || !isReadablePdfText(cleanOut)) return false;
  if (mode === 'transliterate') return true;

  const tlBase = (targetLang || 'hi').split('-')[0].toLowerCase();
  const cleanSrc = cleanOcrParagraphText(sourceText);

  if (NON_LATIN_TARGET_LANGS.has(tlBase)) {
    const outLatinTokens = (cleanOut.match(/[A-Za-z][A-Za-z0-9@\\|_$^~`<>{}()[\]-]{2,}/g) || []);
    // Reject mixed-script Latin OCR gibberish left untranslated inside non-Latin output
    for (const tok of outLatinTokens) {
      if (tok.length >= 4 && !VALID_SHORT_ALLCAPS_WHITELIST.has(tok.toUpperCase()) && !isReadableOcrText(tok)) {
        return false;
      }
    }

    const outLetters = (cleanOut.match(/\p{L}/gu) || []).length;
    const outLatinLetters = (cleanOut.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
    const srcLatinLetters = (cleanSrc.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
    if (outLetters >= 12 && outLatinLetters / outLetters > 0.42) {
      return false;
    }
    if (srcLatinLetters >= 10 && cleanOut === cleanSrc) {
      return false;
    }
  }

  if (DEVANAGARI_TARGET_LANGS.has(tlBase)) {
    const devaWords = cleanOut.match(/[\u0900-\u097F]+/g) || [];
    for (const word of devaWords) {
      // Unnaturally long unspaced Devanagari compound typical of phonetic English transliteration blobs
      if (word.length >= 20) {
        return false;
      }
    }
    if (devaWords.length >= 3) {
      // Excessive English-sound chandra vowels (ॉ/ॅ) across words indicate raw phonetic transliteration
      const chandraPhoneticWords = devaWords.filter((w) => /[\u0949\u0945\u090D\u0911]/.test(w)).length;
      if (chandraPhoneticWords >= 3 && chandraPhoneticWords / devaWords.length >= 0.42) {
        return false;
      }
    }
  }

  return true;
}

export interface CleanOcrParagraphRegion {
  text: string;
  confidence?: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * Merges fragmented Tesseract line boxes in the same column into clean coherent paragraphs
 * with union bounding boxes before translation, dramatically improving translation context
 * while preserving multi-column & side-by-side spatial layout fidelity.
 */
export function groupOcrRegionsToCleanParagraphs(
  regions: Array<{
    text: string;
    confidence?: number;
    bbox: { x0: number; y0: number; x1: number; y1: number };
  }>,
  pageWidth: number,
  pageHeight: number
): CleanOcrParagraphRegion[] {
  const valid = (regions || [])
    .map((r) => ({
      text: cleanOcrParagraphText(r.text || ''),
      confidence: r.confidence,
      bbox: r.bbox,
    }))
    .filter((r) => r.text.length > 0 && r.bbox && isReadableOcrText(r.text, r.confidence));

  if (valid.length === 0) return [];

  // Detect persistent vertical column gutters so body text and side marginalia/columns never merge
  const ocrGutters: Array<{ start: number; end: number; mid: number }> = [];
  if (valid.length >= 4 && pageWidth > 40) {
    const heights = valid.map((r) => Math.max(8, r.bbox.y1 - r.bbox.y0)).sort((a, b) => a - b);
    const medH = heights[Math.floor(heights.length / 2)] || 14;
    const colCandidates = valid.filter((r) => {
      const rw = r.bbox.x1 - r.bbox.x0;
      const rh = Math.max(8, r.bbox.y1 - r.bbox.y0);
      if (rw <= 2 || rw >= pageWidth * 0.78) return false;
      if (rh >= medH * 1.32) return false;
      const leftMargin = Math.max(0, r.bbox.x0);
      const rightMargin = Math.max(0, pageWidth - r.bbox.x1);
      if (rw >= pageWidth * 0.44 && Math.abs(leftMargin - rightMargin) <= pageWidth * 0.07) {
        return false;
      }
      return true;
    });
    if (colCandidates.length >= 4) {
      const bucketCount = Math.max(80, Math.min(320, Math.round(pageWidth / 2)));
      const bucketW = pageWidth / bucketCount;
      const occupancy = new Uint16Array(bucketCount);
      let minLeft = pageWidth;
      let maxRight = 0;
      let lineHSum = 0;
      for (const r of colCandidates) {
        const l = Math.max(0, r.bbox.x0);
        const rt = Math.min(pageWidth, r.bbox.x1);
        if (rt <= l) continue;
        minLeft = Math.min(minLeft, l);
        maxRight = Math.max(maxRight, rt);
        lineHSum += Math.max(8, r.bbox.y1 - r.bbox.y0);
        const b0 = Math.max(0, Math.floor(l / bucketW));
        const b1 = Math.min(bucketCount - 1, Math.floor((rt - 0.01) / bucketW));
        for (let b = b0; b <= b1; b++) occupancy[b] += 1;
      }
      const avgH = lineHSum / Math.max(1, colCandidates.length);
      const minGutterW = Math.max(avgH * 0.58, pageWidth * 0.0085);
      const sB = Math.min(bucketCount - 1, Math.ceil((minLeft + avgH) / bucketW));
      const eB = Math.max(0, Math.floor((maxRight - avgH) / bucketW));
      let runStart = -1;
      for (let b = sB; b <= eB; b++) {
        if (occupancy[b] === 0) {
          if (runStart === -1) runStart = b;
        } else if (runStart !== -1) {
          const sx = runStart * bucketW;
          const ex = b * bucketW;
          if (ex - sx >= minGutterW) {
            let leftCount = 0;
            let rightCount = 0;
            for (const c of colCandidates) {
              if (c.bbox.x1 <= sx + 2) leftCount++;
              else if (c.bbox.x0 >= ex - 2) rightCount++;
            }
            if (leftCount >= 2 && rightCount >= 2) {
              ocrGutters.push({ start: sx, end: ex, mid: (sx + ex) * 0.5 });
            }
          }
          runStart = -1;
        }
      }
    }
  }
  const ocrCrossesGutter = (x0: number, x1: number) =>
    ocrGutters.some((g) => x0 < g.mid - 1 && x1 > g.mid + 1);

  valid.sort((a, b) => {
    const ah = Math.max(8, a.bbox.y1 - a.bbox.y0);
    const bh = Math.max(8, b.bbox.y1 - b.bbox.y0);
    if (Math.abs(a.bbox.y0 - b.bbox.y0) <= Math.min(ah, bh) * 0.48) {
      return a.bbox.x0 - b.bbox.x0;
    }
    return a.bbox.y0 - b.bbox.y0;
  });

  const merged: Array<
    CleanOcrParagraphRegion & {
      lineHeight: number;
      count: number;
      lastLineY1: number;
      bodyLeftX: number;
      lastRight: number;
      lastText: string;
    }
  > = [];

  for (const reg of valid) {
    const rw = Math.max(8, reg.bbox.x1 - reg.bbox.x0);
    const rh = Math.max(8, reg.bbox.y1 - reg.bbox.y0);

    let matchTarget:
      | (CleanOcrParagraphRegion & {
          lineHeight: number;
          count: number;
          lastLineY1: number;
          bodyLeftX: number;
          lastRight: number;
          lastText: string;
        })
      | null = null;

    if (!LIST_OR_HEADING_START_RE.test(reg.text)) {
      let bestScore = Number.POSITIVE_INFINITY;
      for (let i = merged.length - 1; i >= Math.max(0, merged.length - 16); i--) {
        const cand = merged[i];
        if (cand.text.length + reg.text.length >= 2400) continue;

        const candW = Math.max(8, cand.bbox.x1 - cand.bbox.x0);
        const gapY = reg.bbox.y0 - cand.lastLineY1;
        const avgLineH = Math.max(8, (cand.lineHeight + rh) * 0.5);
        if (gapY < -avgLineH * 0.4 || gapY > avgLineH * 1.18) continue;

        // Guard 0: Never merge across a detected vertical column gutter
        const unionX0 = Math.min(cand.bbox.x0, reg.bbox.x0);
        const unionX1 = Math.max(cand.bbox.x1, reg.bbox.x1);
        if (
          ocrCrossesGutter(unionX0, unionX1) &&
          !ocrCrossesGutter(cand.bbox.x0, cand.bbox.x1) &&
          !ocrCrossesGutter(reg.bbox.x0, reg.bbox.x1)
        ) {
          continue;
        }

        const horizOverlap =
          Math.min(cand.bbox.x1, reg.bbox.x1) - Math.max(cand.bbox.x0, reg.bbox.x0);
        const minW = Math.min(candW, rw);
        const widthRatio = Math.max(candW, rw) / Math.max(8, minW);

        // Guard 1: Don't swallow a narrow column under a wide header/title or expand a narrow column across page
        if (widthRatio > 2.35 && Math.max(candW, rw) > pageWidth * 0.58) continue;

        // Guard 1b: Detect indented first line of a new book paragraph
        const indentAmount = reg.bbox.x0 - cand.bodyLeftX;
        const looksLikeIndentedPara =
          cand.count >= 1 &&
          indentAmount >= avgLineH * 0.65 &&
          indentAmount <= Math.max(avgLineH * 4.5, candW * 0.25) &&
          (/[.!?।॥"'”’):]$/.test(cand.lastText.trim()) ||
            cand.lastRight < cand.bbox.x1 - avgLineH * 1.4 ||
            candW > rw * 1.05);
        if (looksLikeIndentedPara) continue;

        const leftAligned =
          Math.abs(reg.bbox.x0 - cand.bodyLeftX) <= Math.max(avgLineH * 2.2, pageWidth * 0.045);
        const rightAligned =
          Math.abs(reg.bbox.x1 - cand.bbox.x1) <= Math.max(avgLineH * 2.2, pageWidth * 0.045);
        const centerAligned =
          Math.abs((cand.bbox.x0 + cand.bbox.x1) * 0.5 - (reg.bbox.x0 + reg.bbox.x1) * 0.5) <=
          Math.max(avgLineH * 1.8, pageWidth * 0.035);

        const sameCol =
          horizOverlap > minW * 0.28 ||
          ((leftAligned || rightAligned || centerAligned) && horizOverlap >= -avgLineH * 0.5);
        if (!sameCol) continue;

        const similarHeight = rh / cand.lineHeight >= 0.68 && rh / cand.lineHeight <= 1.45;
        if (!similarHeight) continue;

        const terminalShortHeading =
          cand.count === 1 &&
          cand.text.length < 48 &&
          !/[.!?।॥,:;]$/.test(cand.text) &&
          candW < pageWidth * 0.55 &&
          !/^[a-z\u00C0-\u024F]/.test(reg.text) &&
          (gapY > avgLineH * 0.35 || cand.lineHeight > rh * 1.14);
        if (terminalShortHeading) continue;

        // Guard 2: If merging would swallow horizontally adjacent row siblings on the same band, block it
        const hasSiblingCrossingUnion = valid.some(
          (other) =>
            other !== reg &&
            other.bbox.y1 > cand.bbox.y0 &&
            other.bbox.y0 < reg.bbox.y1 &&
            other.bbox.x0 < unionX1 - 6 &&
            other.bbox.x1 > unionX0 + 6 &&
            !(
              other.bbox.x0 >= unionX0 - 4 &&
              other.bbox.x1 <= unionX1 + 4 &&
              other.bbox.y0 >= cand.bbox.y0 &&
              other.bbox.y1 <= reg.bbox.y1
            )
        );
        if (hasSiblingCrossingUnion) continue;

        const score = Math.abs(gapY) + Math.abs(cand.bodyLeftX - reg.bbox.x0) * 0.25;
        if (score < bestScore) {
          bestScore = score;
          matchTarget = cand;
        }
      }
    }

    if (matchTarget) {
      const joined = `${matchTarget.text} ${reg.text}`;
      matchTarget.text = cleanOcrParagraphText(
        joined.replace(/([A-Za-z\u00C0-\u024F]{2,})-\s+([a-z\u00C0-\u024F]{2,})/g, '$1$2')
      );
      matchTarget.bbox = {
        x0: Math.max(0, Math.min(matchTarget.bbox.x0, reg.bbox.x0)),
        y0: Math.max(0, Math.min(matchTarget.bbox.y0, reg.bbox.y0)),
        x1: Math.min(pageWidth, Math.max(matchTarget.bbox.x1, reg.bbox.x1)),
        y1: Math.min(pageHeight, Math.max(matchTarget.bbox.y1, reg.bbox.y1)),
      };
      matchTarget.lastLineY1 = Math.max(matchTarget.lastLineY1, reg.bbox.y1);
      if (reg.bbox.x0 < matchTarget.bodyLeftX) {
        matchTarget.bodyLeftX = reg.bbox.x0;
      }
      matchTarget.lastRight = reg.bbox.x1;
      matchTarget.lastText = reg.text;
      if (typeof matchTarget.confidence === 'number' && typeof reg.confidence === 'number') {
        matchTarget.confidence =
          (matchTarget.confidence * matchTarget.count + reg.confidence) / (matchTarget.count + 1);
      }
      matchTarget.lineHeight =
        (matchTarget.lineHeight * matchTarget.count + rh) / (matchTarget.count + 1);
      matchTarget.count += 1;
    } else {
      merged.push({
        text: reg.text,
        confidence: reg.confidence,
        bbox: { ...reg.bbox },
        lineHeight: rh,
        count: 1,
        lastLineY1: reg.bbox.y1,
        bodyLeftX: reg.bbox.x0,
        lastRight: reg.bbox.x1,
        lastText: reg.text,
      });
    }
  }

  // Sort paragraphs cleanly by columns / top-to-bottom spatial flow while preserving multi-column coordinates
  return merged.map(({ text, confidence, bbox }) => ({ text, confidence, bbox }));
}

async function repairSingleTranslatedBlock(
  sourceText: string,
  sourceLang: string,
  targetLang: string,
  mode: TranslationMode,
  simpleOutput: boolean,
  signal: AbortSignal
): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const resp = await fetchApiWithFallback('/api/translate', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sl: sourceLang || 'auto',
        tl: targetLang,
        q: sourceText,
        mode,
        simple: simpleOutput,
        preferGemini: true,
      }),
    });
    if (!resp.ok || isHtmlFallbackResponse(resp)) return null;
    const json = await resp.json();
    if (!Array.isArray(json) || !Array.isArray(json[0])) return null;
    const joined = (json[0] as Array<[string, ...unknown[]]>)
      .map((seg) => (typeof seg?.[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    const cleaned = cleanOcrParagraphText(joined);
    return isCleanTranslatedOutput(sourceText, cleaned, targetLang, mode) ? cleaned : null;
  } catch {
    return null;
  }
}

/**
 * Page-level OCR acceptance gate: checks that surviving blocks contain substantial coherent text
 * and didn't lose the majority of extracted lines to hallucination filtering.
 */
export function hasReadableOcrParagraphs(
  paragraphs: string[],
  pageConfidence?: number
): boolean {
  const nonEmpty = (paragraphs || []).map((p) => (p || '').trim()).filter(Boolean);
  if (nonEmpty.length === 0) return false;

  if (typeof pageConfidence === 'number' && Number.isFinite(pageConfidence) && pageConfidence < 36) {
    return false;
  }

  let validCount = 0;
  let validChars = 0;
  let totalChars = 0;

  for (const para of nonEmpty) {
    totalChars += para.length;
    if (isReadableOcrText(para)) {
      validCount++;
      validChars += para.length;
    }
  }

  if (validCount === 0 || validChars < 8) return false;
  if (totalChars > 0 && validChars / totalChars < 0.5) return false;

  return true;
}

/**
 * Produces a temporary grayscale-contrast-stretched offscreen copy of a scanned page canvas
 * for Tesseract OCR so yellowed/faint ink reads accurately without modifying the displayed scan.
 */
export function createContrastEnhancedOcrCanvas(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
  if (typeof document === 'undefined') return sourceCanvas;
  const sw = Math.max(1, sourceCanvas.width);
  const sh = Math.max(1, sourceCanvas.height);
  const longest = Math.max(sw, sh);
  const targetScale = longest < 1400 ? Math.min(1.5, 1600 / longest) : 1;

  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * targetScale));
  out.height = Math.max(1, Math.round(sh * targetScale));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceCanvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, out.width, out.height);

  try {
    const imgData = ctx.getImageData(0, 0, out.width, out.height);
    const data = imgData.data;
    const hist = new Uint32Array(256);
    const totalPixels = out.width * out.height;
    const stride = Math.max(1, Math.floor(totalPixels / 16_000));

    for (let p = 0; p < totalPixels; p += stride) {
      const idx = p * 4;
      const lum = Math.min(
        255,
        Math.max(0, Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]))
      );
      hist[lum]++;
    }

    const sampledTotal = Math.max(1, Math.ceil(totalPixels / stride));
    let acc = 0;
    let pLow = 0;
    let pHigh = 255;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (pLow === 0 && acc >= sampledTotal * 0.04) pLow = i;
      if (acc >= sampledTotal * 0.88) {
        pHigh = i;
        break;
      }
    }

    const span = Math.max(24, pHigh - pLow);
    const scale = 255 / span;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const stretched = Math.max(0, Math.min(255, Math.round((lum - pLow) * scale)));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Preserve un-stretched canvas copy on readback errors
  }

  return out;
}

export function encodeCanvasForOcrUpload(
  canvas: HTMLCanvasElement,
  maxEdge = 1280,
  quality = 0.78
): string {
  const cw = Math.max(1, canvas.width);
  const ch = Math.max(1, canvas.height);
  const longest = Math.max(cw, ch);
  if (longest <= maxEdge) {
    return canvas.toDataURL('image/jpeg', quality);
  }
  const ratio = maxEdge / longest;
  const scaled = document.createElement('canvas');
  scaled.width = Math.max(1, Math.round(cw * ratio));
  scaled.height = Math.max(1, Math.round(ch * ratio));
  const sCtx = scaled.getContext('2d');
  if (!sCtx) {
    return canvas.toDataURL('image/jpeg', quality);
  }
  sCtx.fillStyle = '#FFFFFF';
  sCtx.fillRect(0, 0, scaled.width, scaled.height);
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
  const encoded = scaled.toDataURL('image/jpeg', quality);
  scaled.width = 0;
  scaled.height = 0;
  return encoded;
}

function computeImageStringHash(dataUrl: string): string {
  let h = 2166136261;
  const len = dataUrl.length;
  const step = Math.max(1, Math.floor(len / 96));
  for (let i = 0; i < len; i += step) {
    h ^= dataUrl.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${len.toString(36)}:${(h >>> 0).toString(36)}`;
}

export function resolveOcrLanguagesForTesseract(
  ocrLang: string,
  sourceLang: string
): string[] {
  const detectedMetaOcr =
    sourceLang && sourceLang !== 'auto'
      ? findWorldLanguage(sourceLang)?.ocrLang
      : undefined;
  const isExplicitAuto =
    (!ocrLang || ocrLang === 'auto') && (!sourceLang || sourceLang === 'auto');
  if (isExplicitAuto) {
    return ['eng', 'hin', 'ara'];
  }
  const primary =
    ocrLang && ocrLang !== 'auto' ? ocrLang : detectedMetaOcr || 'eng';

  if (primary === 'san' || sourceLang === 'sa') {
    return ['san+hin+eng', 'san+eng', 'hin+eng', 'san', 'eng'];
  }
  if (primary === 'hin' || primary === 'mar' || primary === 'nep') {
    return [`${primary}+san+eng`, `${primary}+eng`, primary, 'eng'];
  }
  if (['urd', 'ara', 'fas', 'pus', 'snd', 'uig', 'kur'].includes(primary)) {
    return Array.from(
      new Set([
        `${primary}+eng`,
        primary,
        ...(primary !== 'ara' ? ['ara+eng', 'ara'] : []),
        'eng',
      ])
    );
  }
  if (primary.includes('+')) {
    const parts = primary.split('+').filter(Boolean);
    return Array.from(new Set([primary, ...parts, 'eng']));
  }
  if (primary !== 'eng') {
    return Array.from(new Set([`${primary}+eng`, primary, 'eng']));
  }
  return ['eng'];
}

interface TesseractRegion {
  text: string;
  confidence?: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

interface TesseractResult {
  data: {
    confidence?: number;
    paragraphs?: TesseractRegion[];
    lines?: TesseractRegion[];
    text?: string;
  };
}

interface TesseractWorkerLike {
  recognize: (image: HTMLCanvasElement) => Promise<TesseractResult>;
  terminate?: () => Promise<unknown>;
}

interface TesseractModuleLike {
  recognize: (image: HTMLCanvasElement, langs: string) => Promise<TesseractResult>;
  createWorker?: (langs?: string) => Promise<TesseractWorkerLike>;
}

let cachedWorkerLang = '';
let cachedWorkerPromise: Promise<TesseractWorkerLike | null> | null = null;

const TESSERACT_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js',
  'https://unpkg.com/tesseract.js@5/dist/tesseract.esm.min.js',
  'https://esm.sh/tesseract.js@5',
];

async function sleepOcrWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function runWithOcrTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
  timeoutMessage: string
): Promise<T> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error(timeoutMessage))), timeoutMs);
    const onAbort = () => finish(() => reject(new DOMException('Aborted', 'AbortError')));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => finish(() => resolve(val)),
      (err) => finish(() => reject(err))
    );
  });
}

async function loadTesseractWithFallback(signal: AbortSignal): Promise<TesseractModuleLike> {
  let lastErr: unknown = null;
  for (const url of TESSERACT_CDN_URLS) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const mod = await runWithOcrTimeout(
        import(/* @vite-ignore */ url) as Promise<TesseractModuleLike>,
        12_000,
        signal,
        'OCR engine load timed out.'
      );
      if (mod && typeof mod.recognize === 'function') {
        return mod;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Unable to load offline OCR engine.');
}

async function recognizeWithTesseractLang(
  tesseractMod: TesseractModuleLike,
  canvas: HTMLCanvasElement,
  langs: string,
  signal: AbortSignal
): Promise<TesseractResult> {
  if (typeof tesseractMod.createWorker === 'function') {
    if (!cachedWorkerPromise || cachedWorkerLang !== langs) {
      const prevPromise = cachedWorkerPromise;
      if (prevPromise) {
        void prevPromise.then((w) => w?.terminate?.()).catch(() => {});
      }
      cachedWorkerLang = langs;
      cachedWorkerPromise = tesseractMod.createWorker(langs).catch(() => null);
    }
    const worker = await runWithOcrTimeout(
      cachedWorkerPromise,
      16_000,
      signal,
      'Offline OCR language pack timed out.'
    );
    if (worker) {
      try {
        return await runWithOcrTimeout(
          worker.recognize(canvas),
          20_000,
          signal,
          'Offline OCR page recognition timed out.'
        );
      } catch (err) {
        cachedWorkerPromise = null;
        cachedWorkerLang = '';
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
      }
    }
  }
  return runWithOcrTimeout(
    tesseractMod.recognize(canvas, langs),
    22_000,
    signal,
    'Offline OCR page recognition timed out.'
  );
}

export function isValidCachedScannedOcrItems(
  items: ScannedOcrItem[] | null | undefined,
  targetLang: string,
  translationMode: TranslationMode
): items is ScannedOcrItem[] {
  return Boolean(
    items &&
      items.length > 0 &&
      hasReadableOcrParagraphs(items.map((it) => it.text)) &&
      items.every((it) =>
        isCleanTranslatedOutput(
          it.text,
          it.translatedText || it.text,
          targetLang,
          translationMode
        )
      )
  );
}

export interface ScannedOcrOutcome {
  items: ScannedOcrItem[];
  error?: string;
  retryable?: boolean;
}

interface InFlightScannedOcrJob {
  promise: Promise<ScannedOcrOutcome>;
  controller: AbortController;
  activeWaiters: number;
}

const inFlightScannedOcrJobs = new Map<string, InFlightScannedOcrJob>();

export async function recognizeScannedLayoutWithFallback(
  canvas: HTMLCanvasElement,
  sourceLang: string,
  targetLang: string,
  ocrLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  signal: AbortSignal,
  simpleOutput = false,
  options?: { persistentCacheKey?: string; forceRescan?: boolean }
): Promise<ScannedOcrOutcome> {
  if (signal.aborted) return { items: [] };
  const effectiveSourceLang = sourceLang || 'auto';
  const persistentCacheKey = options?.persistentCacheKey?.trim() || '';
  const forceRescan = Boolean(options?.forceRescan);

  // Instant L1 & L2 check keyed by blob fingerprint BEFORE expensive canvas.toDataURL encoding
  if (persistentCacheKey && !forceRescan) {
    const syncHit = getSyncCachedOcrResult<ScannedOcrItem>(persistentCacheKey);
    if (isValidCachedScannedOcrItems(syncHit, targetLang, translationMode)) {
      return { items: syncHit };
    }
    const l2Hit = await getCachedOcrResult<ScannedOcrItem>(persistentCacheKey);
    if (signal.aborted) return { items: [] };
    if (isValidCachedScannedOcrItems(l2Hit, targetLang, translationMode)) {
      return { items: l2Hit };
    }
  }

  // Coalesce concurrent requests for the same persistent key (e.g., active canvas + background prefetcher)
  if (persistentCacheKey && !forceRescan) {
    const shared = inFlightScannedOcrJobs.get(persistentCacheKey);
    if (shared) {
      shared.activeWaiters += 1;
      let callerRemoved = false;
      const onCallerAbort = () => {
        if (callerRemoved) return;
        callerRemoved = true;
        shared.activeWaiters = Math.max(0, shared.activeWaiters - 1);
        if (shared.activeWaiters === 0) {
          shared.controller.abort();
        }
      };
      signal.addEventListener('abort', onCallerAbort, { once: true });
      try {
        const res = await shared.promise;
        return signal.aborted ? { items: [] } : res;
      } finally {
        signal.removeEventListener('abort', onCallerAbort);
        if (!callerRemoved) {
          shared.activeWaiters = Math.max(0, shared.activeWaiters - 1);
        }
      }
    }
  }

  const jobController = new AbortController();
  const jobSignal = persistentCacheKey ? jobController.signal : signal;
  const runJob = async (): Promise<ScannedOcrOutcome> => {
    let visionError: string | undefined;
    let visionRetryable = false;

    await yieldToMainThread({ timeoutMs: 24, signal: jobSignal });
    const imageBase64 = encodeCanvasForOcrUpload(canvas);
    const ocrCacheKey = buildOcrCacheKey(
      computeImageStringHash(imageBase64),
      effectiveSourceLang,
      targetLang,
      translationMode,
      simpleOutput
    );

    if (!forceRescan) {
      const cachedOcr = await getCachedOcrResult<ScannedOcrItem>(ocrCacheKey);
      if (jobSignal.aborted) return { items: [] };
      if (isValidCachedScannedOcrItems(cachedOcr, targetLang, translationMode)) {
        if (persistentCacheKey) {
          void setCachedOcrResult(persistentCacheKey, cachedOcr);
        }
        return { items: cachedOcr };
      }
    }

    const persistValidatedOcr = (validated: ScannedOcrItem[]) => {
      void setCachedOcrResult(ocrCacheKey, validated);
      if (persistentCacheKey) {
        void setCachedOcrResult(persistentCacheKey, validated);
      }
    };

    for (let apiAttempt = 0; apiAttempt < 2; apiAttempt++) {
      if (jobSignal.aborted) return { items: [] };
      if (apiAttempt > 0) {
        await sleepOcrWithAbort(750, jobSignal);
      }
      try {
        const resp = await fetchApiWithFallback('/api/ocr-layout', {
          method: 'POST',
          signal: jobSignal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64,
            mimeType: 'image/jpeg',
            sourceLang: effectiveSourceLang,
            targetLang,
            mode: translationMode,
            simple: simpleOutput,
          }),
        });
        if (resp.ok && !isHtmlFallbackResponse(resp)) {
          const data = (await resp.json()) as { blocks?: ScannedOcrItem[] };
          if (Array.isArray(data.blocks) && data.blocks.length > 0) {
            const sanitizedBlocks: ScannedOcrItem[] = [];
            for (const blk of data.blocks) {
              const cleanSrc = cleanOcrParagraphText(blk.text || '');
              if (!cleanSrc || !isReadableOcrText(cleanSrc)) continue;
              let cleanOut = cleanOcrParagraphText(
                stripBackstageTranslationArtifacts(blk.translatedText || cleanSrc)
              );
              if (!isCleanTranslatedOutput(cleanSrc, cleanOut, targetLang, translationMode)) {
                const repaired = await repairSingleTranslatedBlock(
                  cleanSrc,
                  effectiveSourceLang,
                  targetLang,
                  translationMode,
                  simpleOutput,
                  jobSignal
                );
                if (repaired) {
                  cleanOut = repaired;
                } else {
                  try {
                    const backup = await translateParagraphsAligned(
                      [cleanSrc],
                      effectiveSourceLang,
                      targetLang,
                      () => {},
                      jobSignal,
                      { mode: translationMode, keepTechTerms, simple: simpleOutput }
                    );
                    const backupClean = cleanOcrParagraphText(backup[0] || '');
                    if (backupClean && isReadablePdfText(backupClean)) {
                      cleanOut = backupClean;
                    }
                  } catch (backupErr) {
                    if (backupErr instanceof DOMException && backupErr.name === 'AbortError') throw backupErr;
                  }
                }
              }
              if (!cleanOut || !isReadablePdfText(cleanOut)) {
                cleanOut = cleanSrc;
              }
              sanitizedBlocks.push({
                ...blk,
                text: cleanSrc,
                translatedText: cleanOut,
              });
            }
            if (
              sanitizedBlocks.length > 0 &&
              hasReadableOcrParagraphs(sanitizedBlocks.map((b) => b.text))
            ) {
              persistValidatedOcr(sanitizedBlocks);
              return { items: sanitizedBlocks };
            }
          }
          break;
        } else {
          let rawErr = `OCR service HTTP ${resp.status}`;
          let bodyRetryable = false;
          try {
            const errBody = (await resp.json()) as { error?: string; retryable?: boolean };
            if (errBody?.error) rawErr = errBody.error;
            bodyRetryable = Boolean(errBody?.retryable);
          } catch {
            // ignore JSON parse failure
          }
          const transientStatus = [429, 502, 503, 504].includes(resp.status);
          visionRetryable = transientStatus || bodyRetryable || isTransientAiError(rawErr);
          visionError = formatCleanApiError(rawErr, 'ocr');
          if (visionRetryable && apiAttempt === 0) {
            continue;
          }
          break;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        visionRetryable = isTransientAiError(err);
        visionError = formatCleanApiError(err, 'ocr');
        if (visionRetryable && apiAttempt === 0) {
          continue;
        }
        break;
      }
    }

    // Fallback: offline client-side Tesseract OCR with contrast enhancement, paragraph grouping, & gibberish guard
    let enhancedCanvas: HTMLCanvasElement | null = null;
    try {
      const tesseractMod = await loadTesseractWithFallback(jobSignal);
      const langCandidates = resolveOcrLanguagesForTesseract(ocrLang, effectiveSourceLang);
      enhancedCanvas = createContrastEnhancedOcrCanvas(canvas);
      const ocrInputCanvas = enhancedCanvas;

      let result: TesseractResult | undefined;
      let lastErr: unknown;
      for (const langPack of langCandidates) {
        if (jobSignal.aborted) return { items: [] };
        try {
          const attempt = await recognizeWithTesseractLang(
            tesseractMod,
            ocrInputCanvas,
            langPack,
            jobSignal
          );
          const attemptRegions =
            attempt?.data?.lines && attempt.data.lines.length > 0
              ? attempt.data.lines
              : attempt?.data?.paragraphs || [];
          const candidateTexts =
            attemptRegions.length > 0
              ? attemptRegions.map((r) => cleanOcrParagraphText(r.text || '')).filter(Boolean)
              : (attempt?.data?.text || '')
                  .split(/\n{2,}|\n/)
                  .map((s) => cleanOcrParagraphText(s))
                  .filter(Boolean);
          if (hasReadableOcrParagraphs(candidateTexts, attempt?.data?.confidence)) {
            result = attempt;
            break;
          }
          if (!result) result = attempt;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          lastErr = err;
        }
      }
      if (!result && lastErr) {
        throw lastErr;
      }
      if (jobSignal.aborted || !result) return { items: [] };

      const cw = Math.max(1, ocrInputCanvas.width);
      const ch = Math.max(1, ocrInputCanvas.height);
      const rawRegions =
        result?.data?.lines && result.data.lines.length > 0
          ? result.data.lines
          : result?.data?.paragraphs || [];

      let candidateRegions: TesseractRegion[] = rawRegions.filter(
        (r) => typeof r?.text === 'string' && cleanOcrParagraphText(r.text).length > 0 && r.bbox
      );

      if (candidateRegions.length === 0 && result?.data?.text?.trim()) {
        const rawLines = result.data.text
          .split(/\n{2,}|\n/)
          .map((s) => cleanOcrParagraphText(s))
          .filter(Boolean);
        const count = Math.max(1, rawLines.length);
        candidateRegions = rawLines.map((lineText, idx) => {
          const y0 = Math.round(((idx / count) * 0.84 + 0.06) * ch);
          const y1 = Math.round((((idx + 1) / count) * 0.84 + 0.06) * ch);
          return {
            text: lineText,
            confidence: result?.data?.confidence,
            bbox: { x0: Math.round(cw * 0.06), y0, x1: Math.round(cw * 0.94), y1 },
          };
        });
      }

      const totalRawChars = candidateRegions.reduce(
        (sum, r) => sum + cleanOcrParagraphText(r.text).length,
        0
      );
      const groupedParagraphs = groupOcrRegionsToCleanParagraphs(candidateRegions, cw, ch);
      const survivingChars = groupedParagraphs.reduce((sum, r) => sum + r.text.length, 0);

      if (
        groupedParagraphs.length === 0 ||
        (totalRawChars > 0 && survivingChars / totalRawChars < 0.45) ||
        !hasReadableOcrParagraphs(
          groupedParagraphs.map((c) => c.text),
          result?.data?.confidence
        )
      ) {
        return {
          items: [],
          error:
            visionError ||
            'OCR confidence was too low for this scanned script — showing crisp original scan. Select the book language in Tools, tap Retry OCR, or Edit Text.',
          retryable: visionRetryable,
        };
      }

      let translated: string[] = [];
      try {
        translated = await translateParagraphsAligned(
          groupedParagraphs.map((c) => c.text),
          effectiveSourceLang,
          targetLang,
          () => {},
          jobSignal,
          { mode: translationMode, keepTechTerms, simple: simpleOutput }
        );
      } catch (transErr) {
        if (transErr instanceof DOMException && transErr.name === 'AbortError') throw transErr;
        translated = groupedParagraphs.map((c) => c.text);
      }

      const builtItems: ScannedOcrItem[] = [];
      for (let idx = 0; idx < groupedParagraphs.length; idx++) {
        const c = groupedParagraphs[idx];
        let outText = cleanOcrParagraphText(translated[idx] || '');
        if (!isCleanTranslatedOutput(c.text, outText, targetLang, translationMode)) {
          const repaired = await repairSingleTranslatedBlock(
            c.text,
            effectiveSourceLang,
            targetLang,
            translationMode,
            simpleOutput,
            jobSignal
          );
          if (repaired) {
            outText = repaired;
          }
        }
        if (!outText || !isReadablePdfText(outText)) {
          outText = c.text;
        }
        builtItems.push({
          xmin: Math.max(0, Math.round((c.bbox.x0 / cw) * 1000)),
          ymin: Math.max(0, Math.round((c.bbox.y0 / ch) * 1000)),
          xmax: Math.min(1000, Math.round((c.bbox.x1 / cw) * 1000)),
          ymax: Math.min(1000, Math.round((c.bbox.y1 / ch) * 1000)),
          text: c.text,
          translatedText: outText,
        });
      }

      if (builtItems.length === 0) {
        return {
          items: [],
          error:
            visionError ||
            'OCR could not produce an accurate translation for this scanned page — showing crisp original scan.',
          retryable: visionRetryable,
        };
      }

      persistValidatedOcr(builtItems);
      return { items: builtItems };
    } catch (tessErr) {
      if (tessErr instanceof DOMException && tessErr.name === 'AbortError') throw tessErr;
      return {
        items: [],
        error: formatCleanApiError(visionError || tessErr, 'ocr'),
        retryable: visionRetryable || isTransientAiError(tessErr),
      };
    } finally {
      if (enhancedCanvas && enhancedCanvas !== canvas) {
        enhancedCanvas.width = 0;
        enhancedCanvas.height = 0;
      }
    }
  };

  if (!persistentCacheKey || forceRescan) {
    return runJob();
  }

  const jobEntry: InFlightScannedOcrJob = {
    controller: jobController,
    activeWaiters: 1,
    promise: Promise.resolve({ items: [] }),
  };
  let firstWaiterRemoved = false;
  const onFirstAbort = () => {
    if (firstWaiterRemoved) return;
    firstWaiterRemoved = true;
    jobEntry.activeWaiters = Math.max(0, jobEntry.activeWaiters - 1);
    if (jobEntry.activeWaiters === 0) {
      jobController.abort();
    }
  };
  signal.addEventListener('abort', onFirstAbort, { once: true });

  jobEntry.promise = runJob().finally(() => {
    inFlightScannedOcrJobs.delete(persistentCacheKey);
  });
  inFlightScannedOcrJobs.set(persistentCacheKey, jobEntry);

  try {
    const res = await jobEntry.promise;
    return signal.aborted ? { items: [] } : res;
  } finally {
    signal.removeEventListener('abort', onFirstAbort);
    if (!firstWaiterRemoved) {
      jobEntry.activeWaiters = Math.max(0, jobEntry.activeWaiters - 1);
    }
  }
}
