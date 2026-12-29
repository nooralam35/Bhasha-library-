import type { LiteraryRewriteResult, LiteraryStyleAnalysis, TranslationMode } from '../types';
import { detectQueryScriptLanguage, normalizeWorldLanguageCode } from '../data/languages';
import { getPersistedTranslationChunk, savePersistedTranslationChunk } from './multiLayerCache';
import { getOptimizationPolicy } from './resourceOptimizer';
import { safeStorage } from './safeStorage';
import {
  hasArabicOrUrduScript,
  hasDevanagariScript,
  transliterateTextLocally,
} from './transliterator';
import { formatCleanApiError } from '../utils/errorFormatter';
import {
  preserveAndRepairDevanagari,
  stripBackstageTranslationArtifacts,
} from '../utils/devanagariIntegrity';
import { fetchApiWithFallback, isHtmlFallbackResponse } from './platformConfig';

export interface TranslationOptions {
  mode?: TranslationMode;
  keepTechTerms?: boolean;
  simple?: boolean;
}

function subdivideLongSentence(sentence: string, maxLen = 145): string[] {
  const s = sentence.trim();
  if (!s) return [];
  if (s.length <= maxLen) return [s];

  // First split at strong clause delimiters (; : — –) when segments remain meaningful
  const clauseParts = s
    .split(/(?<=[;:\u2014\u2013])\s+|\s+(?=[—–]\s)/)
    .map((p) => p.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const part of clauseParts) {
    if (part.length <= maxLen) {
      out.push(part);
      continue;
    }

    // Subdivide long comma-separated clauses into balanced speakable segments
    const commaParts = part
      .split(/(?<=[,\u060C])\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    let buf = '';
    for (const cp of commaParts) {
      if (!buf) {
        buf = cp;
      } else if (buf.length >= 42 && (buf.length + 1 + cp.length > maxLen || cp.length >= 48)) {
        out.push(buf);
        buf = cp;
      } else {
        buf = `${buf} ${cp}`;
      }
    }
    if (buf) out.push(buf);
  }

  return out.length > 0 ? out : [s];
}

/**
 * Splits text into distinct, click-friendly reading segments using Intl.Segmenter
 * with Devanagari (।॥), Arabic (۔؟), CJK (。！？), Latin (.!?), and long-clause subdivision.
 */
export function segmentSentences(text: string, lang = 'en'): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const IntlAny = Intl as unknown as {
    Segmenter?: new (
      locale: string,
      options: { granularity: 'sentence' | 'word' | 'grapheme' }
    ) => { segment: (input: string) => Iterable<{ segment: string }> };
  };

  if (typeof IntlAny.Segmenter === 'function') {
    try {
      const segmenter = new IntlAny.Segmenter(lang || 'en', { granularity: 'sentence' });
      const segments: string[] = [];
      for (const part of segmenter.segment(cleaned)) {
        const s = part.segment.trim();
        if (!s) continue;
        const subParts = s
          .split(/(?<=[।॥۔؟。！？])\s+/)
          .map((x) => x.trim())
          .filter(Boolean);
        for (const sub of subParts) {
          segments.push(...subdivideLongSentence(sub));
        }
      }
      if (segments.length > 0) return segments;
    } catch {
      // Fallback below
    }
  }

  return cleaned
    .split(/(?<=[.!?।॥۔؟。！？]["'”’)]?)\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => subdivideLongSentence(s));
}

export interface SegmentedParagraphItem {
  index: number;
  text: string;
}

export interface SegmentedParagraphLine {
  indent: string;
  items: SegmentedParagraphItem[];
}

export interface SegmentedParagraphBlock {
  paraIndex: number;
  items: SegmentedParagraphItem[];
  lines: SegmentedParagraphLine[];
}

export function buildSegmentedParagraphModel(
  paragraphs: string[],
  lang = 'en'
): {
  flatSentences: string[];
  paragraphSentences: SegmentedParagraphBlock[];
} {
  const flatSentences: string[] = [];
  const paragraphSentences: SegmentedParagraphBlock[] = paragraphs.map((para, paraIndex) => {
    const rawLines = (para || '').split('\n');
    const items: SegmentedParagraphItem[] = [];
    const lines: SegmentedParagraphLine[] = rawLines.map((rawLine) => {
      const indentMatch = rawLine.match(/^(\s+)/);
      const indent = indentMatch ? indentMatch[1] : '';
      const segs = segmentSentences(rawLine, lang);
      const lineItems = segs.map((text) => {
        const index = flatSentences.length;
        flatSentences.push(text);
        const entry = { index, text };
        items.push(entry);
        return entry;
      });
      return { indent, items: lineItems };
    });
    return { paraIndex, items, lines };
  });

  return { flatSentences, paragraphSentences };
}

/**
 * Splits a long text into semantic chunks between 900 and 1,100 characters
 * breaking strictly on paragraph (\n\n) and sentence boundaries.
 */
export function chunkTextSemantically(
  text: string,
  minChars = 900,
  maxChars = 1100,
  lang = 'en'
): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buffer = '';

  const flush = () => {
    if (buffer.trim()) {
      chunks.push(buffer.trim());
      buffer = '';
    }
  };

  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      if (buffer && buffer.length + 2 + para.length > maxChars && buffer.length >= minChars) {
        flush();
      }
      if (buffer && buffer.length + 2 + para.length > maxChars) {
        flush();
      }
      buffer = buffer ? `${buffer}\n\n${para}` : para;
      if (buffer.length >= minChars) {
        flush();
      }
    } else {
      const sentences = segmentSentences(para, lang);
      for (const sent of sentences) {
        if (buffer && buffer.length + 1 + sent.length > maxChars) {
          flush();
        }
        buffer = buffer ? `${buffer} ${sent}` : sent;
        if (buffer.length >= minChars) {
          flush();
        }
      }
      flush();
    }
  }

  flush();
  return chunks;
}

