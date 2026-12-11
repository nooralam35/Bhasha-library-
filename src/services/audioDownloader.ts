import {
  detectAutoToneCue,
  inferSpeechLangCode,
  prepareTextForTts,
  splitSpeechChunks,
} from './audiobookEngine';
import { DEFAULT_VOICE_PERSONAS, resolveVoiceProfileBinding } from './customizationStore';
import type { NeuralVoiceModel, StudioTone, StudioVoiceCategory } from '../types';

export interface AudioDownloadVoiceOptions {
  personaId?: string;
  voice?: NeuralVoiceModel;
  gender?: 'female' | 'male';
  category?: StudioVoiceCategory;
  tone?: StudioTone;
  autoTone?: boolean;
}

interface DownloadedChunk {
  bytes: ArrayBuffer;
  isWav: boolean;
}

/**
 * Locate the true PCM 'data' subchunk inside a RIFF WAV buffer so concatenated chunks
 * never emit header-click artifacts even if extra RIFF metadata chunks precede 'data'.
 */
function extractWavPcmData(wavBytes: ArrayBuffer): {
  header: ArrayBuffer;
  pcm: ArrayBuffer;
} {
  if (wavBytes.byteLength <= 44) {
    return { header: wavBytes.slice(0, 44), pcm: new ArrayBuffer(0) };
  }
  const view = new DataView(wavBytes);
  const riff =
    String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (riff !== 'RIFF') {
    return { header: wavBytes.slice(0, 44), pcm: wavBytes.slice(44) };
  }

  let offset = 12;
  while (offset + 8 <= wavBytes.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (id === 'data') {
      const dataEnd = Math.min(wavBytes.byteLength, dataStart + size);
      return {
        header: wavBytes.slice(0, dataStart),
        pcm: wavBytes.slice(dataStart, dataEnd),
      };
    }
    offset = dataStart + size + (size % 2);
  }

  return { header: wavBytes.slice(0, 44), pcm: wavBytes.slice(44) };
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

async function normalizeMixedChunksToWav(chunks: DownloadedChunk[]): Promise<Blob | null> {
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
    const totalSamples = decoded.reduce((sum, b) => {
      const resampledLen = Math.round((b.length / b.sampleRate) * targetRate);
      return sum + resampledLen;
    }, 0);
    const out = new Float32Array(totalSamples);
    let cursor = 0;
    for (const b of decoded) {
      const src = b.getChannelData(0);
      if (b.sampleRate === targetRate) {
        out.set(src, cursor);
        cursor += src.length;
      } else {
        const resampledLen = Math.round((b.length / b.sampleRate) * targetRate);
        const ratio = src.length / Math.max(1, resampledLen);
        for (let i = 0; i < resampledLen; i++) {
          out[cursor + i] = src[Math.min(src.length - 1, Math.floor(i * ratio))];
        }
        cursor += resampledLen;
      }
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
  voiceOpts?: AudioDownloadVoiceOptions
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
  const cue = voiceOpts?.autoTone === false ? 'statement' : detectAutoToneCue(text);

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 26000)
        : setTimeout(() => controller.abort(), 26000);

    try {
      const res = await fetch('/api/tts', {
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
        }),
      });
      if (!res.ok) {
        throw new Error(`Audio synthesis unavailable (${res.status}).`);
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      const engineHeader = (res.headers.get('x-tts-engine') || '').toLowerCase();
      const audioData = await res.arrayBuffer();
      if (audioData.byteLength < 64) {
        throw new Error('Received empty audio segment from speech server.');
      }
      return {
        bytes: audioData,
        isWav: engineHeader === 'gemini' || ctype.includes('wav'),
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
  const joinedHint = sentences.slice(0, 6).join(' ');
  const resolvedLang = inferSpeechLangCode(joinedHint, langCode);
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

  // Allow long full-page / full-chapter exports cleanly without premature 60-chunk cutoff
  const bounded = chunks.slice(0, 360);
  if (bounded.length === 0) {
    throw new Error('No text available to export as audio.');
  }

  const downloaded: DownloadedChunk[] = new Array(bounded.length);
  let completed = 0;
  const CONCURRENCY = 3;

  let nextIdx = 0;
  const runWorker = async () => {
    while (nextIdx < bounded.length) {
      const idx = nextIdx++;
      const chunkText = bounded[idx];
      const chunkTl = inferSpeechLangCode(chunkText, resolvedLang);
      downloaded[idx] = await fetchTtsChunkWithRetry(chunkText, chunkTl, voiceOpts);
      completed++;
      onProgress?.(Math.min(99, Math.round((completed / bounded.length) * 100)));
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, bounded.length) }, () => runWorker())
  );
  onProgress?.(100);

  const allWav = downloaded.every((c) => c.isWav);
  const anyWav = downloaded.some((c) => c.isWav);

  let outBlob: Blob;
  let ext: 'mp3' | 'wav' = 'mp3';

  if (allWav) {
    const firstParsed = extractWavPcmData(downloaded[0].bytes);
    const pcmParts: ArrayBuffer[] = [firstParsed.pcm];
    for (let i = 1; i < downloaded.length; i++) {
      const parsed = extractWavPcmData(downloaded[i].bytes);
      if (parsed.pcm.byteLength > 0) pcmParts.push(parsed.pcm);
    }
    const totalPcmBytes = pcmParts.reduce((sum, p) => sum + p.byteLength, 0);
    const header = firstParsed.header.slice(0);
    if (header.byteLength >= 44) {
      const view = new DataView(header);
      const dataSizeOffset = header.byteLength - 4;
      view.setUint32(4, header.byteLength - 8 + totalPcmBytes, true);
      view.setUint32(dataSizeOffset, totalPcmBytes, true);
    }
    outBlob = new Blob([header, ...pcmParts], { type: 'audio/wav' });
    ext = 'wav';
  } else if (anyWav) {
    // Mixed Gemini WAV + fallback MP3 chunks: normalize cleanly into a single playable WAV file
    const unified = await normalizeMixedChunksToWav(downloaded);
    if (unified) {
      outBlob = unified;
      ext = 'wav';
    } else {
      const mp3Only = downloaded.filter((d) => !d.isWav).map((d) => d.bytes);
      outBlob = new Blob(mp3Only.length > 0 ? mp3Only : downloaded.map((d) => d.bytes), {
        type: 'audio/mpeg',
      });
      ext = 'mp3';
    }
  } else {
    outBlob = new Blob(
      downloaded.map((d) => d.bytes),
      { type: 'audio/mpeg' }
    );
    ext = 'mp3';
  }

  const url = URL.createObjectURL(outBlob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = (fileTitle || 'bhashabook-audio')
    .replace(/[^a-z0-9]+/gi, '-')
    .toLowerCase()
    .slice(0, 48);
  a.download = `${safeName}-${resolvedLang}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return ext;
}
