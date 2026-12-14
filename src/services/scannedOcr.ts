import { findWorldLanguage } from '../data/languages';
import { hasReadablePdfParagraphs } from './pdfLayoutEngine';
import { translateParagraphsAligned } from './translator';
import type { TranslationMode } from '../types';

export interface ScannedOcrItem {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  text: string;
  translatedText?: string;
}

export function encodeCanvasForOcrUpload(canvas: HTMLCanvasElement, maxEdge = 1600): string {
  const cw = Math.max(1, canvas.width);
  const ch = Math.max(1, canvas.height);
  const longest = Math.max(cw, ch);
  if (longest <= maxEdge) {
    return canvas.toDataURL('image/jpeg', 0.86);
  }
  const ratio = maxEdge / longest;
  const scaled = document.createElement('canvas');
  scaled.width = Math.max(1, Math.round(cw * ratio));
  scaled.height = Math.max(1, Math.round(ch * ratio));
  const sCtx = scaled.getContext('2d');
  if (!sCtx) {
    return canvas.toDataURL('image/jpeg', 0.82);
  }
  sCtx.fillStyle = '#FFFFFF';
  sCtx.fillRect(0, 0, scaled.width, scaled.height);
  sCtx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
  const encoded = scaled.toDataURL('image/jpeg', 0.84);
  scaled.width = 0;
  scaled.height = 0;
  return encoded;
}

export async function recognizeScannedLayoutWithFallback(
  canvas: HTMLCanvasElement,
  sourceLang: string,
  targetLang: string,
  ocrLang: string,
  translationMode: TranslationMode,
  keepTechTerms: boolean,
  signal: AbortSignal,
  simpleOutput = false
): Promise<{ items: ScannedOcrItem[]; error?: string }> {
  const effectiveSourceLang = sourceLang || 'auto';
  let visionError: string | undefined;

  try {
    const imageBase64 = encodeCanvasForOcrUpload(canvas);
    const resp = await fetch('/api/ocr-layout', {
      method: 'POST',
      signal,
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
    if (resp.ok) {
      const data = (await resp.json()) as { blocks?: ScannedOcrItem[] };
      if (Array.isArray(data.blocks) && data.blocks.length > 0) {
        return { items: data.blocks };
      }
    } else {
      try {
        const errBody = (await resp.json()) as { error?: string };
        visionError = errBody?.error || `OCR service HTTP ${resp.status}`;
      } catch {
        visionError = `OCR service HTTP ${resp.status}`;
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    visionError = err instanceof Error ? err.message : 'OCR request failed';
  }

  // Fallback: offline client-side Tesseract OCR with paragraph/line bounding boxes
  try {
    const tesseractUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';
    const tesseractMod = (await import(/* @vite-ignore */ tesseractUrl)) as {
      recognize: (
        image: HTMLCanvasElement,
        langs: string
      ) => Promise<{
        data: {
          paragraphs?: Array<{
            text: string;
            bbox: { x0: number; y0: number; x1: number; y1: number };
          }>;
          lines?: Array<{
            text: string;
            bbox: { x0: number; y0: number; x1: number; y1: number };
          }>;
          text?: string;
        };
      }>;
    };
    const detectedMetaOcr =
      effectiveSourceLang && effectiveSourceLang !== 'auto'
        ? findWorldLanguage(effectiveSourceLang)?.ocrLang
        : undefined;
    const primaryTessLang =
      ocrLang && ocrLang !== 'auto'
        ? ocrLang
        : detectedMetaOcr || 'eng';

    let result;
    try {
      result = await tesseractMod.recognize(canvas, primaryTessLang);
    } catch (firstErr) {
      if (primaryTessLang !== 'eng') {
        result = await tesseractMod.recognize(canvas, 'eng');
      } else {
        throw firstErr;
      }
    }
    if (signal.aborted) return { items: [] };

    const cw = Math.max(1, canvas.width);
    const ch = Math.max(1, canvas.height);
    const rawRegions =
      result?.data?.paragraphs && result.data.paragraphs.length > 0
        ? result.data.paragraphs
        : result?.data?.lines || [];

    let cleaned = rawRegions
      .map((r) => ({
        text: (r.text || '').replace(/\s+/g, ' ').trim(),
        bbox: r.bbox,
      }))
      .filter((r) => r.text.length > 0 && r.bbox);

    if (cleaned.length === 0 && result?.data?.text?.trim()) {
      const rawLines = result.data.text
        .split(/\n{2,}|\n/)
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const count = Math.max(1, rawLines.length);
      cleaned = rawLines.map((lineText, idx) => {
        const y0 = Math.round(((idx / count) * 0.84 + 0.06) * ch);
        const y1 = Math.round((((idx + 1) / count) * 0.84 + 0.06) * ch);
        return {
          text: lineText,
          bbox: { x0: Math.round(cw * 0.06), y0, x1: Math.round(cw * 0.94), y1 },
        };
      });
    }

    if (cleaned.length === 0 || !hasReadablePdfParagraphs(cleaned.map((c) => c.text))) {
      return { items: [], error: visionError };
    }

    const translated = await translateParagraphsAligned(
      cleaned.map((c) => c.text),
      effectiveSourceLang,
      targetLang,
      () => {},
      signal,
      { mode: translationMode, keepTechTerms, simple: simpleOutput }
    );

    return {
      items: cleaned.map((c, idx) => ({
        xmin: Math.max(0, Math.round((c.bbox.x0 / cw) * 1000)),
        ymin: Math.max(0, Math.round((c.bbox.y0 / ch) * 1000)),
        xmax: Math.min(1000, Math.round((c.bbox.x1 / cw) * 1000)),
        ymax: Math.min(1000, Math.round((c.bbox.y1 / ch) * 1000)),
        text: c.text,
        translatedText: translated[idx] || c.text,
      })),
    };
  } catch (tessErr) {
    if (tessErr instanceof DOMException && tessErr.name === 'AbortError') throw tessErr;
    return {
      items: [],
      error:
        visionError ||
        (tessErr instanceof Error ? tessErr.message : 'Unable to recognize text on scanned page.'),
    };
  }
}