/**
 * Protects acronyms, CamelCase identifiers, technical terms, URLs, and code tokens
 * when "Keep Tech Terms" is enabled.
 */
function protectTechnicalTerms(input: string): { masked: string; tokens: string[] } {
  const tokens: string[] = [];
  const techRegex =
    /(https?:\/\/\S+|`[^`]+`|\b[A-Z]{2,}[0-9]*\b|\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b(?:API|SDK|CPU|GPU|RAM|SQL|HTML|CSS|HTTP|HTTPS|JSON|XML|PDF|EPUB|OCR|TTS|DOM|USB|AI|ML|NLP|UI|UX|DNS|TCP|IP|SSH|UTF-8)\b|\b\d+(?:\.\d+)?(?:ms|kb|mb|gb|tb|px|hz|khz|mhz|ghz|mm|cm|km|kg|mg|%)\b)/g;

  const masked = input.replace(techRegex, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `[[TT${idx}]]`;
  });

  return { masked, tokens };
}

function restoreTechnicalTerms(translated: string, tokens: string[]): string {
  if (tokens.length === 0) return translated;
  return translated.replace(/\[\[\s*TT\s*(\d+)\s*\]\]/gi, (_, idxStr) => {
    const idx = Number(idxStr);
    return tokens[idx] ?? _;
  });
}

interface ChromeTranslatorInstance {
  translate: (text: string) => Promise<string>;
  destroy?: () => void;
}

export function inferSourceLangForText(text: string, sourceLang: string): string {
  const slRaw = (sourceLang || 'auto').trim();
  const slNorm = slRaw ? normalizeWorldLanguageCode(slRaw) : 'auto';
  const slBase = slNorm.split('-')[0].toLowerCase();
  const clean = (text || '').slice(0, 3000);
  const detectedScript = detectQueryScriptLanguage(clean);

  // Override missing or mismatched source metadata whenever text strongly exhibits another script family
  if (detectedScript) {
    const detBase = detectedScript.split('-')[0].toLowerCase();
    const arabicGroup = new Set(['ar', 'ur', 'fa', 'ps', 'sd', 'ks', 'ug', 'ckb']);
    const devanagariGroup = new Set(['hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne', 'brx']);
    const sameScriptFamily =
      slBase === detBase ||
      (arabicGroup.has(slBase) && arabicGroup.has(detBase)) ||
      (devanagariGroup.has(slBase) && devanagariGroup.has(detBase));
    if (slBase === 'auto' || !slRaw || !sameScriptFamily) {
      return detectedScript;
    }
    return slNorm;
  }

  // If metadata says a non-Latin language (e.g. hi/ur/ar/ru/ja/zh) yet extracted text is predominantly Latin, reset to 'auto'
  const latinLetters = (clean.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  const nonWs = Math.max(1, clean.replace(/\s+/g, '').length);
  const nonLatinTagged = new Set([
    'hi', 'ur', 'ar', 'fa', 'bn', 'ta', 'te', 'mr', 'gu', 'pa', 'kn', 'ml', 'or', 'as', 'ne', 'sa',
    'ru', 'uk', 'bg', 'sr', 'mk', 'be', 'el', 'he', 'ja', 'ko', 'zh', 'th', 'ka', 'hy', 'am', 'si', 'km', 'lo', 'my',
  ]);
  if (slBase !== 'auto' && nonLatinTagged.has(slBase) && latinLetters / nonWs > 0.4) {
    return 'auto';
  }

  if (slNorm && slBase !== 'auto') return slNorm;
  return 'auto';
}

function sanitizeDirectTranslation(text: string): string {
  return stripBackstageTranslationArtifacts(text);
}

function enforceIslamicHindiLexicon(
  translated: string,
  sourceLang: string,
  targetLang: string,
  originalText = ''
): string {
  const tlBase = targetLang.split('-')[0].toLowerCase();
  const slBase = sourceLang.split('-')[0].toLowerCase();
  const isArabicSource = slBase === 'ar' || /[\u0600-\u06FF]/.test(originalText);
  if (!isArabicSource || tlBase !== 'hi' || !translated) return translated;

  return translated
    .replace(/ﷺ/g, ' सल्लल्लाहु अलैहि वसल्लम')
    .replace(/हमारे भगवान/g, 'हमारे रब')
    .replace(/हे भगवान|हे ईश्वर|हे प्रभु/g, 'या अल्लाह')
    .replace(
      /दुनिया\s+के\s+(?:अल्लाह|भगवान|ईश्वर|रब|स्वामी)|जगत\s+के\s+(?:स्वामी|ईश्वर|अल्लाह|रब)/g,
      'सारे जहाँ के रब'
    )
    .replace(
      /(?:अल्लाह|ईश्वर|भगवान)\s+(?:की\s+)?शांति\s+(?:और\s+आशीर्वाद\s+)?उन\s+पर\s+हो/g,
      'सल्लल्लाहु अलैहि वसल्लम'
    )
    .replace(/उन\s+पर\s+शांति\s+हो/g, 'अलैहिस्सलाम')
    .replace(/(?:अल्लाह|ईश्वर|भगवान)\s+उनसे\s+प्रसन्न\s+हो/g, 'रज़ियल्लाहु अन्हु')
    .replace(/(?<![\u0900-\u097F])(भगवान|ईश्वर|परमात्मा|परमेश्वर)(?![\u0900-\u097F])/g, 'अल्लाह')
    .replace(/(?<![\u0900-\u097F])प्रभु(?![\u0900-\u097F])/g, 'रब')
    .replace(/अद्यतन\s+शेख/g, 'मुहद्दिस शेख')
    .replace(/प्रार्थनाएँ/g, 'दुआएँ')
    .replace(/प्रार्थनाओं/g, 'दुआओं')
    .replace(/प्रार्थनाओ/g, 'दुआओ')
    .replace(/(?<![\u0900-\u097F])प्रार्थना(?![\u0900-\u097F])/g, 'दुआ')
    .replace(/आशीर्वादों/g, 'बरकतों')
    .replace(/आशीर्वाद\s+और\s+आशीर्वाद/g, 'रहमत और बरकत')
    .replace(/(?<![\u0900-\u097F])आशीर्वाद(?![\u0900-\u097F])/g, 'बरकत')
    .replace(/परिवार\s+और\s+साथियों/g, 'आल और सहाबा')
    .replace(/(मुहम्मद|नबी|रसूल)([^।.\n]{0,45})साथियों/g, '$1$2सहाबा')
    .replace(/शांति\s+प्रदान\s+करें/g, 'सलामती अता फ़रमाएँ')
    .replace(/अल्लाह\s+की\s+स्तुति\s+(?:करो|हो)/g, 'तमाम तारीफ़ें अल्लाह के लिए हैं')
    .replace(/(?<![\u0900-\u097F])स्तुति(?![\u0900-\u097F])/g, 'तारीफ़')
    .replace(/(?<![\u0900-\u097F])(पूजा|अर्चना|आराधना)(?![\u0900-\u097F])/g, 'इबादत')
    .replace(/(?<![\u0900-\u097F])स्वर्ग(?![\u0900-\u097F])/g, 'जन्नत')
    .replace(/(?<![\u0900-\u097F])(नर्क|नरक)(?![\u0900-\u097F])/g, 'जहन्नम')
    .replace(/(?<![\u0900-\u097F])पापों(?![\u0900-\u097F])/g, 'गुनाहों')
    .replace(/(?<![\u0900-\u097F])पाप(?![\u0900-\u097F])/g, 'गुनाह')
    .replace(/देवदूतों|देवताओं/g, 'फ़रिश्तों')
    .replace(/देवदूत/g, 'फ़रिश्ता')
    .replace(/(?<![\u0900-\u097F])(भविष्यवक्ता|ईश्वरदूत)(?![\u0900-\u097F])/g, 'नबी')
    .replace(/(?<![\u0900-\u097F])उपवासों(?![\u0900-\u097F])/g, 'रोज़ों')
    .replace(/(?<![\u0900-\u097F])उपवास(?![\u0900-\u097F])/g, 'रोज़ा')
    .replace(/श्रद्धालुओं|भक्तों/g, 'मोमिनों')
    .replace(/(?<![\u0900-\u097F])(श्रद्धालु|भक्त)(?![\u0900-\u097F])/g, 'मोमिन')
    .replace(/(?<![\u0900-\u097F])प्रलय(?![\u0900-\u097F])/g, 'क़यामत');
}

async function tryChromeBuiltInTranslator(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal
): Promise<string | null> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const resolvedSl = inferSourceLangForText(text, sourceLang);
  if (resolvedSl === 'auto') return null;
  const sl = resolvedSl.split('-')[0];
  const tl = targetLang.split('-')[0];
  if (sl === tl) return text;

  try {
    const globalSelf = self as unknown as {
      Translator?: {
        availability?: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
        create?: (opts: {
          sourceLanguage: string;
          targetLanguage: string;
          signal?: AbortSignal;
        }) => Promise<ChromeTranslatorInstance>;
      };
      ai?: {
        translator?: {
          create?: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<ChromeTranslatorInstance>;
        };
      };
    };

    if (globalSelf.Translator?.create) {
      if (globalSelf.Translator.availability) {
        const status = await globalSelf.Translator.availability({
          sourceLanguage: sl,
          targetLanguage: tl,
        });
        if (status === 'unavailable') return null;
      }
      const instance = await globalSelf.Translator.create({
        sourceLanguage: sl,
        targetLanguage: tl,
        signal,
      });
      const result = await instance.translate(text);
      instance.destroy?.();
      return result;
    }

    if (globalSelf.ai?.translator?.create) {
      const instance = await globalSelf.ai.translator.create({
        sourceLanguage: sl,
        targetLanguage: tl,
      });
      const result = await instance.translate(text);
      instance.destroy?.();
      return result;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }

  return null;
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseGtxResponse(data: unknown): { translated: string; detectedLang?: string } {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Unexpected translation response');
  }
  const translated = (data[0] as Array<[string, ...unknown[]]>)
    .map((segment) => (typeof segment?.[0] === 'string' ? segment[0] : ''))
    .join('');
  const detectedLang = typeof data[2] === 'string' ? data[2] : undefined;
  return { translated, detectedLang };
}

const SERVER_PREFERRED_INDIAN_LANGS = new Set([
  'ks',
  'sat',
  'brx',
  'tcy',
  'mag',
  'hne',
  'lus',
  'bho',
  'mai',
  'doi',
  'kok',
  'mni',
]);

function isTranslatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs = 8500,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Translation request timed out')), timeoutMs);
  const onAbort = () =>
    controller.abort(externalSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    if (url.startsWith('/api/')) {
      return await fetchApiWithFallback(url, { ...init, signal: controller.signal });
    }
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

const NON_LATIN_TRANSLATION_TARGETS = new Set([
  'hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne', 'brx',
  'ur', 'ar', 'fa', 'ps', 'sd', 'ks', 'ug', 'ckb',
  'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'as', 'si',
  'ru', 'uk', 'bg', 'sr', 'el', 'he', 'ja', 'ko', 'zh', 'th', 'km', 'lo', 'my',
]);

export function looksPhoneticOrBrokenTranslation(
  sourceText: string,
  translatedText: string,
  targetLang: string,
  mode: TranslationMode = 'free'
): boolean {
  if (mode === 'transliterate') return false;
  const out = (translatedText || '').trim();
  const src = (sourceText || '').trim();
  if (!out) return true;

  const tlBase = (targetLang || 'hi').split('-')[0].toLowerCase();
  if (NON_LATIN_TRANSLATION_TARGETS.has(tlBase)) {
    const srcLetters = (src.match(/\p{L}/gu) || []).length;
    const outLetters = (out.match(/\p{L}/gu) || []).length;
    const outLatin = (out.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
    if (srcLetters >= 12 && out === src) return true;
    if (outLetters >= 16 && outLatin / outLetters > 0.45) return true;
  }

  if (['hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne'].includes(tlBase)) {
    const devaWords = out.match(/[\u0900-\u097F]+/g) || [];
    if (devaWords.some((w) => w.length >= 20)) return true;
    if (devaWords.length >= 3) {
      const chandraCount = devaWords.filter((w) => /[\u0949\u0945\u090D\u0911]/.test(w)).length;
      if (chandraCount >= 3 && chandraCount / devaWords.length >= 0.42) return true;
    }
  }
  return false;
}

async function fetchGoogleGtxWithRetry(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal,
  mode: TranslationMode = 'free',
  simple = false
): Promise<string> {
  const sl = inferSourceLangForText(text, sourceLang);
  const tl = targetLang;
  if (isTranslatorOffline()) {
    if (mode === 'transliterate') {
      return transliterateTextLocally(text, sl, tl);
    }
    throw new Error('Offline mode: cached translations remain available');
  }

  const maxAttempts = 3;
  const containsArabicScript = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
  const tlBase = tl.split('-')[0].toLowerCase();
  const slBase = sl.split('-')[0].toLowerCase();
  const isHindiTarget = tlBase === 'hi';
  const isServerIndian =
    SERVER_PREFERRED_INDIAN_LANGS.has(tlBase) || SERVER_PREFERRED_INDIAN_LANGS.has(slBase);
  const isLiterary = mode === 'literary';
  const effectiveSimple = isLiterary ? false : simple;
  const isLongHindiProse = isHindiTarget && text.trim().length >= 55;
  const preferServerDirect =
    effectiveSimple ||
    isServerIndian ||
    mode === 'transliterate' ||
    isLiterary ||
    mode === 'literal' ||
    mode === 'tutor' ||
    isLongHindiProse ||
    (isHindiTarget && (slBase === 'ar' || containsArabicScript));

  const policy = getOptimizationPolicy();
  const baseTimeoutMs = policy.isSlowNetwork ? Math.max(12500, policy.searchNetworkTimeoutMs) : 11000;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (isTranslatorOffline()) {
      if (mode === 'transliterate') {
        return transliterateTextLocally(text, sl, tl);
      }
      throw new Error('Offline mode: cached translations remain available');
    }

    try {
      let res: Response;
      if (preferServerDirect) {
        res = await fetchJsonWithTimeout(
          '/api/translate',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sl,
              tl,
              q: text,
              mode,
              simple: effectiveSimple,
              preferGemini: isLongHindiProse,
            }),
          },
          baseTimeoutMs,
          signal
        );
        if (!res.ok || isHtmlFallbackResponse(res)) {
          if (mode === 'transliterate') {
            return transliterateTextLocally(text, sl, tl);
          }
          const mirrorUrls = [
            `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
              sl
            )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`,
            `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=${encodeURIComponent(
              sl
            )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`,
          ];
          let mirrorRes: Response | null = null;
          for (const url of mirrorUrls) {
            try {
              const candidate = await fetchJsonWithTimeout(url, undefined, 8000, signal);
              if (candidate.ok && !isHtmlFallbackResponse(candidate)) {
                mirrorRes = candidate;
                break;
              }
            } catch (mirrorErr) {
              if (signal?.aborted) throw mirrorErr;
            }
          }
          if (!mirrorRes) throw new Error(`Translation service HTTP ${res.status}`);
          res = mirrorRes;
        }
      } else {
        const directUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
          sl
        )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
        try {
          res = await fetchJsonWithTimeout(directUrl, undefined, 8500, signal);
          if (!res.ok || isHtmlFallbackResponse(res)) throw new Error(`HTTP ${res.status}`);
        } catch (err) {
          if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted)) {
            throw err;
          }
          const altMirrorUrl = `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=${encodeURIComponent(
            sl
          )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
          try {
            const altRes = await fetchJsonWithTimeout(altMirrorUrl, undefined, 7000, signal);
            if (altRes.ok && !isHtmlFallbackResponse(altRes)) {
              res = altRes;
            } else {
              throw new Error(`HTTP ${altRes.status}`);
            }
          } catch (altErr) {
            if (signal?.aborted) throw altErr;
            res = await fetchJsonWithTimeout(
              '/api/translate',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sl, tl, q: text, mode, simple: effectiveSimple }),
              },
              10000,
              signal
            );
            if (!res.ok || isHtmlFallbackResponse(res)) {
              let errText = `Translation service HTTP ${res.status}`;
              if (!isHtmlFallbackResponse(res)) {
                try {
                  const errJson = (await res.json()) as { error?: string };
                  if (errJson?.error) errText = errJson.error;
                } catch {
                  // ignore JSON parse errors
                }
              }
              throw new Error(formatCleanApiError(errText, 'translate'));
            }
          }
        }
      }

      const json = await res.json();
      const parsedOut = sanitizeDirectTranslation(parseGtxResponse(json).translated);
      if (
        !preferServerDirect &&
        looksPhoneticOrBrokenTranslation(text, parsedOut, tl, mode)
      ) {
        try {
          const repairRes = await fetchJsonWithTimeout(
            '/api/translate',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sl,
                tl,
                q: text,
                mode,
                simple: effectiveSimple,
                preferGemini: true,
              }),
            },
            12000,
            signal
          );
          if (repairRes.ok && !isHtmlFallbackResponse(repairRes)) {
            const repairJson = await repairRes.json();
            const repaired = sanitizeDirectTranslation(parseGtxResponse(repairJson).translated);
            if (repaired && !looksPhoneticOrBrokenTranslation(text, repaired, tl, mode)) {
              return repaired;
            }
          }
        } catch (repairErr) {
          if (signal?.aborted || (repairErr instanceof DOMException && repairErr.name === 'AbortError' && signal?.aborted)) {
            throw repairErr;
          }
        }
      }
      return parsedOut;
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted)) {
        throw err;
      }
      if (attempt === maxAttempts - 1 || isTranslatorOffline()) {
        if (mode === 'transliterate') {
          return transliterateTextLocally(text, sl, tl);
        }
        throw new Error(formatCleanApiError(err, 'translate'));
      }
      await sleepWithAbort(350 * Math.pow(2, attempt), signal);
    }
  }

  throw new Error(formatCleanApiError('Translation failed after retries', 'translate'));
}

