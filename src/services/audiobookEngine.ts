import { findWorldLanguage } from '../data/languages';
import {
  DEFAULT_VOICE_PERSONAS,
  resolveVoiceProfileBinding,
} from './customizationStore';
import {
  resumeBackgroundKeepAliveIfActive,
  setBackgroundAudioKeepAlive,
} from './mediaSessionManager';
import type {
  NeuralVoiceModel,
  StudioTone,
  StudioVoiceCategory,
  VoiceMode,
  VoicePersona,
} from '../types';

export const VOICE_PERSONAS: VoicePersona[] = DEFAULT_VOICE_PERSONAS;

export const TEACHER_VOICE_STYLE_INSTRUCTION =
  'Speak in a warm, natural, conversational tone, like a patient teacher explaining clearly to a learner—never robotic, rushed, or monotone. Maintain a gentle 0.9x pace with natural pitch modulation, brief breath pauses at commas, reflective beats at colons and semicolons, and a relaxed breath at each period.';

const TEACHER_DEFAULT_PERSONA: VoicePersona =
  DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera') || DEFAULT_VOICE_PERSONAS[0];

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

  const arabicCount = (sample.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
  if (arabicCount >= 2) {
    if (baseHint === 'ur' || baseHint === 'ar' || baseHint === 'fa' || baseHint === 'sd') {
      return baseHint;
    }
    const urduMarkers = (
      sample.match(/[\u0679\u0688\u0691\u06BA\u06C1\u06D2\u06BE\u06AF\u0686\u067E\u0698]/g) || []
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
    .replace(/([।.?!,;:])([^\s"'”’)\]])/g, '$1 $2')
    .replace(/\s*[—–]+\s*/g, '; ')
    .replace(/\(([^)]+)\)/g, '; $1; ')
    .replace(/\.{2,}/g, '; ')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/\s+([,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

export interface BrowserVoiceInfo {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  isNeural: boolean;
  displayLabel: string;
}

export function listBrowserVoices(
  preferredLangCode?: string,
  voiceMode: VoiceMode = 'neural'
): BrowserVoiceInfo[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return [];

  const targetSpeechLang = preferredLangCode ? resolveSpeechLang(preferredLangCode).toLowerCase() : '';
  const targetBase = targetSpeechLang.split('-')[0];

  const seen = new Set<string>();
  const mapped: BrowserVoiceInfo[] = [];

  for (const v of voices) {
    const dedupKey = `${v.voiceURI}::${v.lang.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const isNeural =
      !v.localService || /natural|neural|online|google|wavenet|studio/i.test(v.name);
    const regionTag = v.localService ? 'Local' : 'Neural';
    const cleanLang = v.lang.replace('-', '_');
    const shortName = v.name.replace(/Microsoft |Google |Apple /i, '').split(' - ')[0].trim();
    mapped.push({
      voiceURI: v.voiceURI,
      name: v.name,
      lang: v.lang,
      localService: v.localService,
      isNeural,
      displayLabel: `${shortName} (${cleanLang}) · ${regionTag}`,
    });
  }

  mapped.sort((a, b) => {
    const aExact = targetSpeechLang && a.lang.toLowerCase() === targetSpeechLang ? 1 : 0;
    const bExact = targetSpeechLang && b.lang.toLowerCase() === targetSpeechLang ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;

    const aBase = targetBase && a.lang.toLowerCase().startsWith(targetBase) ? 1 : 0;
    const bBase = targetBase && b.lang.toLowerCase().startsWith(targetBase) ? 1 : 0;
    if (aBase !== bBase) return bBase - aBase;

    const aModeMatch = voiceMode === 'neural' ? (a.isNeural ? 1 : 0) : a.localService ? 1 : 0;
    const bModeMatch = voiceMode === 'neural' ? (b.isNeural ? 1 : 0) : b.localService ? 1 : 0;
    if (aModeMatch !== bModeMatch) return bModeMatch - aModeMatch;

    return a.name.localeCompare(b.name);
  });

  return mapped;
}

function pickBestVoice(
  speechLang: string,
  voiceMode: VoiceMode,
  selectedVoiceURI: string | null,
  persona: VoicePersona
): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const base = speechLang.split('-')[0].toLowerCase();

  if (selectedVoiceURI) {
    const chosen = voices.find((v) => v.voiceURI === selectedVoiceURI);
    if (chosen && chosen.lang.toLowerCase().startsWith(base)) return chosen;
  }

  const langMatches = voices.filter(
    (v) =>
      v.lang.toLowerCase() === speechLang.toLowerCase() ||
      v.lang.toLowerCase().startsWith(`${base}-`) ||
      v.lang.toLowerCase() === base
  );
  // Never force a mismatched language voice (e.g. English voice for Hindi text)
  if (langMatches.length === 0) return null;

  const modeFiltered = langMatches.filter((v) => {
    const neural = !v.localService || /natural|neural|online|google|swara|madhur|lekha/i.test(v.name);
    return voiceMode === 'neural' ? neural : v.localService;
  });
  const candidates = modeFiltered.length > 0 ? modeFiltered : langMatches;

  const genderHint =
    persona.gender === 'female'
      ? /female|woman|zainab|layla|meera|zephyr|kore|aria|kalpana|lekha|heera|swara|jenny|samantha|zira|salma|fatima|google हिन्दी/i
      : /male|man|tariq|umar|aarav|puck|fenrir|charon|kabir|hemant|prabhat|madhur|david|daniel|mark|guy|majed|hamza/i;

  return (
    candidates.find((v) => /natural|neural|google|swara|madhur/i.test(v.name) && genderHint.test(v.name)) ||
    candidates.find((v) => genderHint.test(v.name)) ||
    candidates.find((v) => /natural|neural|google|swara|madhur/i.test(v.name)) ||
    candidates[0] ||
    null
  );
}

export function estimateSentenceSeconds(sentence: string, rate = 1.0): number {
  const chars = Math.max(12, sentence.trim().length);
  return Math.max(1.2, chars / (13.4 * Math.max(0.5, rate)));
}

function isSpeakableChunk(chunk: string): boolean {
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

  // Question: ends with ? or Arabic question mark, or clear interrogative prompt
  if (/[?\u061F]["'”’)\]]*$/.test(t)) {
    return 'question';
  }

  // List item: numbered, lettered, bulleted, or ordinal starter
  if (
    /^(?:[•▪▸‣●\-*]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[ivxlcdm]+[.)]|(?:First|Second|Third|Finally|Lastly|पहला|दूसरा|तीसरा|प्रथम|द्वितीय|اول|دوم|سوم)\s*[:\-–—.,])/i.test(
      t
    )
  ) {
    return 'list';
  }

  // Heading / Title: markdown heading, chapter/section label, or short title-like phrase without period ending
  const strippedHeading = t.replace(/^#{1,6}\s+/, '').trim();
  const isChapterLabel =
    /^(?:chapter|part|section|unit|lesson|prologue|epilogue|preface|introduction|summary|conclusion|appendix|book|volume|अध्याय|पाठ|भाग|खंड|भूमिका|प्रस्तावना|सारांश|باب|فصل|حصہ|تمہید)\b/i.test(
      strippedHeading
    );
  const hasTerminalSentenceStop = /[।॥.?!\u061F]["'”’)\]]*$/.test(strippedHeading);
  if (
    /^#{1,6}\s+/.test(t) ||
    (isChapterLabel && strippedHeading.length <= 95) ||
    (!hasTerminalSentenceStop && strippedHeading.length <= 72 && strippedHeading.split(/\s+/).length <= 10)
  ) {
    return 'heading';
  }

  // Explanation / Definition / Example / Causal clarification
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
  minClauseLen?: number;
}

function classifyClauseProsody(
  rawText: string,
  clauseIdx: number,
  expressive: boolean,
  autoTone = true,
  sentenceCue?: AutoToneCue
): Omit<ProsodySegment, 'text'> {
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

  // 5-step organic conversational rise-and-fall so sequential clauses never sound repetitive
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
    // Poised title / heading announcement with crisp deceleration and longer breath after
    contour = 'heading';
    pauseAfterMs = expressive ? 760 : 520;
    pitchOffsetSemitones = expressive ? 0.36 : 0.2;
    speechPitchDelta = expressive ? 0.046 : 0.025;
    rateFactor = expressive ? 0.93 : 0.97;
  } else if (autoTone && effectiveCue === 'list' && clauseIdx === 0) {
    // Clean rhythmic cadence for enumerated / bulleted list items
    contour = 'list';
    pauseAfterMs = endsPeriod ? (expressive ? 540 : 360) : expressive ? 420 : 280;
    pitchOffsetSemitones = expressive ? 0.28 + waveCycle * 0.4 : 0.14;
    speechPitchDelta = expressive ? 0.038 : 0.018;
    rateFactor = expressive ? 0.97 : 1.0;
  } else if (endsPeriod) {
    // Relaxed human breath at periods with subtle final-clause deceleration
    contour = autoTone && effectiveCue === 'explanation' ? 'explanation' : 'statement';
    pauseAfterMs = expressive ? 620 : 380;
    pitchOffsetSemitones =
      autoTone && effectiveCue === 'explanation'
        ? (expressive ? waveCycle + 0.14 : 0.08)
        : expressive
        ? waveCycle - 0.14
        : 0;
    speechPitchDelta =
      autoTone && effectiveCue === 'explanation'
        ? (expressive ? speechWave + 0.02 : 0.012)
        : expressive
        ? speechWave - 0.018
        : 0;
    rateFactor = autoTone && effectiveCue === 'explanation' ? (expressive ? 0.95 : 0.985) : expressive ? 0.975 : 1.0;
  } else if (endsMajorBreak) {
    // Reflective explanatory beat at colons / semicolons / asides
    contour = autoTone && effectiveCue === 'explanation' ? 'explanation' : 'clause';
    pauseAfterMs = expressive ? 360 : 220;
    pitchOffsetSemitones = expressive ? 0.32 + waveCycle * 0.5 : 0.14;
    speechPitchDelta = expressive ? 0.042 : 0.018;
    rateFactor = expressive ? 0.96 : 0.99;
  } else if (endsComma) {
    // Brief natural breath pause at commas with expectant upward cue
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
          // Split long clause into words if needed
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
    ...classifyClauseProsody(segText, idx, expressive, autoTone, sentenceCue),
  }));
}

export function splitSpeechChunks(text: string, maxLen = 165, ttsLang = 'en'): string[] {
  return splitProsodySegments(text, maxLen, ttsLang, {
    finePunctuation: false,
    expressive: true,
  }).map((s) => s.text);
}

export type TtsAudioEngine = 'gemini' | 'fallback';

interface CachedAudioAsset {
  url: string;
  bytes: ArrayBuffer;
  engine: TtsAudioEngine;
}

export interface NeuralFetchStyleOptions {
  personaId?: string;
  voice?: NeuralVoiceModel;
  gender?: 'female' | 'male';
  category?: StudioVoiceCategory;
  tone?: StudioTone;
  autoTone?: boolean;
  cue?: AutoToneCue;
}

let detectedNeuralEngine: 'unknown' | TtsAudioEngine = 'unknown';

// In-memory LRU audio cache (Blob URL + raw ArrayBuffer) for instant playback + AudioContext fallback
const neuralAudioCache = new Map<string, CachedAudioAsset>();
const MAX_AUDIO_CACHE = 96;

async function fetchNeuralAudioAsset(
  text: string,
  tl: string,
  signal?: AbortSignal,
  styleOpts?: NeuralFetchStyleOptions
): Promise<CachedAudioAsset> {
  const effectiveTl = inferSpeechLangCode(text, tl);
  const personaKey = styleOpts?.personaId || 'meera';
  const catKey = styleOpts?.category || 'teacher';
  const toneKey = styleOpts?.tone || 'teacher';
  const genderKey = styleOpts?.gender || 'female';
  const voiceKey = styleOpts?.voice || 'Kore';
  const autoToneKey = styleOpts?.autoTone === false ? '0' : '1';
  const cueKey = styleOpts?.autoTone === false ? 'statement' : styleOpts?.cue || detectAutoToneCue(text);

  const key = `${effectiveTl}::${personaKey}::${voiceKey}::${catKey}::${toneKey}::${autoToneKey}::${cueKey}::${text}`;
  const cached = neuralAudioCache.get(key);
  if (cached) {
    // Refresh LRU order on hit
    neuralAudioCache.delete(key);
    neuralAudioCache.set(key, cached);
    return cached;
  }

  const params = new URLSearchParams({
    tl: effectiveTl,
    q: text,
    persona: personaKey,
    voice: voiceKey,
    gender: genderKey,
    category: catKey,
    tone: toneKey,
    autoTone: autoToneKey,
    cue: cueKey,
  });

  const res = await fetch(`/api/tts?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Neural TTS HTTP ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength < 64) {
    throw new Error('Empty Neural TTS audio');
  }
  const contentType = (res.headers.get('content-type') || 'audio/mpeg').split(';')[0].trim();
  const engineHeader = (res.headers.get('x-tts-engine') || '').toLowerCase();
  const engine: TtsAudioEngine =
    engineHeader === 'gemini' || contentType.includes('wav') ? 'gemini' : 'fallback';
  detectedNeuralEngine = engine;

  const blob = new Blob([bytes], { type: contentType || 'audio/mpeg' });
  const url = URL.createObjectURL(blob);

  if (neuralAudioCache.size >= MAX_AUDIO_CACHE) {
    const oldestKey = neuralAudioCache.keys().next().value;
    if (oldestKey) {
      const oldAsset = neuralAudioCache.get(oldestKey);
      if (oldAsset) URL.revokeObjectURL(oldAsset.url);
      neuralAudioCache.delete(oldestKey);
    }
  }
  const asset: CachedAudioAsset = { url, bytes, engine };
  neuralAudioCache.set(key, asset);
  return asset;
}

function applyPreservesPitch(audio: HTMLAudioElement): void {
  const el = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  el.preservesPitch = true;
  el.webkitPreservesPitch = true;
  el.mozPreservesPitch = true;
}

let activeSinglePhraseAudio: HTMLAudioElement | null = null;
let activeSinglePhraseSource: AudioBufferSourceNode | null = null;
let sharedAudioContext: AudioContext | null = null;
let unlockPrimerAudio: HTMLAudioElement | null = null;
let sharedUnlockedAudio: HTMLAudioElement | null = null;
let phraseGenerationId = 0;
let sharedAudioUnlocked = false;

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  const ctxState = sharedAudioContext.state as string;
  if (ctxState === 'suspended' || ctxState === 'interrupted') {
    sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

export function unlockAudioPlayback(): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && !sharedAudioUnlocked) {
      sharedAudioUnlocked = true;
      const silentBuf = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = silentBuf;
      source.connect(ctx.destination);
      source.start(0);
    }
  } catch {
    // ignore Web Audio unlock failures
  }
  try {
    // Use a dedicated primer element isolated from active narrator/phrase playback so async unlock never pauses live TTS
    if (!unlockPrimerAudio) {
      unlockPrimerAudio = new Audio(SILENT_WAV_DATA_URI);
      unlockPrimerAudio.muted = true;
      unlockPrimerAudio.setAttribute('playsinline', '');
      unlockPrimerAudio.play().then(() => {
        if (unlockPrimerAudio) {
          unlockPrimerAudio.pause();
          unlockPrimerAudio.muted = false;
        }
      }).catch(() => {
        if (unlockPrimerAudio) unlockPrimerAudio.muted = false;
      });
    } else if (unlockPrimerAudio.paused) {
      unlockPrimerAudio.muted = true;
      unlockPrimerAudio.currentTime = 0;
      unlockPrimerAudio.play().then(() => {
        if (unlockPrimerAudio) {
          unlockPrimerAudio.pause();
          unlockPrimerAudio.muted = false;
        }
      }).catch(() => {
        if (unlockPrimerAudio) unlockPrimerAudio.muted = false;
      });
    }
    if (!sharedUnlockedAudio) {
      sharedUnlockedAudio = new Audio();
      sharedUnlockedAudio.setAttribute('playsinline', '');
      applyPreservesPitch(sharedUnlockedAudio);
    }
  } catch {
    // ignore HTMLAudioElement unlock failure
  }
  try {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }
  } catch {
    // ignore
  }
}

interface WebAudioProsodyOptions {
  pitchCents?: number;
  contour?: ProsodyContour;
  dynamicPitchContour?: boolean;
  clauseIndex?: number;
  onTrackGain?: (gain: GainNode | null) => void;
}

async function playAssetViaWebAudio(
  bytes: ArrayBuffer,
  rate: number,
  volume: number,
  isStillActive: () => boolean,
  onProgressFraction?: (frac: number) => void,
  onTrackSource?: (src: AudioBufferSourceNode | null) => void,
  prosody?: WebAudioProsodyOptions
): Promise<void> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    throw new Error('AudioContext unavailable');
  }
  const ctxState = ctx.state as string;
  if (ctxState === 'suspended' || ctxState === 'interrupted') {
    await ctx.resume();
  }
  const decoded = await ctx.decodeAudioData(bytes.slice(0));
  if (!isStillActive()) return;

  await new Promise<void>((resolve) => {
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = decoded;

    const baseCents = Math.max(-350, Math.min(350, prosody?.pitchCents ?? 0));
    const contour = prosody?.contour || 'statement';
    const useContour = Boolean(prosody?.dynamicPitchContour) && decoded.duration >= 0.35;

    let avgCents = baseCents;
    if (useContour) {
      const t0 = ctx.currentTime;
      const dur = decoded.duration / Math.max(0.5, rate);
      const idxVariant = [0, 14, -10, 8][(prosody?.clauseIndex ?? 0) % 4];
      const onsetOffset =
        contour === 'heading' ? 24 : contour === 'list' ? 20 : 16 + Math.round(idxVariant * 0.5);
      const earlyPeak =
        (contour === 'emphasis'
          ? 68
          : contour === 'heading'
          ? 54
          : contour === 'explanation'
          ? 48
          : contour === 'list'
          ? 40
          : contour === 'question'
          ? 42
          : 44) + idxVariant;
      const midMod =
        contour === 'emphasis'
          ? 38
          : contour === 'question'
          ? 64
          : contour === 'heading'
          ? 30
          : contour === 'explanation'
          ? 26
          : contour === 'list'
          ? 22
          : contour === 'clause'
          ? 24
          : 12;
      const endOffset =
        contour === 'question'
          ? 110
          : contour === 'exclamation'
          ? 68
          : contour === 'heading'
          ? -12
          : contour === 'explanation'
          ? 14
          : contour === 'list'
          ? 22
          : contour === 'clause'
          ? 32
          : contour === 'emphasis'
          ? 28
          : -38;

      source.detune.setValueAtTime(baseCents + onsetOffset, t0);
      source.detune.linearRampToValueAtTime(baseCents + earlyPeak, t0 + dur * 0.28);
      source.detune.linearRampToValueAtTime(baseCents + midMod, t0 + dur * 0.66);
      source.detune.linearRampToValueAtTime(
        baseCents + endOffset,
        t0 + Math.max(0.18, dur * 0.93)
      );
      avgCents = baseCents + (onsetOffset + earlyPeak + midMod + endOffset) / 4;
    } else if (baseCents !== 0) {
      source.detune.setValueAtTime(baseCents, ctx.currentTime);
    }

    // Compensate playbackRate so pitch detune never alters target 0.9x speed
    const detuneRateCompensation = Math.pow(2, avgCents / 1200);
    source.playbackRate.value = Math.max(0.5, Math.min(2.2, rate / detuneRateCompensation));
    gain.gain.value = Math.max(0, Math.min(1, volume));
    source.connect(gain);
    gain.connect(ctx.destination);
    onTrackSource?.(source);
    prosody?.onTrackGain?.(gain);

    const startWall = ctx.currentTime;
    const expectedDur = Math.max(0.1, decoded.duration / source.playbackRate.value);
    const syncTimer = window.setInterval(() => {
      if (!isStillActive()) {
        window.clearInterval(syncTimer);
        try {
          source.stop();
        } catch {
          // ignore
        }
        onTrackSource?.(null);
        prosody?.onTrackGain?.(null);
        resolve();
        return;
      }
      const elapsed = Math.max(0, ctx.currentTime - startWall);
      onProgressFraction?.(Math.min(0.999, elapsed / expectedDur));
    }, 70);

    source.onended = () => {
      window.clearInterval(syncTimer);
      onTrackSource?.(null);
      prosody?.onTrackGain?.(null);
      resolve();
    };
    source.start(0);
  });
}

function getNaturalPauseMs(sentence: string, effectiveRate: number, expressive = true): number {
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

export interface AudiobookCallbacks {
  onSentenceChange: (sentenceIndex: number) => void;
  onWordChange: (wordTokenIndex: number) => void;
  onPlayStateChange: (isPlaying: boolean) => void;
  onChapterComplete: () => void;
}

export class AudiobookEngine {
  private sentences: string[] = [];
  private currentIndex = 0;
  private isPlaying = false;
  private speechLang = 'en-US';
  private rate = 0.9;
  private pitch = 1.0;
  private volume = 1.0;
  private voiceMode: VoiceMode = 'neural';
  private selectedVoiceURI: string | null = null;
  private persona: VoicePersona = TEACHER_DEFAULT_PERSONA;

  private studioCategory: StudioVoiceCategory = 'teacher';
  private studioTone: StudioTone = 'teacher';
  private autoTone = true;

  private callbacks: AudiobookCallbacks;
  private heartbeatTimer: number | null = null;
  private wordFallbackTimer: number | null = null;
  private pauseTimer: number | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeBufferSource: AudioBufferSourceNode | null = null;
  private activeGainNode: GainNode | null = null;
  private activeAssetRateScale = 1.0;
  private reusableAudio: HTMLAudioElement | null = null;
  private neuralAbortController: AbortController | null = null;
  private generationId = 0;
  private consecutiveSystemFailures = 0;
  private visibilityListener: (() => void) | null = null;

  constructor(callbacks: AudiobookCallbacks) {
    this.callbacks = callbacks;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  }

  private ensureBackgroundListeners(): void {
    if (typeof document === 'undefined' || this.visibilityListener) return;
    this.visibilityListener = () => {
      if (!this.isPlaying) return;
      resumeBackgroundKeepAliveIfActive();
      getOrCreateAudioContext();
      if (document.visibilityState === 'visible') {
        this.acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private detachBackgroundListeners(): void {
    if (typeof document !== 'undefined' && this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }

  private isExpressiveTeacher(): boolean {
    return this.studioCategory === 'teacher' || this.studioTone === 'teacher';
  }

  private isExpressiveModulation(): boolean {
    return (
      this.isExpressiveTeacher() ||
      this.studioCategory === 'energetic' ||
      this.studioTone === 'balanced'
    );
  }

  private getResolvedBinding() {
    return resolveVoiceProfileBinding(this.persona, this.studioCategory, this.studioTone);
  }

  private getEffectiveRate(): number {
    const binding = this.getResolvedBinding();
    const catFactor =
      this.studioCategory === 'energetic'
        ? 1.1
        : this.studioCategory === 'narrator'
        ? 1.04
        : 1.0;
    const toneFactor =
      this.studioTone === 'calm' ? 0.96 : this.studioTone === 'balanced' ? 1.04 : 1.0;
    return Math.max(
      0.5,
      Math.min(2.2, this.rate * binding.rateMultiplier * catFactor * toneFactor)
    );
  }

  private getBasePitchRatio(): number {
    const binding = this.getResolvedBinding();
    const defaultPitch = binding.pitch;
    const personaDelta = Math.abs(this.pitch - defaultPitch) < 0.01 ? 0 : this.persona.pitchOffset;
    return Math.max(0.65, Math.min(1.6, this.pitch + personaDelta));
  }

  public setQueue(sentences: string[], speechLang: string, startIndex = 0): void {
    const wasPlaying = this.isPlaying;
    this.stopInternal(false, wasPlaying);
    this.sentences = sentences;
    this.speechLang = speechLang;
    this.currentIndex = Math.max(0, Math.min(startIndex, Math.max(0, sentences.length - 1)));
    this.callbacks.onSentenceChange(this.currentIndex);
    this.callbacks.onWordChange(-1);
    if (wasPlaying && sentences.length > 0) {
      this.play(this.currentIndex);
    }
  }

  public setSettings(opts: {
    rate?: number;
    pitch?: number;
    volume?: number;
    speechLang?: string;
    voiceMode?: VoiceMode;
    voiceURI?: string | null;
    persona?: VoicePersona;
    studioCategory?: StudioVoiceCategory;
    studioTone?: StudioTone;
    autoTone?: boolean;
  }): void {
    const prevRate = this.rate;
    const prevPitch = this.pitch;
    const prevVol = this.volume;
    const prevLang = this.speechLang;
    const prevMode = this.voiceMode;
    const prevUri = this.selectedVoiceURI;
    const prevPersona = this.persona.id;
    const prevCategory = this.studioCategory;
    const prevTone = this.studioTone;
    const prevAutoTone = this.autoTone;

    if (typeof opts.rate === 'number') this.rate = opts.rate;
    if (typeof opts.pitch === 'number') this.pitch = opts.pitch;
    if (typeof opts.volume === 'number') this.volume = opts.volume;
    if (opts.speechLang) this.speechLang = opts.speechLang;
    if (opts.voiceMode) this.voiceMode = opts.voiceMode;
    if (opts.voiceURI !== undefined) this.selectedVoiceURI = opts.voiceURI;
    if (opts.persona) this.persona = opts.persona;
    if (opts.studioCategory) this.studioCategory = opts.studioCategory;
    if (opts.studioTone) this.studioTone = opts.studioTone;
    if (typeof opts.autoTone === 'boolean') this.autoTone = opts.autoTone;

    const liveRate = Math.max(0.5, Math.min(2.2, this.getEffectiveRate() * this.activeAssetRateScale));

    // Live adjust volume & speed on active neural Web Audio or HTMLAudio without skipping words
    if (this.activeBufferSource) {
      try {
        this.activeBufferSource.playbackRate.value = liveRate;
      } catch {
        // ignore
      }
      if (this.activeGainNode) {
        this.activeGainNode.gain.value = Math.max(0, Math.min(1, this.volume));
      }
      if (
        prevLang === this.speechLang &&
        prevMode === this.voiceMode &&
        prevUri === this.selectedVoiceURI &&
        prevPersona === this.persona.id &&
        prevPitch === this.pitch &&
        prevCategory === this.studioCategory &&
        prevTone === this.studioTone &&
        prevAutoTone === this.autoTone
      ) {
        return;
      }
    }

    if (this.activeAudio) {
      this.activeAudio.volume = Math.max(0, Math.min(1, this.volume));
      applyPreservesPitch(this.activeAudio);
      this.activeAudio.playbackRate = liveRate;
      if (
        prevLang === this.speechLang &&
        prevMode === this.voiceMode &&
        prevUri === this.selectedVoiceURI &&
        prevPersona === this.persona.id &&
        prevPitch === this.pitch &&
        prevCategory === this.studioCategory &&
        prevTone === this.studioTone &&
        prevAutoTone === this.autoTone
      ) {
        return;
      }
    }

    const changed =
      prevRate !== this.rate ||
      prevPitch !== this.pitch ||
      prevVol !== this.volume ||
      prevLang !== this.speechLang ||
      prevMode !== this.voiceMode ||
      prevUri !== this.selectedVoiceURI ||
      prevPersona !== this.persona.id ||
      prevCategory !== this.studioCategory ||
      prevTone !== this.studioTone ||
      prevAutoTone !== this.autoTone;

    if (changed && this.isPlaying) {
      this.play(this.currentIndex);
    }
  }

  public play(fromIndex?: number): void {
    if (typeof window === 'undefined') return;
    if (this.sentences.length === 0) return;

    unlockAudioPlayback();
    setBackgroundAudioKeepAlive('narration', true);
    this.ensureBackgroundListeners();
    if (!this.reusableAudio) {
      this.reusableAudio = sharedUnlockedAudio || new Audio();
      applyPreservesPitch(this.reusableAudio);
    }

    if (typeof fromIndex === 'number') {
      this.currentIndex = Math.max(0, Math.min(fromIndex, this.sentences.length - 1));
    }

    this.generationId++;
    this.consecutiveSystemFailures = 0;
    const activeGen = this.generationId;

    this.cleanupActivePlayback();
    this.clearTimers();

    this.isPlaying = true;
    this.callbacks.onPlayStateChange(true);
    this.acquireWakeLock();
    this.startDesktopHeartbeat();
    this.speakCurrentSentence(activeGen);
  }

  public pause(): void {
    this.stopInternal(true);
  }

  public stop(): void {
    this.stopInternal(true);
    this.currentIndex = 0;
    this.callbacks.onSentenceChange(0);
    this.callbacks.onWordChange(-1);
  }

  public togglePlay(): void {
    unlockAudioPlayback();
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play(this.currentIndex);
    }
  }

  public nextSentence(): void {
    if (this.sentences.length === 0) return;
    const next = Math.min(this.sentences.length - 1, this.currentIndex + 1);
    this.currentIndex = next;
    this.callbacks.onSentenceChange(next);
    this.callbacks.onWordChange(-1);
    if (this.isPlaying) {
      this.play(next);
    }
  }

  public prevSentence(): void {
    if (this.sentences.length === 0) return;
    const prev = Math.max(0, this.currentIndex - 1);
    this.currentIndex = prev;
    this.callbacks.onSentenceChange(prev);
    this.callbacks.onWordChange(-1);
    if (this.isPlaying) {
      this.play(prev);
    }
  }

  public seekSentence(index: number): void {
    if (this.sentences.length === 0) return;
    const clamped = Math.max(0, Math.min(index, this.sentences.length - 1));
    this.currentIndex = clamped;
    this.callbacks.onSentenceChange(clamped);
    this.callbacks.onWordChange(-1);
    if (this.isPlaying) {
      this.play(clamped);
    }
  }

  public destroy(): void {
    this.detachBackgroundListeners();
    this.stopInternal(false);
    setBackgroundAudioKeepAlive('narration', false);
  }

  private cleanupActivePlayback(): void {
    this.neuralAbortController?.abort();
    this.neuralAbortController = null;
    if (this.activeAudio) {
      try {
        this.activeAudio.onplay = null;
        this.activeAudio.onended = null;
        this.activeAudio.onerror = null;
        this.activeAudio.pause();
        this.activeAudio.removeAttribute('src');
        this.activeAudio.load();
      } catch {
        // ignore cleanup error
      }
      this.activeAudio = null;
    }
    if (this.activeBufferSource) {
      try {
        this.activeBufferSource.onended = null;
        this.activeBufferSource.stop();
      } catch {
        // ignore
      }
      this.activeBufferSource = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private stopInternal(notifyPlayState: boolean, keepAliveDuringTransition = false): void {
    this.generationId++;
    this.isPlaying = false;
    this.clearTimers();
    this.releaseWakeLock();
    if (!keepAliveDuringTransition) {
      setBackgroundAudioKeepAlive('narration', false);
    }
    this.cleanupActivePlayback();
    this.callbacks.onWordChange(-1);
    if (notifyPlayState) {
      this.callbacks.onPlayStateChange(false);
    }
  }

  private scheduleAdvance(delayMs: number, activeGen: number): void {
    if (!this.isPlaying || activeGen !== this.generationId) return;
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    if (delayMs <= 0) {
      this.currentIndex++;
      this.speakCurrentSentence(activeGen);
      return;
    }
    this.pauseTimer = window.setTimeout(() => {
      this.pauseTimer = null;
      if (!this.isPlaying || activeGen !== this.generationId) return;
      this.currentIndex++;
      this.speakCurrentSentence(activeGen);
    }, delayMs);
  }

  private waitPause(ms: number, activeGen: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0 || !this.isPlaying || activeGen !== this.generationId || signal?.aborted) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const t = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        window.clearTimeout(t);
        resolve();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private speakCurrentSentence(activeGen: number): void {
    if (!this.isPlaying || activeGen !== this.generationId) return;

    while (
      this.currentIndex < this.sentences.length &&
      !isSpeakableChunk(this.sentences[this.currentIndex] || '')
    ) {
      this.currentIndex++;
    }

    if (this.currentIndex >= this.sentences.length) {
      this.isPlaying = false;
      this.clearTimers();
      this.releaseWakeLock();
      this.callbacks.onWordChange(-1);
      this.callbacks.onChapterComplete();
      if (!this.isPlaying) {
        setBackgroundAudioKeepAlive('narration', false);
        this.callbacks.onPlayStateChange(false);
      }
      return;
    }

    const text = this.sentences[this.currentIndex];
    this.callbacks.onSentenceChange(this.currentIndex);

    // Always inspect actual text script so Hindi/Devanagari never gets routed to English TTS
    const inferredLang = inferSpeechLangCode(text, this.speechLang);
    const useNeuralCloud = this.voiceMode === 'neural' && !this.selectedVoiceURI;
    if (useNeuralCloud) {
      this.speakNeuralSentence(text, inferredLang, activeGen).catch(() => {
        if (!this.isPlaying || activeGen !== this.generationId) return;
        this.speakSystemSentence(text, inferredLang, activeGen);
      });
      return;
    }

    this.speakSystemSentence(text, inferredLang, activeGen);
  }

  private async playChunkAsset(
    asset: CachedAudioAsset,
    effectiveRate: number,
    activeGen: number,
    controller: AbortController,
    onWordFrac: (frac: number) => void,
    segmentProsody?: ProsodySegment,
    clauseIndex = 0
  ): Promise<void> {
    if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
      return;
    }

    const expressive = this.isExpressiveModulation();
    // Gemini teacher TTS renders 0.9x naturally in the waveform, so normalize playback around 1.0x at 0.9x slider
    const assetRateScale =
      asset.engine === 'gemini' && this.isExpressiveTeacher() ? 1 / 0.9 : 1.0;
    this.activeAssetRateScale = assetRateScale;
    const playbackRate = Math.max(
      0.5,
      Math.min(2.2, effectiveRate * assetRateScale * (segmentProsody?.rateFactor ?? 1.0))
    );

    const basePitch = this.getBasePitchRatio();
    const userPitchCents = 1200 * Math.log2(Math.max(0.65, Math.min(1.5, basePitch)));
    const segmentCents =
      asset.engine === 'fallback' && expressive
        ? (segmentProsody?.pitchOffsetSemitones ?? 0) * 100
        : 0;
    const pitchCents = userPitchCents + segmentCents;
    const shouldUseWebAudioFirst =
      (asset.engine === 'fallback' && expressive) || Math.abs(pitchCents) >= 18;

    if (shouldUseWebAudioFirst) {
      try {
        await playAssetViaWebAudio(
          asset.bytes,
          playbackRate,
          this.volume,
          () => this.isPlaying && activeGen === this.generationId && !controller.signal.aborted,
          onWordFrac,
          (src) => {
            this.activeBufferSource = src;
          },
          {
            pitchCents,
            contour: segmentProsody?.contour || 'statement',
            dynamicPitchContour: asset.engine === 'fallback' && expressive,
            clauseIndex,
            onTrackGain: (g) => {
              this.activeGainNode = g;
            },
          }
        );
        this.activeAssetRateScale = 1.0;
        return;
      } catch {
        // Fall through cleanly to HTMLAudioElement if Web Audio needs fallback
      }
    }

    try {
      await new Promise<void>((resolve, reject) => {
        const audio = this.reusableAudio || sharedUnlockedAudio || new Audio();
        this.reusableAudio = audio;
        this.activeAudio = audio;
        audio.onplay = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.src = asset.url;
        audio.muted = false;
        audio.volume = Math.max(0, Math.min(1, this.volume));
        applyPreservesPitch(audio);
        audio.playbackRate = playbackRate;

        const clearSyncTimer = () => {
          if (this.wordFallbackTimer !== null) {
            window.clearInterval(this.wordFallbackTimer);
            this.wordFallbackTimer = null;
          }
        };

        let settled = false;
        const safetyTimer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            clearSyncTimer();
            reject(new Error('Audio element start/play timeout'));
          }
        }, 35000);

        audio.onplay = () => {
          clearSyncTimer();
          this.wordFallbackTimer = window.setInterval(() => {
            if (!this.isPlaying || activeGen !== this.generationId) {
              clearSyncTimer();
              return;
            }
            const dur = audio.duration;
            if (dur && Number.isFinite(dur) && dur > 0) {
              onWordFrac(Math.min(0.999, audio.currentTime / dur));
            }
          }, 70);
        };

        audio.onended = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          resolve();
        };

        audio.onerror = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(new Error('Audio element playback failed'));
        };

        audio.play().catch((err) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(err);
        });
      });
      this.activeAssetRateScale = 1.0;
      return;
    } catch {
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        return;
      }
      // Fallback transparently to unlocked Web AudioContext decoding
      await playAssetViaWebAudio(
        asset.bytes,
        playbackRate,
        this.volume,
        () => this.isPlaying && activeGen === this.generationId && !controller.signal.aborted,
        onWordFrac,
        (src) => {
          this.activeBufferSource = src;
        },
        {
          pitchCents,
          contour: segmentProsody?.contour || 'statement',
          dynamicPitchContour: asset.engine === 'fallback' && expressive,
          onTrackGain: (g) => {
            this.activeGainNode = g;
          },
        }
      );
      this.activeAssetRateScale = 1.0;
    }
  }

  private async speakNeuralSentence(
    text: string,
    langCode: string,
    activeGen: number
  ): Promise<void> {
    const controller = new AbortController();
    this.neuralAbortController = controller;
    const tl = inferSpeechLangCode(text, langCode);
    const binding = this.getResolvedBinding();
    const expressive = this.isExpressiveModulation();
    const useFineClauses = detectedNeuralEngine === 'fallback' && expressive;
    const sentenceCue = this.autoTone ? detectAutoToneCue(text) : 'statement';
    const styleOpts: NeuralFetchStyleOptions = {
      personaId: binding.personaId,
      voice: binding.neuralVoiceName,
      gender: this.persona.gender,
      category: binding.category,
      tone: binding.tone,
      autoTone: this.autoTone,
      cue: sentenceCue,
    };

    const segments = splitProsodySegments(text, 165, tl, {
      finePunctuation: useFineClauses,
      expressive,
      autoTone: this.autoTone,
      minClauseLen: 14,
    });
    if (segments.length === 0) {
      this.scheduleAdvance(0, activeGen);
      return;
    }

    // Pre-fetch next sentence silently while current one plays
    let nextSentenceIdx = this.currentIndex + 1;
    while (
      nextSentenceIdx < this.sentences.length &&
      !isSpeakableChunk(this.sentences[nextSentenceIdx] || '')
    ) {
      nextSentenceIdx++;
    }
    const nextSentenceText = this.sentences[nextSentenceIdx];
    if (nextSentenceText) {
      const nextTl = inferSpeechLangCode(nextSentenceText, this.speechLang);
      const nextFirstSeg = splitProsodySegments(nextSentenceText, 165, nextTl, {
        finePunctuation: useFineClauses,
        expressive,
        autoTone: this.autoTone,
        minClauseLen: 14,
      })[0];
      if (nextFirstSeg) {
        const nextStyleOpts: NeuralFetchStyleOptions = {
          ...styleOpts,
          cue: this.autoTone ? detectAutoToneCue(nextSentenceText) : 'statement',
        };
        fetchNeuralAudioAsset(nextFirstSeg.text, nextTl, undefined, nextStyleOpts).catch(() => {});
      }
    }

    const tokens = tokenizeSentenceWords(text);
    const wordTokens = tokens
      .map((t, idx) => ({ ...t, tokenIdx: idx }))
      .filter((t) => t.isWord);

    const effectiveRate = this.getEffectiveRate();
    const totalChunkChars = Math.max(
      1,
      segments.reduce((sum, seg) => sum + seg.text.length, 0)
    );
    let consumedChars = 0;

    for (let cIdx = 0; cIdx < segments.length; cIdx++) {
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        return;
      }

      if (cIdx + 1 < segments.length) {
        fetchNeuralAudioAsset(segments[cIdx + 1].text, tl, controller.signal, styleOpts).catch(
          () => {}
        );
      }
      if (cIdx + 2 < segments.length) {
        fetchNeuralAudioAsset(segments[cIdx + 2].text, tl, controller.signal, styleOpts).catch(
          () => {}
        );
      }

      const segment = segments[cIdx];
      const asset = await fetchNeuralAudioAsset(segment.text, tl, controller.signal, styleOpts);
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        return;
      }

      const startFrac = consumedChars / totalChunkChars;
      consumedChars += segment.text.length;
      const endFrac = consumedChars / totalChunkChars;
      const chunkSliceStart = Math.floor(startFrac * wordTokens.length);
      const chunkSliceEnd = Math.max(
        chunkSliceStart + 1,
        Math.min(wordTokens.length, Math.ceil(endFrac * wordTokens.length))
      );
      const chunkWordCount = Math.max(1, chunkSliceEnd - chunkSliceStart);

      await this.playChunkAsset(
        asset,
        effectiveRate,
        activeGen,
        controller,
        (frac) => {
          if (wordTokens.length === 0) return;
          const wOffset = Math.floor(frac * chunkWordCount);
          const target = wordTokens[Math.min(wordTokens.length - 1, chunkSliceStart + wOffset)];
          if (target) this.callbacks.onWordChange(target.tokenIdx);
        },
        segment,
        cIdx
      );

      // Punctuation pause between clauses within a sentence
      if (cIdx < segments.length - 1 && this.isPlaying && activeGen === this.generationId) {
        const clausePause = Math.round(
          segment.pauseAfterMs / Math.max(0.75, Math.min(1.5, effectiveRate))
        );
        await this.waitPause(clausePause, activeGen, controller.signal);
      }
    }

    if (!this.isPlaying || activeGen !== this.generationId) return;
    this.callbacks.onWordChange(-1);
    this.scheduleAdvance(getNaturalPauseMs(text, effectiveRate, expressive), activeGen);
  }

  private speakSystemSentence(text: string, langCode: string, activeGen: number): void {
    if (!this.isPlaying || activeGen !== this.generationId) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.stopInternal(true);
      return;
    }

    const effectiveLangCode = inferSpeechLangCode(text, langCode);
    const speechLang = resolveSpeechLang(effectiveLangCode);
    const expressive = this.isExpressiveModulation();
    const segments = splitProsodySegments(text, 165, effectiveLangCode, {
      finePunctuation: true,
      expressive,
      autoTone: this.autoTone,
      minClauseLen: 8,
    });
    if (segments.length === 0) {
      this.scheduleAdvance(0, activeGen);
      return;
    }

    const tokens = tokenizeSentenceWords(text);
    const wordTokens = tokens
      .map((t, idx) => ({ ...t, tokenIdx: idx }))
      .filter((t) => t.isWord);

    const effectiveRate = this.getEffectiveRate();
    const basePitch = this.getBasePitchRatio();
    const voice = pickBestVoice(
      speechLang,
      this.voiceMode,
      this.selectedVoiceURI,
      this.persona
    );

    const totalChars = Math.max(
      1,
      segments.reduce((sum, seg) => sum + seg.text.length, 0)
    );
    let consumedChars = 0;

    const speakChunkAt = (chunkIdx: number) => {
      if (!this.isPlaying || activeGen !== this.generationId) return;
      if (chunkIdx >= segments.length) {
        this.callbacks.onWordChange(-1);
        this.scheduleAdvance(getNaturalPauseMs(text, effectiveRate, expressive), activeGen);
        return;
      }

      const segment = segments[chunkIdx];
      const chunkText = segment.text;
      const startFrac = consumedChars / totalChars;
      consumedChars += chunkText.length;
      const endFrac = consumedChars / totalChars;
      const sliceStart = Math.floor(startFrac * wordTokens.length);
      const sliceEnd = Math.max(
        sliceStart + 1,
        Math.min(wordTokens.length, Math.ceil(endFrac * wordTokens.length))
      );
      const sliceTokens = wordTokens.slice(sliceStart, sliceEnd);

      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.lang = speechLang;
      utterance.rate = Math.max(0.5, Math.min(2.0, effectiveRate * segment.rateFactor));
      utterance.pitch = Math.max(0.65, Math.min(1.6, basePitch + segment.speechPitchDelta));
      utterance.volume = Math.max(0, Math.min(1, this.volume));
      if (voice) utterance.voice = voice;

      let boundarySeen = false;
      let fallbackStep = 0;
      const startedAt = Date.now();

      const clearWordFallback = () => {
        if (this.wordFallbackTimer !== null) {
          window.clearInterval(this.wordFallbackTimer);
          this.wordFallbackTimer = null;
        }
      };

      const startWordFallback = () => {
        clearWordFallback();
        if (sliceTokens.length === 0) return;
        const estimatedTotalMs = Math.max(
          400,
          (chunkText.length / (13.0 * utterance.rate)) * 1000
        );
        const stepMs = Math.max(70, estimatedTotalMs / sliceTokens.length);
        this.callbacks.onWordChange(sliceTokens[0].tokenIdx);

        this.wordFallbackTimer = window.setInterval(() => {
          if (boundarySeen || !this.isPlaying || activeGen !== this.generationId) {
            clearWordFallback();
            return;
          }
          fallbackStep++;
          if (fallbackStep < sliceTokens.length) {
            this.callbacks.onWordChange(sliceTokens[fallbackStep].tokenIdx);
          } else {
            clearWordFallback();
          }
        }, stepMs);
      };

      utterance.onstart = () => {
        if (activeGen !== this.generationId) return;
        this.consecutiveSystemFailures = 0;
        if (sliceTokens.length > 0) {
          window.setTimeout(() => {
            if (!boundarySeen && this.isPlaying && activeGen === this.generationId) {
              startWordFallback();
            }
          }, 220);
        }
      };

      utterance.onboundary = (event) => {
        if (activeGen !== this.generationId || !this.isPlaying) return;
        if (typeof event.charIndex !== 'number') return;
        boundarySeen = true;
        clearWordFallback();

        const ratio = Math.min(0.999, Math.max(0, event.charIndex / Math.max(1, chunkText.length)));
        const target = sliceTokens[Math.floor(ratio * sliceTokens.length)];
        if (target) {
          this.callbacks.onWordChange(target.tokenIdx);
        }
      };

      utterance.onend = () => {
        clearWordFallback();
        if (activeGen !== this.generationId || !this.isPlaying) return;
        this.consecutiveSystemFailures = 0;
        if (chunkIdx < segments.length - 1) {
          const pauseMs = Math.round(
            segment.pauseAfterMs / Math.max(0.75, Math.min(1.5, effectiveRate))
          );
          this.pauseTimer = window.setTimeout(() => {
            this.pauseTimer = null;
            speakChunkAt(chunkIdx + 1);
          }, pauseMs);
        } else {
          speakChunkAt(chunkIdx + 1);
        }
      };

      utterance.onerror = () => {
        clearWordFallback();
        if (activeGen !== this.generationId || !this.isPlaying) return;
        const elapsed = Date.now() - startedAt;
        if (elapsed < 120) {
          this.consecutiveSystemFailures++;
          if (this.consecutiveSystemFailures >= 3) {
            // Stop cleanly instead of silently burning through an entire chapter when OS has no speech voice
            this.stopInternal(true);
            return;
          }
        }
        this.scheduleAdvance(100, activeGen);
      };

      window.speechSynthesis.speak(utterance);
    };

    speakChunkAt(0);
  }

  private startDesktopHeartbeat(): void {
    const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
    if (isAndroid) return;

    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      if (!this.isPlaying || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
        window.speechSynthesis.resume();
      }
    }, 10000);
  }

  private clearTimers(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wordFallbackTimer !== null) {
      window.clearInterval(this.wordFallbackTimer);
      this.wordFallbackTimer = null;
    }
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  private async acquireWakeLock(): Promise<void> {
    try {
      if ('wakeLock' in navigator && !this.wakeLockSentinel) {
        this.wakeLockSentinel = await navigator.wakeLock.request('screen');
        this.wakeLockSentinel.addEventListener('release', () => {
          this.wakeLockSentinel = null;
        });
      }
    } catch {
      // WakeLock unsupported or denied
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLockSentinel) {
      this.wakeLockSentinel.release().catch(() => {});
      this.wakeLockSentinel = null;
    }
  }
}

