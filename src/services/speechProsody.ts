import { findWorldLanguage } from '../data/languages.ts';
import type { StudioTone, StudioVoiceCategory } from '../types.ts';

export const MIN_SPEECH_RATE = 0.6;
export const MAX_SPEECH_RATE = 1.8;
export const SPEECH_RATE_STEP = 0.05;
export const MIN_EFFECTIVE_SPEECH_RATE = 0.55;
export const MAX_EFFECTIVE_SPEECH_RATE = 1.85;

export const STRICT_VERBATIM_TTS_RULE =
  'STRICT VERBATIM READING: Read all visible words, numbers, and punctuation marks in the input strictly verbatim from start to finish. Do NOT interpret, summarize, comment on, translate, or omit any text, and prevent any hallucinations or extra invented words.';

export const TEACHER_VOICE_STYLE_INSTRUCTION =
  'Read the book text strictly verbatim (no hallucinations or invented commentary) aloud like a warm, professional, friendly human teacher at a clear, natural conversational 1.0x pace in an explanatory teaching cadence so even beginners can easily follow every idea. Articulate every word, syllable, and spelling cleanly with natural human voice modulation, thoughtful emphasis on key concepts, and unhurried pauses at commas, colons, dashes, and periods—never sound robotic, flat, or rushed.';