const PERSISTENT_TRANS_CACHE_KEY = 'bhashabook_trans_cache_v2';
const MAX_PERSISTENT_ENTRIES = 180;
const chunkTranslationCache = new Map<string, string>();
const inFlightChunkRequests = new Map<string, Promise<string>>();

let persistentCacheLoaded = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function ensurePersistentCacheLoaded() {
  if (persistentCacheLoaded || typeof window === 'undefined') return;
  persistentCacheLoaded = true;
  try {
    const raw = safeStorage.getItem(PERSISTENT_TRANS_CACHE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw);
    if (Array.isArray(entries)) {
      for (const item of entries) {
        if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string') {
          chunkTranslationCache.set(item[0], item[1]);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

function schedulePersistCacheFlush() {
  if (typeof window === 'undefined') return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const compact: Array<[string, string]> = [];
      let totalChars = 0;
      const all = Array.from(chunkTranslationCache.entries());
      for (let i = Math.max(0, all.length - MAX_PERSISTENT_ENTRIES); i < all.length; i++) {
        const [k, v] = all[i];
        if (k.length + v.length > 3500) continue;
        if (totalChars + k.length + v.length > 260_000) break;
        compact.push([k, v]);
        totalChars += k.length + v.length;
      }
      safeStorage.setItem(PERSISTENT_TRANS_CACHE_KEY, JSON.stringify(compact));
    } catch {
      // ignore storage quota errors
    }
  }, 800);
}

async function translateRawChunk(
  chunk: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal,
  mode: TranslationMode = 'free',
  simple = false
): Promise<string> {
  ensurePersistentCacheLoaded();
  const sl = inferSourceLangForText(chunk, sourceLang);
  const tl = targetLang;
  const cacheKey = `${sl}::${tl}::${mode}::${simple ? '1' : '0'}::v2::${chunk}`;
  const cached = chunkTranslationCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let shared = inFlightChunkRequests.get(cacheKey);
  if (!shared) {
    shared = (async () => {
      try {
        const l2Hit = await getPersistedTranslationChunk(cacheKey);
        if (l2Hit !== null) {
          if (chunkTranslationCache.size >= 1400) {
            const oldestKey = chunkTranslationCache.keys().next().value;
            if (oldestKey) chunkTranslationCache.delete(oldestKey);
          }
          chunkTranslationCache.set(cacheKey, l2Hit);
          return l2Hit;
        }

        const tlBase = tl.split('-')[0].toLowerCase();
        const slBase = sl.split('-')[0].toLowerCase();
        const isHindiTarget = tlBase === 'hi';
        const isServerIndian =
          SERVER_PREFERRED_INDIAN_LANGS.has(tlBase) || SERVER_PREFERRED_INDIAN_LANGS.has(slBase);
        const preferDirectServer =
          simple ||
          isServerIndian ||
          mode === 'transliterate' ||
          mode === 'literary' ||
          mode === 'literal' ||
          mode === 'tutor' ||
          (isHindiTarget && chunk.trim().length >= 55) ||
          (isHindiTarget && (slBase === 'ar' || /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(chunk)));

        const onDevice =
          !preferDirectServer || isTranslatorOffline()
            ? await tryChromeBuiltInTranslator(chunk, sl, targetLang, signal)
            : null;
        const result = sanitizeDirectTranslation(
          onDevice !== null
            ? onDevice
            : await fetchGoogleGtxWithRetry(chunk, sl, targetLang, signal, mode, simple)
        );

        if (chunkTranslationCache.size >= 1400) {
          const oldestKey = chunkTranslationCache.keys().next().value;
          if (oldestKey) chunkTranslationCache.delete(oldestKey);
        }
        chunkTranslationCache.set(cacheKey, result);
        void savePersistedTranslationChunk(cacheKey, result);
        schedulePersistCacheFlush();
        return result;
      } finally {
        inFlightChunkRequests.delete(cacheKey);
      }
    })();
    inFlightChunkRequests.set(cacheKey, shared);
  }

  return shared;
}

/**
 * Enforces direct, literal-fidelity clean output without appending extraneous
 * commentary, bracketed glosses, or summary notes to the translated text.
 */
async function applyModeFormatting(
  originalChunk: string,
  translatedChunk: string,
  sourceLang: string,
  targetLang: string,
  mode: TranslationMode,
  _signal?: AbortSignal
): Promise<string> {
  const cleaned = sanitizeDirectTranslation(translatedChunk);
  if (mode === 'transliterate') {
    const tlBase = targetLang.split('-')[0].toLowerCase();
    if (
      (['hi', 'mr', 'sa', 'ne'].includes(tlBase) && hasArabicOrUrduScript(cleaned)) ||
      (['ur', 'ar', 'fa', 'ks'].includes(tlBase) && hasDevanagariScript(cleaned))
    ) {
      return transliterateTextLocally(cleaned, sourceLang, targetLang);
    }
    return cleaned;
  }
  return enforceIslamicHindiLexicon(cleaned, sourceLang, targetLang, originalChunk);
}

export async function translateTextCascaded(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal,
  options?: TranslationOptions
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const mode = options?.mode || 'free';
  const keepTech = Boolean(options?.keepTechTerms);
  const simple = Boolean(options?.simple);
  const effectiveSource = inferSourceLangForText(trimmed, sourceLang);
  const normSource = effectiveSource === 'auto' ? 'auto' : normalizeWorldLanguageCode(effectiveSource);
  const normTarget = normalizeWorldLanguageCode(targetLang);

  if (
    mode !== 'transliterate' &&
    mode !== 'literary' &&
    !simple &&
    normSource !== 'auto' &&
    normSource.toLowerCase() === normTarget.toLowerCase()
  ) {
    return preserveAndRepairDevanagari(trimmed);
  }

  const chunks = chunkTextSemantically(
    trimmed,
    700,
    850,
    effectiveSource === 'auto' ? 'en' : effectiveSource
  );
  if (chunks.length === 0) return '';

  const out: string[] = new Array(chunks.length);
  const translateSingleChunk = async (chunk: string): Promise<string> => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let inputChunk = chunk;
    let protectedTokens: string[] = [];
    if (keepTech) {
      const res = protectTechnicalTerms(chunk);
      inputChunk = res.masked;
      protectedTokens = res.tokens;
    }

    let translated = await translateRawChunk(
      inputChunk,
      effectiveSource,
      targetLang,
      signal,
      mode,
      simple
    );
    if (keepTech) {
      translated = restoreTechnicalTerms(translated, protectedTokens);
    }

    return applyModeFormatting(chunk, translated, effectiveSource, targetLang, mode, signal);
  };

  if (chunks.length === 1) {
    out[0] = await translateSingleChunk(chunks[0]);
    return out[0];
  }

  let nextIdx = 0;
  const maxConc = Math.max(1, Math.min(3, getOptimizationPolicy().translationConcurrency));
  const concurrency = Math.min(maxConc, chunks.length);
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const i = nextIdx++;
      if (i >= chunks.length) break;
      out[i] = await translateSingleChunk(chunks[i]);
    }
  });
  await Promise.all(workers);

  return out.join('\n\n');
}

