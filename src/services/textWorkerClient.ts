import { yieldToMainThread } from '../utils/asyncYield';
import type { BookChapter } from '../types';

export interface WorkerParsedPlainTextResult {
  chapters: BookChapter[];
  language: string;
}

const WORKER_SCRIPT = `
const STRUCTURAL_LINE_RE = /^\\s*(?:[-*•▪▸‣]|\\(?\\d{1,3}[.)]|\\(?[a-zA-Z][.)])\\s+/;
const HEADING_REGEX = /^(?:CHAPTER|PART|BOOK|SECTION|अध्याय|भाग|खंड)\\s+(?:[0-9]+|[IVXLC]+|एक|दो|तीन|चार|पाँच)[^\\n]{0,80}$/gim;

function detectTextLanguage(sample) {
  const clean = (sample || '').slice(0, 4000);
  if (!clean) return 'en';
  const count = (re) => (clean.match(re) || []).length;
  const devanagari = count(/[\\u0900-\\u097F]/g);
  const bengali = count(/[\\u0980-\\u09FF]/g);
  const arabicScript = count(/[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF]/g);
  const tamil = count(/[\\u0B80-\\u0BFF]/g);
  const telugu = count(/[\\u0C00-\\u0C7F]/g);
  const gujarati = count(/[\\u0A80-\\u0AFF]/g);
  const gurmukhi = count(/[\\u0A00-\\u0A7F]/g);
  const kannada = count(/[\\u0C80-\\u0CFF]/g);
  const malayalam = count(/[\\u0D00-\\u0D7F]/g);
  const odia = count(/[\\u0B00-\\u0B7F]/g);
  const sinhala = count(/[\\u0D80-\\u0DFF]/g);
  const cyrillic = count(/[\\u0400-\\u04FF]/g);
  const greek = count(/[\\u0370-\\u03FF]/g);
  const hebrew = count(/[\\u0590-\\u05FF]/g);
  const kana = count(/[\\u3040-\\u30FF]/g);
  const hangul = count(/[\\uAC00-\\uD7AF\\u1100-\\u11FF]/g);
  const cjk = count(/[\\u4E00-\\u9FFF]/g);
  const thai = count(/[\\u0E00-\\u0E7F]/g);

  const total = Math.max(1, clean.replace(/\\s+/g, '').length);
  if (devanagari / total > 0.12) return 'hi';
  if (bengali / total > 0.12) return 'bn';
  if (arabicScript / total > 0.12) {
    const urduMarkers = count(/[\\u0679\\u0688\\u0691\\u06BA\\u06C1\\u06D2\\u06BE\\u06AF\\u0686\\u067E\\u0698]/g);
    const urduWords = count(/(?:^|\\s)(?:کے|کی|کا|کو|میں|ہے|ہیں|نہیں|اور|سے|پر)(?=\\s|$)/g);
    if (urduMarkers >= 2 || urduWords >= 2) return 'ur';
    const persianMarkers = count(/(?:^|\\s)(?:است|در|را|به|از|این|می‌|شد|با)(?=\\s|$)/g);
    if (persianMarkers >= 2) return 'fa';
    return 'ar';
  }
  if (tamil / total > 0.12) return 'ta';
  if (telugu / total > 0.12) return 'te';
  if (gujarati / total > 0.12) return 'gu';
  if (gurmukhi / total > 0.12) return 'pa';
  if (kannada / total > 0.12) return 'kn';
  if (malayalam / total > 0.12) return 'ml';
  if (odia / total > 0.12) return 'or';
  if (sinhala / total > 0.12) return 'si';
  if (cyrillic / total > 0.12) return 'ru';
  if (greek / total > 0.12) return 'el';
  if (hebrew / total > 0.12) return 'he';
  if (kana / total > 0.08) return 'ja';
  if (hangul / total > 0.12) return 'ko';
  if (cjk / total > 0.12) return 'zh-CN';
  if (thai / total > 0.12) return 'th';
  return 'en';
}

function splitIntoParagraphs(rawText) {
  const normalized = (rawText || '').replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
  const blocks = normalized.split(/\\n{2,}/);
  const out = [];
  for (let b = 0; b < blocks.length; b++) {
    const rawLines = blocks[b]
      .split('\\n')
      .map((l) => l.replace(/\\t/g, '  ').replace(/ {3,}/g, '  ').trimEnd())
      .filter((l) => l.trim().length > 0);
    if (rawLines.length === 0) continue;
    if (rawLines.length === 1) {
      out.push(rawLines[0].trim());
      continue;
    }
    const hasStructured = rawLines.some(
      (l, idx) =>
        STRUCTURAL_LINE_RE.test(l) ||
        /^\\s{2,}\\S/.test(l) ||
        (l.trim().length < 58 && idx < rawLines.length - 1 && !/[,;:\\-]$/.test(l.trim()))
    );
    out.push(hasStructured ? rawLines.map((l) => l.trimEnd()).join('\\n').trim() : rawLines.map((l) => l.trim()).join(' '));
  }
  return out.filter(Boolean);
}

function countWords(paragraphs) {
  let count = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const tokens = paragraphs[i].trim().split(/\\s+/);
    if (tokens[0] !== '') count += tokens.length;
  }
  return count;
}

function extractChapters(rawText) {
  const normalized = (rawText || '').replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
  const lines = normalized.split('\\n');
  const headingIndices = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 90) continue;
    HEADING_REGEX.lastIndex = 0;
    if (HEADING_REGEX.test(trimmed)) {
      headingIndices.push({ lineIndex: i, title: trimmed });
    }
  }
  if (headingIndices.length >= 2) {
    const chapters = [];
    if (headingIndices[0].lineIndex > 0) {
      const prefaceParas = splitIntoParagraphs(lines.slice(0, headingIndices[0].lineIndex).join('\\n'));
      if (countWords(prefaceParas) > 40) {
        chapters.push({
          index: chapters.length,
          title: 'Front Matter & Preface',
          paragraphs: prefaceParas,
          wordCount: countWords(prefaceParas),
        });
      }
    }
    for (let i = 0; i < headingIndices.length; i++) {
      const start = headingIndices[i].lineIndex + 1;
      const end = i + 1 < headingIndices.length ? headingIndices[i + 1].lineIndex : lines.length;
      const paragraphs = splitIntoParagraphs(lines.slice(start, end).join('\\n'));
      if (paragraphs.length === 0) continue;
      chapters.push({
        index: chapters.length,
        title: headingIndices[i].title,
        paragraphs,
        wordCount: countWords(paragraphs),
      });
    }
    if (chapters.length >= 1) return chapters;
  }

  const allParagraphs = splitIntoParagraphs(normalized);
  if (allParagraphs.length === 0) {
    return [{ index: 0, title: 'Part 1', paragraphs: ['No readable text was found in this document.'], wordCount: 9 }];
  }
  const chapters = [];
  let bucket = [];
  let bucketWords = 0;
  for (let i = 0; i < allParagraphs.length; i++) {
    const para = allParagraphs[i];
    const w = para.split(/\\s+/).filter(Boolean).length;
    if (bucket.length > 0 && bucketWords + w > 2500 && bucketWords >= 1200) {
      chapters.push({ index: chapters.length, title: 'Part ' + (chapters.length + 1), paragraphs: bucket, wordCount: bucketWords });
      bucket = [];
      bucketWords = 0;
    }
    bucket.push(para);
    bucketWords += w;
  }
  if (bucket.length > 0) {
    chapters.push({ index: chapters.length, title: 'Part ' + (chapters.length + 1), paragraphs: bucket, wordCount: bucketWords });
  }
  return chapters;
}

self.onmessage = (event) => {
  const msg = event.data || {};
  try {
    const chapters = extractChapters(msg.rawText || '');
    const language = detectTextLanguage(msg.rawText || '');
    self.postMessage({ id: msg.id, ok: true, chapters, language });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: err && err.message ? err.message : 'Worker parse failed' });
  }
};
`;