export function buildVerbatimTtsStyleInstruction(
  baseDeliveryStyle: string,
  langCode: string,
  customStyle?: string,
  cue: AutoToneCue = 'statement'
): string {
  const langLower = (langCode || 'en').split(/[-_]/)[0].toLowerCase().trim();
  const languageDirective =
    langLower === 'hi' || langLower === 'sa' || langLower === 'mr' || langLower === 'ne'
      ? 'Pronounce every Hindi Devanagari word with authentic native phonetics—respecting short and long matras, anusvara, chandrabindu, halant, and nukta consonants (क़, ख़, ग़, ज़, ड़, ढ़, फ़)—and articulate any embedded English or technical terms smoothly with natural Indian-teacher clarity.'
      : langLower === 'ur'
      ? 'Pronounce every Urdu word with authentic cultured diction, crisp nukta/khushkhat distinctions, and natural izafat cadence without clipping endings.'
      : langLower === 'ar'
      ? 'Pronounce every Arabic word with clear, accurate Fusha phonetics, balanced vowel lengths, and dignified measured pacing.'
      : langLower === 'en'
      ? 'Speak English with crisp, approachable teacher articulation, clear consonant endings, natural stress on key explanatory words, and smooth unhurried pacing for learners.'
      : `Speak in ${langLower} with accurate native pronunciation, clear vowel and consonant articulation, and natural conversational intonation.`;

  const cueDirective =
    cue === 'heading'
      ? 'Deliver this chapter or section heading with a warm, welcoming introductory tone and a calm pause afterwards.'
      : cue === 'question'
      ? 'Deliver this question with natural curious rising intonation so the learner feels invited to think along.'
      : cue === 'list'
      ? 'Articulate this numbered or listed point clearly with a distinct transition pause so each step stands out cleanly.'
      : cue === 'explanation'
      ? 'Deliver this explanation in a patient, reassuring teacher cadence, gently emphasizing clarifying terms and cause-and-effect links so beginners grasp the concept effortlessly.'
      : 'Deliver this sentence in a smooth, engaging, beginner-friendly teaching flow with natural pitch modulation and clear pauses.';

  const delivery = customStyle?.trim()
    ? customStyle.trim().slice(0, 260)
    : (baseDeliveryStyle || '').trim();
  return [delivery, cueDirective, languageDirective, STRICT_VERBATIM_TTS_RULE]
    .filter(Boolean)
    .join(' ');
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

/**
 * Strictly enforce single-voice continuity by disabling dynamic mid-sentence
 * script auto-detection; always delegate directly to the locked speech language.
 */
export function inferSpeechLangCode(_text: string, hintLangCode?: string): string {
  return resolveFixedSpeechLangCode(hintLangCode);
}

/**
 * Clean decorative artifacts, PDF line-wrap hyphens, abbreviations, symbols,
 * and normalize punctuation across Hindi, English, and world scripts so the
 * voice reads clearly and naturally like a patient human teacher.
 */
export function prepareTextForTts(rawText: string, ttsLang: string): string {
  const langBase = (ttsLang || 'en').split(/[-_]/)[0].toLowerCase().trim();
  const isIndicHi =
    langBase === 'hi' || langBase === 'sa' || langBase === 'mr' || langBase === 'ne';

  let out = (rawText || '')
    .normalize('NFC')
    .replace(/\[\[TT\d+\]\]/g, ' ')
    .replace(/§L?§/g, ' ')
    .replace(/[\u00AD\u200B\uFEFF]/g, '')
    .replace(/[\uFE00-\uFE0F]/g, '')
    .replace(/ﬁ/g, 'fi')
    .replace(/ﬂ/g, 'fl')
    .replace(/ﬀ/g, 'ff')
    .replace(/ﬃ/g, 'ffi')
    .replace(/ﬄ/g, 'ffl')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[(?:\d{1,4}|note|ref)\]/gi, '')
    .replace(/[•▪▸‣●◆★☆✓✔✦]+/g, ' ')
    // Heal PDF line-wrap broken Latin words (e.g. "vio- lence" -> "violence")
    .replace(/([A-Za-z]{2,})-\s+([a-z]{2,})/g, '$1$2')
    // Heal broken Devanagari words across wrapped PDF lines (e.g. "अनि-\nवार्य" -> "अनिवार्य")
    .replace(/([\u0900-\u097F]{2,})-\s+([\u0900-\u097F]{2,})/g, '$1$2');

  if (langBase === 'hi' || langBase === 'ur' || langBase === 'sa') {
    out = out
      .replace(/ﷺ/g, ' सल्लल्लाहु अलैहि वसल्लम ')
      .replace(/ﷻ/g, ' जल्ल जलालुहू ');
  } else if (langBase === 'ar') {
    out = out
      .replace(/ﷺ/g, ' صلى الله عليه وسلم ')
      .replace(/ﷻ/g, ' جل جلاله ');
  } else {
    out = out
      .replace(/ﷺ/g, ' Sallallahu Alaihi Wasallam ')
      .replace(/ﷻ/g, ' Jalla Jalaluhu ');
  }

  // Natural pronunciation for common abbreviations & symbols without distorting real prose
  if (isIndicHi) {
    out = out
      .replace(/डॉ\./g, 'डॉक्टर ')
      .replace(/प्रो\./g, 'प्रोफेसर ')
      .replace(/पं\./g, 'पंडित ')
      .replace(/पृ\.\s*(?=\d|[०-९])/g, 'पृष्ठ ')
      .replace(/उदा\./g, 'उदाहरण ')
      .replace(/([\u0900-\u097F]+)॰/g, '$1')
      .replace(/₹\s*(\d[\d,.\u0966-\u096F]*)/g, '$1 रुपये')
      .replace(/(\d[\d.\u0966-\u096F]*)\s*%/g, '$1 प्रतिशत')
      .replace(/(\d[\d.\u0966-\u096F]*)\s*°\s*C\b/gi, '$1 डिग्री सेल्सियस')
      .replace(/(\d[\d.\u0966-\u096F]*)\s*°\s*F\b/gi, '$1 डिग्री फ़ारेनहाइट')
      .replace(/(\d+)\s*[–—]\s*(\d+)/g, '$1 से $2');
  } else {
    out = out
      .replace(/(\d[\d.]*)\s*%/g, '$1 percent')
      .replace(/(\d[\d.]*)\s*°\s*C\b/gi, '$1 degrees Celsius')
      .replace(/(\d[\d.]*)\s*°\s*F\b/gi, '$1 degrees Fahrenheit')
      .replace(/(\d+)\s*[–—]\s*(\d+)/g, '$1 to $2');
  }

  // Universal & English academic / book abbreviations
  out = out
    .replace(/\be\.g\.,?/gi, isIndicHi ? 'उदाहरण के लिए,' : 'for example,')
    .replace(/\bi\.e\.,?/gi, isIndicHi ? 'अर्थात,' : 'that is,')
    .replace(/\betc\.(?=\s*[,;:])/gi, isIndicHi ? 'इत्यादि' : 'and so on')
    .replace(/\betc\.(?!\w)/gi, isIndicHi ? 'इत्यादि।' : 'and so on.')
    .replace(/\bvs\.?(?=\s+[A-Za-z0-9])/gi, isIndicHi ? 'बनाम' : 'versus')
    .replace(/\bDr\.\s+/g, 'Doctor ')
    .replace(/\bMr\.\s+/g, 'Mister ')
    .replace(/\bMrs\.\s+/g, 'Missus ')
    .replace(/\bProf\.\s+/g, 'Professor ')
    .replace(/\bFig\.\s*(\d+)/gi, 'Figure $1')
    .replace(/\bEq\.\s*(\d+)/gi, 'Equation $1')
    .replace(/\bCh(?:ap)?\.\s*(\d+)/gi, 'Chapter $1')
    .replace(/\bVol\.\s*(\d+|[IVXLCDM]+\b)/gi, 'Volume $1')
    .replace(/\bpp\.\s*(\d+)/gi, 'pages $1')
    .replace(/\bp\.\s*(\d+)/gi, 'page $1')
    .replace(/\bNo\.\s*(\d+)/g, 'Number $1')
    .replace(/(\S)\s+&\s+(\S)/g, isIndicHi ? '$1 और $2' : '$1 and $2');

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
    .replace(/\(\s*([^)]+?)\s*\)/g, ', $1, ')
    .replace(/\.{2,}|…/g, '; ')
    .replace(/,\s*([।.?!,;:])/g, '$1')
    .replace(/;\s*([।.?!,;:])/g, '$1')
    .replace(/^[,;\s]+/, '')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/\s+([,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

export function estimateSentenceSeconds(sentence: string, rate = 1.0): number {
  const chars = Math.max(12, sentence.trim().length);
  const clampedRate = Math.max(
    MIN_EFFECTIVE_SPEECH_RATE,
    Math.min(MAX_EFFECTIVE_SPEECH_RATE, Number.isFinite(rate) ? rate : 0.9)
  );
  return Math.max(1.2, chars / (11.8 * clampedRate));
}

export function computeEffectiveSpeechRate(
  baseRate: number,
  rateMultiplier = 1.0,
  _category: StudioVoiceCategory = 'teacher',
  _tone: StudioTone = 'teacher'
): number {
  const safeBase = Math.max(
    MIN_SPEECH_RATE,
    Math.min(MAX_SPEECH_RATE, Number.isFinite(baseRate) ? baseRate : 1.0)
  );
  const safePersonaMult = Math.max(
    0.85,
    Math.min(1.06, Number.isFinite(rateMultiplier) ? rateMultiplier : 1.0)
  );
  const effective = safeBase * safePersonaMult;
  if (Math.abs(effective - 1.0) < 0.005) return 1.0;
  return Math.max(MIN_EFFECTIVE_SPEECH_RATE, Math.min(MAX_EFFECTIVE_SPEECH_RATE, effective));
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

  const clampedSpeechDelta = Math.max(-0.04, Math.min(0.08, Number(speechPitchDelta.toFixed(3))));
  return {
    pauseAfterMs,
    pitchOffsetSemitones: 0,
    speechPitchDelta: clampedSpeechDelta,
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
  return Math.round(
    basePause /
      Math.max(MIN_EFFECTIVE_SPEECH_RATE, Math.min(MAX_EFFECTIVE_SPEECH_RATE, effectiveRate))
  );
}