const STRUCTURAL_PREFIX_RE =
  /^(\s*(?:[-*•▪▸‣]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+|\s{2,})([\s\S]*)$/;

async function translateSingleStructuredParagraph(
  rawParagraph: string,
  sourceLang: string,
  targetLang: string,
  signal: AbortSignal | undefined,
  options: TranslationOptions
): Promise<string> {
  if (rawParagraph.includes('\n')) {
    const lines = rawParagraph.split('\n');
    const lineBodies: string[] = [];
    const prefixes: string[] = [];

    for (const line of lines) {
      const m = line.match(STRUCTURAL_PREFIX_RE);
      if (m) {
        prefixes.push(m[1]);
        lineBodies.push(m[2].trim());
      } else {
        prefixes.push('');
        lineBodies.push(line.trim());
      }
    }

    const combined = lineBodies.join('\n§L§\n');
    const translatedCombined = await translateTextCascaded(
      combined,
      sourceLang,
      targetLang,
      signal,
      { mode: options.mode, keepTechTerms: options.keepTechTerms, simple: options.simple }
    );
    const splitLines = translatedCombined.split(/\n*\s*§L§\s*\n*/);
    if (splitLines.length === lines.length) {
      return splitLines.map((txt, i) => `${prefixes[i]}${txt.trim()}`).join('\n');
    }
    const perLine = await Promise.all(
      lineBodies.map((b, i) =>
        b
          ? translateTextCascaded(b, sourceLang, targetLang, signal, options).then(
              (res) => `${prefixes[i]}${res.trim()}`
            )
          : Promise.resolve('')
      )
    );
    return perLine.join('\n');
  }

  const m = rawParagraph.match(STRUCTURAL_PREFIX_RE);
  if (m && m[2].trim()) {
    const translatedBody = await translateTextCascaded(
      m[2].trim(),
      sourceLang,
      targetLang,
      signal,
      options
    );
    return `${m[1]}${translatedBody}`;
  }

  return translateTextCascaded(rawParagraph, sourceLang, targetLang, signal, options);
}

/**
 * Translates an array of paragraphs cleanly in semantic batches
 * while preserving exact 1-to-1 paragraph alignment, indentation, lists, and line breaks.
 */
export async function translateParagraphsAligned(
  paragraphs: string[],
  sourceLang: string,
  targetLang: string,
  onBatchComplete: (partial: string[], progressPct: number) => void,
  signal?: AbortSignal,
  options?: TranslationOptions
): Promise<string[]> {
  if (paragraphs.length === 0) return [];
  const sampleText = paragraphs.slice(0, 6).join(' ');
  const inferredSampleSource = inferSourceLangForText(sampleText, sourceLang);
  const normSource =
    inferredSampleSource === 'auto' ? 'auto' : normalizeWorldLanguageCode(inferredSampleSource);
  const normTarget = normalizeWorldLanguageCode(targetLang);
  if (
    options?.mode !== 'transliterate' &&
    options?.mode !== 'literary' &&
    !options?.simple &&
    normSource !== 'auto' &&
    normSource.toLowerCase() === normTarget.toLowerCase()
  ) {
    onBatchComplete([...paragraphs], 100);
    return [...paragraphs];
  }

  const results: string[] = new Array(paragraphs.length).fill('');
  const DELIM = '\n\n§\n\n';
  const mode = options?.mode || 'free';
  const keepTech = Boolean(options?.keepTechTerms);
  const simple = Boolean(options?.simple);

  const batches: Array<{ indices: number[]; text: string }> = [];
  let currentIndices: number[] = [];
  let currentText = '';

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i].trim();
    if (!p) {
      results[i] = '';
      continue;
    }

    if (p.length > 850) {
      if (currentIndices.length > 0) {
        batches.push({ indices: currentIndices, text: currentText });
        currentIndices = [];
        currentText = '';
      }
      batches.push({ indices: [i], text: p });
      continue;
    }

    const candidate = currentText ? `${currentText}${DELIM}${p}` : p;
    if (currentIndices.length > 0 && candidate.length > 850) {
      batches.push({ indices: currentIndices, text: currentText });
      currentIndices = [i];
      currentText = p;
    } else {
      currentIndices.push(i);
      currentText = candidate;
      if (currentText.length >= 700) {
        batches.push({ indices: currentIndices, text: currentText });
        currentIndices = [];
        currentText = '';
      }
    }
  }

  if (currentIndices.length > 0) {
    batches.push({ indices: currentIndices, text: currentText });
  }

  if (batches.length === 0) {
    onBatchComplete(results, 100);
    return results;
  }

  let nextBatchIdx = 0;
  let completedCount = 0;
  const concurrency = Math.min(Math.max(1, getOptimizationPolicy().translationConcurrency), batches.length);

  const worker = async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const b = nextBatchIdx++;
      if (b >= batches.length) break;
      const batch = batches[b];

      if (
        batch.indices.length === 1 ||
        batch.indices.some((idx) => paragraphs[idx].includes('\n') || STRUCTURAL_PREFIX_RE.test(paragraphs[idx]))
      ) {
        if (batch.indices.length === 1) {
          results[batch.indices[0]] = await translateSingleStructuredParagraph(
            paragraphs[batch.indices[0]],
            sourceLang,
            targetLang,
            signal,
            { mode, keepTechTerms: keepTech, simple }
          );
        } else {
          await Promise.all(
            batch.indices.map(async (idx) => {
              results[idx] = await translateSingleStructuredParagraph(
                paragraphs[idx],
                sourceLang,
                targetLang,
                signal,
                { mode, keepTechTerms: keepTech, simple }
              );
            })
          );
        }
      } else {
        const translatedCombined = await translateTextCascaded(
          batch.text,
          sourceLang,
          targetLang,
          signal,
          { mode, keepTechTerms: keepTech, simple }
        );
        const splitParts = translatedCombined.split(/\n*\s*§\s*\n*/);
        if (splitParts.length === batch.indices.length) {
          batch.indices.forEach((idx, pos) => {
            results[idx] = sanitizeDirectTranslation(splitParts[pos]);
          });
        } else {
          await Promise.all(
            batch.indices.map(async (idx) => {
              if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
              results[idx] = await translateSingleStructuredParagraph(
                paragraphs[idx],
                sourceLang,
                targetLang,
                signal,
                { mode, keepTechTerms: keepTech, simple }
              );
            })
          );
        }
      }

      completedCount += 1;
      const pct = Math.round((completedCount / batches.length) * 100);
      onBatchComplete([...results], pct);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