let sharedWorker: Worker | null = null;
let workerDisabled = false;
let nextMsgId = 1;
const pendingJobs = new Map<
  number,
  { resolve: (v: WorkerParsedPlainTextResult) => void; reject: (err: unknown) => void }
>();

function getTextWorker(): Worker | null {
  if (
    workerDisabled ||
    typeof window === 'undefined' ||
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }

  if (sharedWorker) return sharedWorker;

  try {
    const blob = new Blob([WORKER_SCRIPT], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    worker.onmessage = (event: MessageEvent<{
      id: number;
      ok: boolean;
      chapters?: BookChapter[];
      language?: string;
      error?: string;
    }>) => {
      const payload = event.data;
      if (!payload) return;
      const pending = pendingJobs.get(payload.id);
      if (!pending) return;
      pendingJobs.delete(payload.id);
      if (payload.ok && payload.chapters) {
        pending.resolve({
          chapters: payload.chapters,
          language: payload.language || 'en',
        });
      } else {
        pending.reject(new Error(payload.error || 'Worker processing error'));
      }
    };
    worker.onerror = () => {
      workerDisabled = true;
      sharedWorker = null;
      for (const [id, pending] of pendingJobs.entries()) {
        pendingJobs.delete(id);
        pending.reject(new Error('Text Web Worker failed'));
      }
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

/**
 * Offloads heavy chapter splitting & language detection of huge books (up to 150 MB) to a
 * self-contained Blob Web Worker, with automatic chunked non-blocking main-thread fallback if
 * Workers are blocked or unavailable.
 */
export async function parsePlainTextInWorker(
  rawText: string,
  fallbackExtract: (raw: string) => BookChapter[],
  fallbackDetectLang: (raw: string) => string
): Promise<WorkerParsedPlainTextResult> {
  const worker = getTextWorker();
  if (worker && rawText.length >= 25_000) {
    try {
      const id = nextMsgId++;
      return await new Promise<WorkerParsedPlainTextResult>((resolve, reject) => {
        pendingJobs.set(id, { resolve, reject });
        worker.postMessage({ id, rawText });
      });
    } catch {
      // Fall through cleanly to chunked non-blocking fallback
    }
  }

  await yieldToMainThread({ timeoutMs: 20 });
  const chapters = fallbackExtract(rawText);
  await yieldToMainThread({ timeoutMs: 20 });
  const language = fallbackDetectLang(rawText);
  return { chapters, language };
}