export function stopPhraseAudio(): void {
  phraseGenerationId++;
  if (activeSinglePhraseAudio) {
    try {
      activeSinglePhraseAudio.onended = null;
      activeSinglePhraseAudio.onerror = null;
      activeSinglePhraseAudio.pause();
      activeSinglePhraseAudio.removeAttribute('src');
      activeSinglePhraseAudio.load();
    } catch {
      // ignore
    }
    activeSinglePhraseAudio = null;
  }
  if (activeSinglePhraseSource) {
    try {
      activeSinglePhraseSource.onended = null;
      activeSinglePhraseSource.stop();
    } catch {
      // ignore
    }
    activeSinglePhraseSource = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakPhraseOnce(
  text: string,
  langCode: string,
  rate = 0.9,
  voiceMode: VoiceMode = 'neural',
  options?: {
    pitch?: number;
    volume?: number;
    persona?: VoicePersona;
    studioCategory?: StudioVoiceCategory;
    studioTone?: StudioTone;
    autoTone?: boolean;
    onEnd?: () => void;
  }
): Promise<void> {
  if (typeof window === 'undefined') return;
  const trimmed = text.trim();
  if (!trimmed) {
    options?.onEnd?.();
    return;
  }

  unlockAudioPlayback();
  stopPhraseAudio();
  const activePhraseGen = phraseGenerationId;
  const persona = options?.persona || TEACHER_DEFAULT_PERSONA;
  const binding = resolveVoiceProfileBinding(
    persona,
    options?.studioCategory,
    options?.studioTone
  );
  const targetVol = Math.max(0, Math.min(1, options?.volume ?? binding.volume));
  const targetPitch = Math.max(0.65, Math.min(1.6, options?.pitch ?? binding.pitch));
  const studioCategory: StudioVoiceCategory = binding.category;
  const studioTone: StudioTone = binding.tone;
  const autoTone = options?.autoTone ?? true;
  const expressive = binding.expressive;

  const catFactor =
    studioCategory === 'energetic' ? 1.1 : studioCategory === 'narrator' ? 1.04 : 1.0;
  const toneFactor =
    studioTone === 'calm' ? 0.96 : studioTone === 'balanced' ? 1.04 : 1.0;
  const effectiveRate = Math.max(
    0.5,
    Math.min(2.2, rate * binding.rateMultiplier * catFactor * toneFactor)
  );
  const effectiveLangCode = inferSpeechLangCode(trimmed, langCode);
  const styleOpts: NeuralFetchStyleOptions = {
    personaId: binding.personaId,
    voice: binding.neuralVoiceName,
    gender: persona.gender,
    category: studioCategory,
    tone: studioTone,
    autoTone,
    cue: autoTone ? detectAutoToneCue(trimmed) : 'statement',
  };

  if (voiceMode === 'neural') {
    const tl = effectiveLangCode;
    const useFineClauses = detectedNeuralEngine === 'fallback' && expressive;
    const segments = splitProsodySegments(trimmed, 165, tl, {
      finePunctuation: useFineClauses,
      expressive,
      autoTone,
      minClauseLen: 14,
    });
    if (segments.length === 0) {
      options?.onEnd?.();
      return;
    }
    try {
      for (let i = 0; i < segments.length; i++) {
        if (activePhraseGen !== phraseGenerationId) {
          options?.onEnd?.();
          return;
        }
        if (i + 1 < segments.length) {
          fetchNeuralAudioAsset(segments[i + 1].text, tl, undefined, styleOpts).catch(() => {});
        }
        const segment = segments[i];
        const asset = await fetchNeuralAudioAsset(segment.text, tl, undefined, styleOpts);
        if (activePhraseGen !== phraseGenerationId) {
          options?.onEnd?.();
          return;
        }

        const isTeacherStyle = studioCategory === 'teacher' || studioTone === 'teacher';
        const assetRateScale = asset.engine === 'gemini' && isTeacherStyle ? 1 / 0.9 : 1.0;
        const playbackRate = Math.max(
          0.5,
          Math.min(2.2, effectiveRate * assetRateScale * segment.rateFactor)
        );
        const userPitchCents = 1200 * Math.log2(Math.max(0.65, Math.min(1.5, targetPitch)));
        const pitchCents =
          userPitchCents +
          (asset.engine === 'fallback' && expressive ? segment.pitchOffsetSemitones * 100 : 0);
        const useWebAudioFirst =
          (asset.engine === 'fallback' && expressive) || Math.abs(pitchCents) >= 18;

        let playedViaWebAudio = false;
        if (useWebAudioFirst) {
          try {
            await playAssetViaWebAudio(
              asset.bytes,
              playbackRate,
              targetVol,
              () => activePhraseGen === phraseGenerationId,
              undefined,
              (src) => {
                activeSinglePhraseSource = src;
              },
              {
                pitchCents,
                contour: segment.contour,
                dynamicPitchContour: asset.engine === 'fallback' && expressive,
                clauseIndex: i,
              }
            );
            playedViaWebAudio = true;
          } catch {
            playedViaWebAudio = false;
          }
        }

        if (!playedViaWebAudio) {
          try {
            await new Promise<void>((resolve, reject) => {
              const audio = new Audio();
              audio.setAttribute('playsinline', '');
              activeSinglePhraseAudio = audio;
              audio.onended = null;
              audio.onerror = null;
              audio.pause();
              audio.src = asset.url;
              audio.muted = false;
              audio.volume = targetVol;
              applyPreservesPitch(audio);
              audio.playbackRate = playbackRate;
              audio.onended = () => {
                if (activeSinglePhraseAudio === audio) activeSinglePhraseAudio = null;
                resolve();
              };
              audio.onerror = () => {
                if (activeSinglePhraseAudio === audio) activeSinglePhraseAudio = null;
                reject(new Error('Phrase audio failed'));
              };
              audio.play().catch((err) => {
                if (activeSinglePhraseAudio === audio) activeSinglePhraseAudio = null;
                reject(err);
              });
            });
          } catch {
            if (activePhraseGen !== phraseGenerationId) {
              options?.onEnd?.();
              return;
            }
            await playAssetViaWebAudio(
              asset.bytes,
              playbackRate,
              targetVol,
              () => activePhraseGen === phraseGenerationId,
              undefined,
              (src) => {
                activeSinglePhraseSource = src;
              },
              {
                pitchCents,
                contour: segment.contour,
                dynamicPitchContour: asset.engine === 'fallback' && expressive,
              }
            );
          }
        }

        if (i < segments.length - 1 && activePhraseGen === phraseGenerationId) {
          const pauseMs = Math.round(
            segment.pauseAfterMs / Math.max(0.75, Math.min(1.5, effectiveRate))
          );
          await new Promise((r) => window.setTimeout(r, pauseMs));
        }
      }
      options?.onEnd?.();
      return;
    } catch {
      if (activePhraseGen !== phraseGenerationId) {
        options?.onEnd?.();
        return;
      }
      // Fallback transparently to browser SpeechSynthesis
    }
  }

  if (activePhraseGen !== phraseGenerationId) {
    options?.onEnd?.();
    return;
  }

  if (!('speechSynthesis' in window)) {
    options?.onEnd?.();
    return;
  }
  const speechLang = resolveSpeechLang(effectiveLangCode);
  const sysSegments = splitProsodySegments(trimmed, 165, effectiveLangCode, {
    finePunctuation: true,
    expressive,
    autoTone,
    minClauseLen: 8,
  });
  const voice = pickBestVoice(speechLang, voiceMode, null, persona);

  for (let i = 0; i < sysSegments.length; i++) {
    if (activePhraseGen !== phraseGenerationId) break;
    const segment = sysSegments[i];
    const chunkText = segment.text;
    const utterance = new SpeechSynthesisUtterance(chunkText);
    utterance.lang = speechLang;
    utterance.rate = Math.max(0.5, Math.min(2.0, effectiveRate * segment.rateFactor));
    utterance.pitch = Math.max(0.65, Math.min(1.6, targetPitch + segment.speechPitchDelta));
    utterance.volume = targetVol;
    if (voice) utterance.voice = voice;

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(safetyTimer);
        resolve();
      };
      const safetyTimer = window.setTimeout(finish, Math.max(6000, chunkText.length * 160));
      utterance.onend = finish;
      utterance.onerror = finish;
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        window.speechSynthesis.speak(utterance);
      } catch {
        finish();
      }
    });
    if (i < sysSegments.length - 1 && activePhraseGen === phraseGenerationId) {
      const pauseMs = Math.round(
        segment.pauseAfterMs / Math.max(0.75, Math.min(1.5, effectiveRate))
      );
      await new Promise((r) => window.setTimeout(r, pauseMs));
    }
  }
  options?.onEnd?.();
}