const literaryRewriteClientCache = new Map<string, LiteraryRewriteResult>();

async function requestLiteraryRewriteChunk(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal,
  styleContext?: string
): Promise<LiteraryRewriteResult> {
  const res = await fetchJsonWithTimeout(
    '/api/literary-rewrite',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        sourceLang,
        targetLang,
        styleContext,
      }),
    },
    48000,
    signal
  );

  if (!res.ok || isHtmlFallbackResponse(res)) {
    let errMsg = `HTTP ${res.status}`;
    if (!isHtmlFallbackResponse(res)) {
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) errMsg = errBody.error;
      } catch {
        // keep default HTTP status message
      }
    }
    throw new Error(formatCleanApiError(errMsg, 'literary'));
  }

  const data = (await res.json()) as Partial<LiteraryRewriteResult>;
  const analysis: LiteraryStyleAnalysis = {
    tone: String(data.analysis?.tone || '').trim(),
    sentenceStructure: String(data.analysis?.sentenceStructure || '').trim(),
    emotionalDepth: String(data.analysis?.emotionalDepth || '').trim(),
    authorVoice: String(data.analysis?.authorVoice || '').trim(),
    cadenceNotes: data.analysis?.cadenceNotes ? String(data.analysis.cadenceNotes).trim() : undefined,
  };
  const rewrittenText = sanitizeDirectTranslation(String(data.rewrittenText || '').trim());
  if (!rewrittenText) {
    throw new Error('Literary style service returned empty rewritten prose.');
  }

  return {
    analysis,
    rewrittenText,
    sourceLang: data.sourceLang || sourceLang,
    targetLang: data.targetLang || targetLang,
  };
}

