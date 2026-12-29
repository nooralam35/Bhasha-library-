import {
  detectAutoToneCue,
  prepareTextForTts,
  resolveFixedSpeechLangCode,
  splitSpeechChunks,
} from './audiobookEngine';
import { DEFAULT_VOICE_PERSONAS, resolveVoiceProfileBinding } from './customizationStore';
import { triggerBlobDownload } from '../utils/sandboxDownload';
import { fetchApiWithFallback, isHtmlFallbackResponse } from './platformConfig';
import type { NeuralVoiceModel, StudioTone, StudioVoiceCategory } from '../types';

export interface AudioDownloadVoiceOptions {
  personaId?: string;
  voice?: NeuralVoiceModel;
  gender?: 'female' | 'male';
  category?: StudioVoiceCategory;
  tone?: StudioTone;
  pitch?: number;
  autoTone?: boolean;
}

interface DownloadedChunk {
  bytes: ArrayBuffer;
  isWav: boolean;
  engine: 'gemini' | 'fallback';
  model?: 'lite' | 'flash';
}

function encodeFloat32ToWav(channels: Float32Array[], sampleRate: number): Blob {
  const numChannels = Math.max(1, channels.length);
  const length = channels[0]?.length || 0;
  const dataSize = length * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let byteOffset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] || 0));
      view.setInt16(byteOffset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      byteOffset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function renderUniformVoiceWav(chunks: DownloadedChunk[]): Promise<Blob | null> {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  try {
    const decoded: AudioBuffer[] = [];
    for (const chunk of chunks) {
      const buf = await ctx.decodeAudioData(chunk.bytes.slice(0));
      decoded.push(buf);
    }
    if (decoded.length === 0) return null;

    const targetRate = decoded[0].sampleRate;
    const processedParts: Float32Array[] = [];

    for (const b of decoded) {
      const src = b.getChannelData(0);
      let mono: Float32Array;
      if (b.sampleRate === targetRate) {
        mono = src;
      } else {
        const resampledLen = Math.round((b.length / b.sampleRate) * targetRate);
        mono = new Float32Array(resampledLen);
        const ratio = src.length / Math.max(1, resampledLen);
        for (let i = 0; i < resampledLen; i++) {
          mono[i] = src[Math.min(src.length - 1, Math.floor(i * ratio))];
        }
      }
      processedParts.push(mono);
    }

    const totalSamples = processedParts.reduce((sum, p) => sum + p.length, 0);
    const out = new Float32Array(totalSamples);
    let cursor = 0;
    for (const part of processedParts) {
      out.set(part, cursor);
      cursor += part.length;
    }
    return encodeFloat32ToWav([out], targetRate);
  } catch {
    return null;
  } finally {
    ctx.close().catch(() => {});
  }
}

async function fetchTtsChunkWithRetry(
  text: string,
  lang: string,
  voiceOpts?: AudioDownloadVoiceOptions,
  engineLock: 'auto' | 'gemini' | 'fallback' = 'auto',
  modelLock: 'auto' | 'lite' | 'flash' = 'auto'
): Promise<DownloadedChunk> {
  const personaId = voiceOpts?.personaId || 'meera';
  const known = DEFAULT_VOICE_PERSONAS.find((p) => p.id === personaId);
  const binding = resolveVoiceProfileBinding(
    known || { id: personaId, gender: voiceOpts?.gender || 'female' },
    voiceOpts?.category,
    voiceOpts?.tone
  );
  const voice = voiceOpts?.voice || binding.neuralVoiceName;
  const gender = voiceOpts?.gender || known?.gender || 'female';
  const category = binding.category;
  const tone = binding.tone;
  const autoTone = voiceOpts?.autoTone === false ? '0' : '1';
  const cue = autoTone === '1' ? detectAutoToneCue(text) : 'statement';

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 26000)
        : setTimeout(() => controller.abort(), 26000);

    try {
      const res = await fetchApiWithFallback('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          tl: lang,
          q: text,
          persona: personaId,
          voice,
          gender,
          category,
          tone,
          autoTone,
          cue,
          engineLock,
          modelLock: engineLock === 'gemini' ? modelLock : 'auto',
        }),
      });
      if (!res.ok || isHtmlFallbackResponse(res)) {
        if (engineLock === 'gemini' && (res.status === 502 || res.status === 503 || res.status === 429)) {
          const fbRes = await fetchApiWithFallback('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              tl: lang,
              q: text,
              persona: personaId,
              voice,
              gender,
              category,
              tone,
              autoTone,
              cue,
              engineLock: 'fallback',
              modelLock: 'auto',
            }),
          });
          if (fbRes.ok && !isHtmlFallbackResponse(fbRes)) {
            const fbBytes = await fbRes.arrayBuffer();
            if (fbBytes.byteLength >= 64) {
              return { bytes: fbBytes, isWav: false, engine: 'fallback' };
            }
          }
        }
        throw new Error(`Audio synthesis unavailable (${res.status}).`);
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      const engineHeader = (res.headers.get('x-tts-engine') || '').toLowerCase();
      const modelHeader = (res.headers.get('x-tts-model') || '').toLowerCase();
      const engine: 'gemini' | 'fallback' =
        engineHeader === 'gemini' || ctype.includes('wav') ? 'gemini' : 'fallback';
      const model: 'lite' | 'flash' | undefined =
        modelHeader === 'lite' ? 'lite' : modelHeader === 'flash' ? 'flash' : undefined;
      const audioData = await res.arrayBuffer();
      if (audioData.byteLength < 64) {
        throw new Error('Received empty audio segment from speech server.');
      }
      return {
        bytes: audioData,
        isWav: engine === 'gemini',
        engine,
        model,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Audio chunk fetch failed.');
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    } finally {
      if (typeof window !== 'undefined') {
        window.clearTimeout(timer);
      } else {
        clearTimeout(timer);
      }
    }
  }

  throw lastError || new Error('Failed to synthesize audio chunk.');
}

