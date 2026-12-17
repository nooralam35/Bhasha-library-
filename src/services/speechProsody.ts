import { findWorldLanguage } from '../data/languages.ts';
import type { StudioTone, StudioVoiceCategory } from '../types.ts';

export const STRICT_VERBATIM_TTS_RULE =
  'STRICT VERBATIM READING: Read ONLY the exact input text word-for-word, strictly verbatim. Do NOT interpret, explain, paraphrase, translate, summarize, add commentary or greetings, or introduce hallucinations. Only articulate the visible words and follow the written punctuation marks.';

export const TEACHER_VOICE_STYLE_INSTRUCTION =
  'Read the exact visible text strictly verbatim in a warm, natural, conversational tone at a gentle 0.9x pace—do not introduce interpretations, explanations, or hallucinations. Articulate only the visible words with brief breath pauses at commas, reflective beats at colons and semicolons, and a relaxed breath at each period.';

export function buildVerbatimTtsStyleInstruction(
  baseDeliveryStyle: string,
  langCode: string,
  customStyle?: string
): string {
  const langLower = (langCode || 'en').split(/[-_]/)[0].toLowerCase().trim();
  const hindiDirective =
    langLower === 'hi' || langLower === 'sa' || langLower === 'mr' || langLower === 'ne'
      ? 'Read the exact translated Hindi Devanagari text strictly verbatim—pronounce every visible Devanagari word and punctuation mark accurately without adding, omitting, interpreting, or altering any word.'
      : '';
  const delivery = customStyle?.trim()
    ? customStyle.trim().slice(0, 220)
    : (baseDeliveryStyle || '').trim();
  return [STRICT_VERBATIM_TTS_RULE, delivery, hindiDirective].filter(Boolean).join(' ');
}

export interface WordToken {
  text: string;
  start: number;
  end: number;
  isWord: boolean;
}

export function tokenizeSentenceWords(sentence: string): WordToken[] {
  const tokens: WordToken[] = [];
  const regex = /(\S+|\s+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sentence)) !== null) {
    const text = match[0];
    tokens.push({
      text,
      start: match.index,
      end: match.index + text.length,
      isWord: !/^\s+$/.test(text),
    });
  }
  return tokens;
}

export function resolveSpeechLang(langCode: string): string {
  return findWorldLanguage(langCode).speechLang || 'en-US';
}

export function resolveTtsQueryLang(langCodeOrSpeechLang: string): string {
  const trimmed = (langCodeOrSpeechLang || 'en').trim();
  if (/^zh[-_]/i.test(trimmed)) {
    return trimmed.toLowerCase().includes('tw') || trimmed.toLowerCase().includes('hk')
      ? 'zh-TW'
      : 'zh-CN';
  }
  const matched = findWorldLanguage(trimmed);
  if (matched && /^zh-/i.test(matched.code)) return matched.code;
  const base = (matched?.code || trimmed.split(/[-_]/)[0] || 'en').toLowerCase();
  if (base === 'auto') return 'en';
  if (
    base === 'bho' ||
    base === 'mai' ||
    base === 'doi' ||
    base === 'sa' ||
    base === 'brx' ||
    base === 'sat' ||
    base === 'mag' ||
    base === 'hne'
  ) {
    return 'hi';
  }
  if (base === 'kok') return 'mr';
  if (base === 'mni' || base === 'mni-mtei') return 'bn';
  if (base === 'ks') return 'ur';
  if (base === 'tcy') return 'kn';
  return base;
}

export function resolveFixedSpeechLangCode(hintLangCode?: string): string {
  const rawHint = (hintLangCode || '').trim();
  return resolveTtsQueryLang(rawHint || 'en');
}

const DEVANAGARI_LANGS = new Set([
  'hi',
  'mr',
  'ne',
  'sa',
  'bho',
  'mai',
  'kok',
  'doi',
  'brx',
  'sat',
  'mag',
  'hne',
]);