/**
 * Analyzes tone, sentence structure, emotional depth, and author voice of the original text,
 * then rewrites it in the exact same style so it flows like the original book without
 * changing or simplifying the meaning.
 */
export async function analyzeAndRewriteLiteraryStyle(
  text: string,
  sourceLang = 'auto',
  targetLang = 'same',
  signal?: AbortSignal
): Promise<LiteraryRewriteResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Enter or paste text to analyze its style and rewrite.');
  }
  if (isTranslatorOffline()) {
    throw new Error('Offline mode: literary style analysis requires an active connection.');
  }

  const effectiveSource = inferSourceLangForText(trimmed, sourceLang);
  const normalizedTarget =
    !targetLang || targetLang === 'same'
      ? 'same'
      : effectiveSource !== 'auto' && targetLang.toLowerCase() === effectiveSource.toLowerCase()
      ? 'same'
      : targetLang;

  const cacheKey = `${effectiveSource}::${normalizedTarget}::${trimmed}`;
  const cached = literaryRewriteClientCache.get(cacheKey);
  if (cached) return cached;

  let result: LiteraryRewriteResult;
  if (trimmed.length <= 14000) {
    result = await requestLiteraryRewriteChunk(trimmed, effectiveSource, normalizedTarget, signal);
  } else {
    const chunks = chunkTextSemantically(
      trimmed,
      6000,
      11500,
      effectiveSource === 'auto' ? 'en' : effectiveSource
    );
    const first = await requestLiteraryRewriteChunk(
      chunks[0],
      effectiveSource,
      normalizedTarget,
      signal
    );
    const styleAnchor = [
      `Tone: ${first.analysis.tone}`,
      `Sentence Structure: ${first.analysis.sentenceStructure}`,
      `Emotional Depth: ${first.analysis.emotionalDepth}`,
      `Author Voice: ${first.analysis.authorVoice}`,
    ].join(' | ');

    const parts: string[] = [first.rewrittenText];
    for (let i = 1; i < chunks.length; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const next = await requestLiteraryRewriteChunk(
        chunks[i],
        effectiveSource,
        normalizedTarget,
        signal,
        styleAnchor
      );
      parts.push(next.rewrittenText);
    }

    result = {
      analysis: first.analysis,
      rewrittenText: parts.join('\n\n'),
      sourceLang: first.sourceLang,
      targetLang: first.targetLang,
    };
  }

  if (literaryRewriteClientCache.size >= 80) {
    const oldest = literaryRewriteClientCache.keys().next().value;
    if (oldest) literaryRewriteClientCache.delete(oldest);
  }
  literaryRewriteClientCache.set(cacheKey, result);
  return result;
}