export async function downloadChapterAudioMp3(
  sentences: string[],
  langCode: string,
  fileTitle: string,
  onProgress?: (percent: number) => void,
  voiceOpts?: AudioDownloadVoiceOptions
): Promise<'mp3' | 'wav'> {
  const resolvedLang = resolveFixedSpeechLangCode(langCode);
  const preparedSentences = sentences
    .map((s) => prepareTextForTts(s, resolvedLang))
    .filter(Boolean);

  const chunks: string[] = [];
  let buf = '';
  for (const s of preparedSentences) {
    const parts = splitSpeechChunks(s, 175, resolvedLang);
    for (const part of parts) {
      if (buf && buf.length + 1 + part.length > 175) {
        chunks.push(buf);
        buf = part;
      } else {
        buf = buf ? `${buf} ${part}` : part;
      }
    }
  }
  if (buf) chunks.push(buf);

  // Support complete book/chapter exports cleanly in one unified voice file
  const bounded = chunks.slice(0, 1200);
  if (bounded.length === 0) {
    throw new Error('No text available to export as audio.');
  }

  const downloaded: DownloadedChunk[] = new Array(bounded.length);
  downloaded[0] = await fetchTtsChunkWithRetry(bounded[0], resolvedLang, voiceOpts, 'auto');
  const lockedDownloadEngine = downloaded[0].engine;
  const lockedModelLock = downloaded[0].model || 'auto';
  let completed = 1;
  onProgress?.(Math.min(99, Math.round((completed / bounded.length) * 100)));

  const CONCURRENCY = 3;
  let nextIdx = 1;
  const runWorker = async () => {
    while (nextIdx < bounded.length) {
      const idx = nextIdx++;
      const chunkText = bounded[idx];
      downloaded[idx] = await fetchTtsChunkWithRetry(
        chunkText,
        resolvedLang,
        voiceOpts,
        lockedDownloadEngine,
        lockedModelLock
      );
      completed++;
      onProgress?.(Math.min(99, Math.round((completed / bounded.length) * 100)));
    }
  };

  if (bounded.length > 1) {
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, bounded.length - 1) }, () => runWorker())
    );
  }
  onProgress?.(100);

  let outBlob: Blob;
  let ext: 'mp3' | 'wav' = 'mp3';

  if (downloaded.some((d) => d.isWav)) {
    const unified = await renderUniformVoiceWav(downloaded);
    if (unified) {
      outBlob = unified;
      ext = 'wav';
    } else {
      outBlob = new Blob(
        downloaded.map((d) => d.bytes),
        { type: 'audio/mpeg' }
      );
      ext = 'mp3';
    }
  } else {
    outBlob = new Blob(
      downloaded.map((d) => d.bytes),
      { type: 'audio/mpeg' }
    );
    ext = 'mp3';
  }

  const safeName = (fileTitle || 'bhashabook-audio')
    .replace(/[^a-z0-9]+/gi, '-')
    .toLowerCase()
    .slice(0, 48);
  triggerBlobDownload(outBlob, `${safeName}-${resolvedLang}.${ext}`);
  return ext;
}