/**
 * Inspect actual Unicode script in the spoken text so Hindi (Devanagari), Urdu,
 * Arabic, Bengali, Tamil, Odia, etc. never get routed to an incompatible TTS voice
 * (e.g. `tl=en` when metadata says English/Auto).
 */
export function inferSpeechLangCode(text: string, hintLangCode?: string): string {
  const rawHint = (hintLangCode || '').trim();
  const baseHint = resolveTtsQueryLang(rawHint || 'en');
  const sample = (text || '').slice(0, 600);
  if (!sample) return baseHint;

  const devanagariCount = (sample.match(/[\u0900-\u097F]/g) || []).length;
  if (devanagariCount >= 2) {
    if (DEVANAGARI_LANGS.has(baseHint)) {
      return rawHint.toLowerCase().startsWith('mr') || rawHint.toLowerCase().startsWith('ne')
        ? baseHint
        : 'hi';
    }
    return 'hi';
  }

  const arabicCount = (
    sample.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []
  ).length;
  if (arabicCount >= 2) {
    if (baseHint === 'ur' || baseHint === 'ar' || baseHint === 'fa' || baseHint === 'sd') {
      return baseHint;
    }
    const urduMarkers = (
      sample.match(/[\u0679\u0688\u0691\u06BA\u06C1\u06D2\u06BE\u06AF\u0686\u067E\u0698]/g) ||
      []
    ).length;
    return urduMarkers >= 1 ? 'ur' : 'ar';
  }

  const bengaliCount = (sample.match(/[\u0980-\u09FF\uABC0-\uABFF]/g) || []).length;
  if (bengaliCount >= 2) return baseHint === 'as' ? 'as' : 'bn';

  const odiaCount = (sample.match(/[\u0B00-\u0B7F]/g) || []).length;
  if (odiaCount >= 2) return 'or';

  const tamilCount = (sample.match(/[\u0B80-\u0BFF]/g) || []).length;
  if (tamilCount >= 2) return 'ta';

  const teluguCount = (sample.match(/[\u0C00-\u0C7F]/g) || []).length;
  if (teluguCount >= 2) return 'te';

  const gujaratiCount = (sample.match(/[\u0A80-\u0AFF]/g) || []).length;
  if (gujaratiCount >= 2) return 'gu';

  const gurmukhiCount = (sample.match(/[\u0A00-\u0A7F]/g) || []).length;
  if (gurmukhiCount >= 2) return 'pa';

  const kannadaCount = (sample.match(/[\u0C80-\u0CFF]/g) || []).length;
  if (kannadaCount >= 2) return 'kn';

  const malayalamCount = (sample.match(/[\u0D00-\u0D7F]/g) || []).length;
  if (malayalamCount >= 2) return 'ml';

  const sinhalaCount = (sample.match(/[\u0D80-\u0DFF]/g) || []).length;
  if (sinhalaCount >= 2) return 'si';

  const cjkCount = (sample.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (cjkCount >= 2) {
    if (baseHint.startsWith('zh') || baseHint === 'ja') return baseHint;
    return /[\u3040-\u30FF]/.test(sample) ? 'ja' : 'zh-CN';
  }

  const koreanCount = (sample.match(/[\uAC00-\uD7AF]/g) || []).length;
  if (koreanCount >= 2) return 'ko';

  const cyrillicCount = (sample.match(/[\u0400-\u04FF]/g) || []).length;
  if (cyrillicCount >= 2) return baseHint === 'uk' ? 'uk' : 'ru';

  return baseHint;
}

/**
 * Clean decorative artifacts, markdown wrappers, footnotes, and normalize
 * Hindi/Arabic punctuation so the voice reads fluidly like a calm teacher.
 */
export function prepareTextForTts(rawText: string, ttsLang: string): string {
  let out = (rawText || '')
    .replace(/\[\[TT\d+\]\]/g, ' ')
    .replace(/§L?§/g, ' ')
    .replace(/[\uFE00-\uFE0F]/g, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[(?:\d{1,4}|note|ref)\]/gi, '')
    .replace(/[•▪▸‣●◆★☆✓✔✦]+/g, ' ');

  if (ttsLang === 'hi' || ttsLang === 'ur' || ttsLang === 'sa') {
    out = out
      .replace(/ﷺ/g, ' सल्लल्लाहु अलैहि वसल्लम ')
      .replace(/ﷻ/g, ' जल्ल जलालुहू ');
  } else if (ttsLang === 'ar') {
    out = out
      .replace(/ﷺ/g, ' صلى الله عليه وسلم ')
      .replace(/ﷻ/g, ' جل جلاله ');
  } else {
    out = out
      .replace(/ﷺ/g, ' Sallallahu Alaihi Wasallam ')
      .replace(/ﷻ/g, ' Jalla Jalaluhu ');
  }

  out = out
    .replace(/॥/g, '।')
    .replace(/([।.?!,;:])([^\s"'”’)\]])/g, (m, punc, next, offset, str) => {
      const prev = offset > 0 ? str[offset - 1] : '';
      if ((punc === '.' || punc === ',' || punc === ':') && /\d/.test(prev) && /\d/.test(next)) {
        return m;
      }
      return `${punc} ${next}`;
    })
    .replace(/\s*[—–]+\s*/g, '; ')
    .replace(/\(([^)]+)\)/g, '; $1; ')
    .replace(/\.{2,}/g, '; ')
    .replace(/;\s*([।.?!,;:])/g, '$1')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/\s+([,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

export function estimateSentenceSeconds(sentence: string, rate = 1.0): number {
  const chars = Math.max(12, sentence.trim().length);
  const clampedRate = Math.max(0.65, Math.min(1.35, Number.isFinite(rate) ? rate : 0.9));
  return Math.max(1.2, chars / (11.8 * clampedRate));
}

export function computeEffectiveSpeechRate(
  baseRate: number,
  rateMultiplier = 1.0,
  category: StudioVoiceCategory = 'teacher',
  tone: StudioTone = 'teacher'
): number {
  const safeBase = Math.max(0.7, Math.min(1.35, Number.isFinite(baseRate) ? baseRate : 0.9));
  const safePersonaMult = Math.max(
    0.85,
    Math.min(1.06, Number.isFinite(rateMultiplier) ? rateMultiplier : 1.0)
  );
  const catFactor =
    category === 'energetic' ? 1.02 : category === 'narrator' ? 1.0 : 0.99;
  const toneFactor =
    tone === 'calm' ? 0.96 : tone === 'balanced' ? 1.0 : 0.98;
  return Math.max(
    0.65,
    Math.min(1.35, safeBase * safePersonaMult * catFactor * toneFactor)
  );
}

export function isSpeakableChunk(chunk: string): boolean {
  return /[\p{L}\p{N}]/u.test(chunk);
}

export type ProsodyContour =
  | 'statement'
  | 'question'
  | 'exclamation'
  | 'clause'
  | 'emphasis'
  | 'heading'
  | 'list'
  | 'explanation';

export type AutoToneCue = 'heading' | 'question' | 'list' | 'explanation' | 'statement';

export function detectAutoToneCue(rawText: string): AutoToneCue {
  const t = (rawText || '').trim();
  if (!t) return 'statement';

  if (/[?\u061F]["'”’)\]]*$/.test(t)) {
    return 'question';
  }

  if (
    /^(?:[•▪▸‣●\-*]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[ivxlcdm]+[.)]|(?:First|Second|Third|Finally|Lastly|पहला|दूसरा|तीसरा|प्रथम|द्वितीय|اول|دوم|سوم)\s*[:\-–—.,])/i.test(
      t
    )
  ) {
    return 'list';
  }

  const strippedHeading = t.replace(/^#{1,6}\s+/, '').trim();
  const isChapterLabel =
    /^(?:chapter|part|section|unit|lesson|prologue|epilogue|preface|introduction|summary|conclusion|appendix|book|volume|अध्याय|पाठ|भाग|खंड|भूमिका|प्रस्तावना|सारांश|باب|فصل|حصہ|تمہید)\b/i.test(
      strippedHeading
    );
  const hasTerminalSentenceStop = /[।॥.?!\u061F]["'”’)\]]*$/.test(strippedHeading);
  if (
    /^#{1,6}\s+/.test(t) ||
    (isChapterLabel && strippedHeading.length <= 95) ||
    (!hasTerminalSentenceStop &&
      strippedHeading.length <= 72 &&
      strippedHeading.split(/\s+/).length <= 10)
  ) {
    return 'heading';
  }

  if (
    /[:;]\s+\S|—|—|"[^"]{3,}"|'[^']{3,}'|\b(?:because|therefore|hence|for example|for instance|that is|which means|in other words|namely|note that|remember)\b|अर्थात|यानी|क्योंकि|जैसे|उदाहरण|इसलिए|मतलब|یعنی|کیونکہ|مثلاً|مطلب/i.test(
      t
    )
  ) {
    return 'explanation';
  }

  return 'statement';
}

export interface ProsodySegment {
  text: string;
  pauseAfterMs: number;
  pitchOffsetSemitones: number;
  speechPitchDelta: number;
  rateFactor: number;
  contour: ProsodyContour;
}

export interface ProsodyOptions {
  finePunctuation?: boolean;
  expressive?: boolean;
  autoTone?: boolean;
  continuous?: boolean;
  minClauseLen?: number;
}

function classifyClauseProsody(
  rawText: string,
  clauseIdx: number,
  expressive: boolean,
  autoTone = true,
  sentenceCue?: AutoToneCue,
  continuous = false
): Omit<ProsodySegment, 'text'> {
  if (continuous) {
    return {
      pauseAfterMs: 0,
      pitchOffsetSemitones: 0,
      speechPitchDelta: 0,
      rateFactor: 1.0,
      contour: 'statement',
    };
  }
  const t = rawText.trim();
  const endsQuestion = /[?\u061F]["'”’)\]]*$/.test(t);
  const endsExclamation = /!["'”’)\]]*$/.test(t);
  const endsPeriod = /[।॥.]["'”’)\]]*$/.test(t);
  const endsMajorBreak = /[;:\u061B]["'”’)\]]*$/.test(t);
  const endsComma = /[,\u060C]["'”’)\]]*$/.test(t);
  const hasEmphasis = /"[^"]+"|'[^']+'/.test(t);
  const localCue = autoTone ? detectAutoToneCue(t) : 'statement';
  const effectiveCue: AutoToneCue =
    autoTone && sentenceCue && sentenceCue !== 'statement'
      ? endsQuestion
        ? 'question'
        : sentenceCue
      : localCue;

  const waveCycle = [0.24, -0.08, 0.36, 0.08, -0.14][clauseIdx % 5];
  const speechWave = [0.032, -0.012, 0.048, 0.012, -0.018][clauseIdx % 5];

  let contour: ProsodyContour = 'statement';
  let pauseAfterMs = expressive ? 600 : 360;
  let pitchOffsetSemitones = expressive ? waveCycle : 0;
  let speechPitchDelta = expressive ? speechWave : 0;
  let rateFactor = 1.0;

  if (endsQuestion || (autoTone && effectiveCue === 'question')) {
    contour = 'question';
    pauseAfterMs = expressive ? 680 : 440;
    pitchOffsetSemitones = expressive ? 0.86 : 0.5;
    speechPitchDelta = expressive ? 0.11 : 0.065;
    rateFactor = expressive ? 0.95 : 0.99;
  } else if (endsExclamation) {
    contour = 'exclamation';
    pauseAfterMs = expressive ? 600 : 400;
    pitchOffsetSemitones = expressive ? 0.64 : 0.38;
    speechPitchDelta = expressive ? 0.082 : 0.052;
    rateFactor = expressive ? 0.97 : 1.0;
  } else if (autoTone && effectiveCue === 'heading' && clauseIdx === 0) {
    contour = 'heading';
    pauseAfterMs = expressive ? 760 : 520;
    pitchOffsetSemitones = expressive ? 0.36 : 0.2;
    speechPitchDelta = expressive ? 0.046 : 0.025;
    rateFactor = expressive ? 0.93 : 0.97;
  } else if (autoTone && effectiveCue === 'list' && clauseIdx === 0) {
    contour = 'list';
    pauseAfterMs = endsPeriod ? (expressive ? 540 : 360) : expressive ? 420 : 280;
    pitchOffsetSemitones = expressive ? 0.28 + waveCycle * 0.4 : 0.14;
    speechPitchDelta = expressive ? 0.038 : 0.018;
    rateFactor = expressive ? 0.97 : 1.0;
  } else if (endsPeriod) {
    contour = autoTone && effectiveCue === 'explanation' ? 'explanation' : 'statement';
    pauseAfterMs = expressive ? 620 : 380;
    pitchOffsetSemitones =
      autoTone && effectiveCue === 'explanation'
        ? expressive
          ? waveCycle + 0.14
          : 0.08
        : expressive
        ? waveCycle - 0.14
        : 0;
    speechPitchDelta =
      autoTone && effectiveCue === 'explanation'
        ? expressive
          ? speechWave + 0.02
          : 0.012
        : expressive
        ? speechWave - 0.018
        : 0;
    rateFactor =
      autoTone && effectiveCue === 'explanation'
        ? expressive
          ? 0.95
          : 0.985
        : expressive
        ? 0.975
        : 1.0;
  } else if (endsMajorBreak) {
    contour = autoTone && effectiveCue === 'explanation' ? 'explanation' : 'clause';
    pauseAfterMs = expressive ? 360 : 220;
    pitchOffsetSemitones = expressive ? 0.32 + waveCycle * 0.5 : 0.14;
    speechPitchDelta = expressive ? 0.042 : 0.018;
    rateFactor = expressive ? 0.96 : 0.99;
  } else if (endsComma) {
    contour = 'clause';
    pauseAfterMs = expressive ? 240 : 150;
    pitchOffsetSemitones = expressive ? 0.24 + waveCycle * 0.5 : 0.1;
    speechPitchDelta = expressive ? 0.034 : 0.014;
    rateFactor = expressive ? 0.99 : 1.0;
  } else if (autoTone && effectiveCue === 'explanation') {
    contour = 'explanation';
    pauseAfterMs = expressive ? 540 : 340;
    pitchOffsetSemitones = expressive ? 0.26 + waveCycle * 0.5 : 0.12;
    speechPitchDelta = expressive ? 0.036 : 0.016;
    rateFactor = expressive ? 0.955 : 0.99;
  }

  if (hasEmphasis) {
    contour = endsQuestion ? 'question' : endsExclamation ? 'exclamation' : 'emphasis';
    pitchOffsetSemitones += expressive ? 0.34 : 0.16;
    speechPitchDelta += expressive ? 0.045 : 0.022;
    rateFactor = Math.min(rateFactor, expressive ? 0.95 : 0.98);
  }

  return {
    pauseAfterMs,
    pitchOffsetSemitones,
    speechPitchDelta,
    rateFactor,
    contour,
  };
}

export function splitProsodySegments(
  text: string,
  maxLen = 165,
  ttsLang = 'en',
  opts: ProsodyOptions = {}
): ProsodySegment[] {
  const sentenceCue = opts.autoTone ?? true ? detectAutoToneCue(text) : 'statement';
  const clean = prepareTextForTts(text, ttsLang);
  if (!clean || !isSpeakableChunk(clean)) return [];

  const finePunctuation = opts.finePunctuation ?? false;
  const expressive = opts.expressive ?? true;
  const autoTone = opts.autoTone ?? true;
  const continuous = opts.continuous ?? false;
  const minClauseLen = opts.minClauseLen ?? 12;

  const isCombiningMark = (ch: string) =>
    /[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u200C\u200D]/.test(ch);

  const rawClauses = clean.split(/(?<=[।॥?!.,;:\u060C\u061B\u061F])\s+|\n+/);
  const rawSegments: string[] = [];

  const pushSlice = (val: string) => {
    const t = val.trim();
    if (!t || !isSpeakableChunk(t)) return;
    if (t.length <= maxLen) {
      rawSegments.push(t);
      return;
    }
    let i = 0;
    while (i < t.length) {
      let end = Math.min(t.length, i + maxLen);
      while (end < t.length && isCombiningMark(t[end])) {
        end++;
      }
      const part = t.slice(i, end).trim();
      if (part && isSpeakableChunk(part)) rawSegments.push(part);
      i = end;
    }
  };

  let buf = '';
  for (const rawClause of rawClauses) {
    const clause = rawClause.trim();
    if (!clause || !isSpeakableChunk(clause)) continue;

    if (finePunctuation) {
      const candidate = buf ? `${buf} ${clause}` : clause;
      const isStrongBreak = /[।॥.?!;:\u061B\u061F]["'”’)\]]*$/.test(clause);
      if (candidate.length > maxLen) {
        if (buf) {
          pushSlice(buf);
          buf = '';
        }
        if (clause.length <= maxLen && !isStrongBreak && clause.length < minClauseLen) {
          buf = clause;
        } else {
          if (clause.length <= maxLen) {
            pushSlice(clause);
          } else {
            const words = clause.split(/\s+/);
            let sub = '';
            for (const w of words) {
              if (!w) continue;
              if (w.length > maxLen) {
                if (sub) {
                  pushSlice(sub);
                  sub = '';
                }
                pushSlice(w);
              } else if (sub && sub.length + 1 + w.length > maxLen) {
                pushSlice(sub);
                sub = w;
              } else {
                sub = sub ? `${sub} ${w}` : w;
              }
            }
            if (sub) pushSlice(sub);
          }
        }
      } else if (isStrongBreak || candidate.length >= minClauseLen) {
        pushSlice(candidate);
        buf = '';
      } else {
        buf = candidate;
      }
    } else {
      if (clause.length <= maxLen) {
        if (buf && buf.length + 1 + clause.length > maxLen) {
          pushSlice(buf);
          buf = clause;
        } else {
          buf = buf ? `${buf} ${clause}` : clause;
        }
      } else {
        if (buf) {
          pushSlice(buf);
          buf = '';
        }
        const words = clause.split(/\s+/);
        let sub = '';
        for (const w of words) {
          if (!w) continue;
          if (w.length > maxLen) {
            if (sub) {
              pushSlice(sub);
              sub = '';
            }
            pushSlice(w);
          } else if (sub && sub.length + 1 + w.length > maxLen) {
            pushSlice(sub);
            sub = w;
          } else {
            sub = sub ? `${sub} ${w}` : w;
          }
        }
        if (sub) pushSlice(sub);
      }
    }
  }
  if (buf) pushSlice(buf);

  return rawSegments.map((segText, idx) => ({
    text: segText,
    ...classifyClauseProsody(segText, idx, expressive, autoTone, sentenceCue, continuous),
  }));
}

export function splitSpeechChunks(text: string, maxLen = 165, ttsLang = 'en'): string[] {
  return splitProsodySegments(text, maxLen, ttsLang, {
    finePunctuation: false,
    expressive: true,
  }).map((s) => s.text);
}

export function getNaturalPauseMs(sentence: string, effectiveRate: number, expressive = true): number {
  const trimmed = sentence.trim();
  const basePause = /[?!\u061F]["'”’)\]]*$/.test(trimmed)
    ? expressive
      ? 680
      : 440
    : /[।॥.]["'”’)\]]*$/.test(trimmed)
    ? expressive
      ? 620
      : 380
    : /[;:\u061B]["'”’)\]]*$/.test(trimmed)
    ? expressive
      ? 360
      : 220
    : expressive
    ? 240
    : 150;
  return Math.round(basePause / Math.max(0.75, Math.min(1.6, effectiveRate)));
}
