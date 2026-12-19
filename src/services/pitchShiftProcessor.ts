// Pure TypeScript WSOLA + Catmull-Rom Cubic Pitch Shifter
// Alters vocal pitch independently while preserving exact audio duration and playback speed.

const PITCH_CACHE_MAX = 48;
const pitchBlobUrlCache = new Map<string, string>();

export function clampPitchRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 1.0;
  return Math.max(0.5, Math.min(2.0, ratio));
}

/**
 * Calibrates natural cloud voice acoustic pitch consistently across live playback
 * and full-book audio export so Male vs Female and distinct personas sound clearly
 * differentiated while preserving natural speech speed and zero AI synthesis.
 */
export function resolveNaturalVoicePitchRatio(options: {
  pitch?: number;
  gender?: 'female' | 'male';
  engine?: 'gemini' | 'fallback';
  isCloudNaturalVoice?: boolean;
}): number {
  const basePitch = clampPitchRatio(typeof options.pitch === 'number' ? options.pitch : 1.0);
  const usesCloudBase = options.isCloudNaturalVoice !== false && options.engine !== 'gemini';
  if (!usesCloudBase) {
    return basePitch;
  }
  // Cloud fallback base voice is naturally high-register; apply a gentle, natural male
  // vocal register shift (~-2.4 semitones) so male personas sound authentically masculine
  // without muddiness, and preserve proportional responsiveness to user pitch adjustments.
  const genderShift = options.gender === 'male' ? 0.87 : 1.0;
  return clampPitchRatio(basePitch * genderShift);
}

export function pitchRatioToSemitones(ratio: number): number {
  const safe = clampPitchRatio(ratio);
  return 12 * Math.log2(safe);
}

export function formatPitchDisplay(ratio: number): string {
  const safe = clampPitchRatio(ratio);
  const st = pitchRatioToSemitones(safe);
  if (Math.abs(st) < 0.2) return 'Normal';
  const rounded = Math.round(st * 10) / 10;
  if (Math.abs(rounded) < 0.1) return 'Normal';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} st`;
}

export function formatSsmlPitchAttribute(ratio: number): string {
  const safe = clampPitchRatio(ratio);
  const st = pitchRatioToSemitones(safe);
  const rounded = Math.round(st * 10) / 10;
  if (Math.abs(rounded) < 0.1) return '0st';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}st`;
}

export function buildSsmlProsodyXml(text: string, ratio: number): string {
  const pitchAttr = formatSsmlPitchAttribute(ratio);
  const escaped = (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<prosody pitch="${pitchAttr}">${escaped}</prosody>`;
}

export interface DecodedPcm {
  sampleRate: number;
  channels: Float32Array[];
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Fast zero-AudioContext RIFF PCM WAV parser so Gemini TTS WAV clips can be
 * pitch-shifted even in background / screen-locked tabs or headless environments.
 */
export function parsePcmWav(bytes: ArrayBuffer): DecodedPcm | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkBody = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkBody + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(chunkBody, true);
      numChannels = view.getUint16(chunkBody + 2, true);
      sampleRate = view.getUint32(chunkBody + 4, true);
      bitsPerSample = view.getUint16(chunkBody + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkBody;
      dataSize = Math.min(chunkSize, bytes.byteLength - chunkBody);
      break;
    }

    offset = chunkBody + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0 || numChannels < 1 || numChannels > 2 || sampleRate < 4000) {
    return null;
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  if (![2, 3, 4].includes(bytesPerSample)) return null;

  const frameStride = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataSize / frameStride);
  if (totalFrames <= 0) return null;

  const channels = Array.from({ length: numChannels }, () => new Float32Array(totalFrames));

  for (let frame = 0; frame < totalFrames; frame++) {
    const frameOffset = dataOffset + frame * frameStride;
    for (let ch = 0; ch < numChannels; ch++) {
      const sampleOffset = frameOffset + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bytesPerSample === 4) {
        val = view.getFloat32(sampleOffset, true);
      } else if (bytesPerSample === 2) {
        val = view.getInt16(sampleOffset, true) / 32768;
      } else if (bytesPerSample === 3) {
        const b0 = view.getUint8(sampleOffset);
        const b1 = view.getUint8(sampleOffset + 1);
        const b2 = view.getUint8(sampleOffset + 2);
        let raw = b0 | (b1 << 8) | (b2 << 16);
        if (raw & 0x800000) raw |= ~0xffffff;
        val = raw / 8388608;
      } else if (bytesPerSample === 4) {
        val = view.getInt32(sampleOffset, true) / 2147483648;
      }
      channels[ch][frame] = Math.max(-1, Math.min(1, val));
    }
  }

  return { sampleRate, channels };
}

/**
 * Time-stretches a single PCM channel by `stretchFactor` using WSOLA
 * (Waveform Similarity Overlap-Add with Hann windowing and normalized cross-correlation)
 * so vocal pitch stays unchanged while length scales by `stretchFactor`.
 */
function wsolaTimeStretchChannel(
  input: Float32Array,
  sampleRate: number,
  stretchFactor: number
): Float32Array {
  const inLen = input.length;
  if (inLen < 256 || Math.abs(stretchFactor - 1.0) < 0.005) {
    return input.slice();
  }

  const outLen = Math.max(128, Math.round(inLen * stretchFactor));
  const out = new Float32Array(outLen);

  // ~34ms window (even integer for exact 50% Hann overlap sum = 1.0)
  let winSize = Math.round(sampleRate * 0.034);
  if (winSize % 2 !== 0) winSize += 1;
  winSize = Math.max(256, Math.min(2048, winSize));
  const synHop = winSize >> 1;
  const anaHop = synHop / stretchFactor;
  const searchRadius = Math.max(32, Math.min(synHop, Math.round(sampleRate * 0.011)));

  const hann = new Float32Array(winSize);
  for (let n = 0; n < winSize; n++) {
    hann[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / winSize));
  }

  // Copy initial frame directly with Hann window taper for the second half
  const firstEnd = Math.min(inLen, winSize);
  for (let n = 0; n < firstEnd && n < outLen; n++) {
    const w = n < synHop ? 1.0 : hann[n];
    out[n] = input[n] * w;
  }

  let outPos = synHop;
  let frameIdx = 1;
  // Subsample stride keeps similarity scan <2ms per clip
  const cmpStride = sampleRate >= 32000 ? 3 : 2;

  while (outPos < outLen) {
    const targetAna = Math.round(frameIdx * anaHop);
    const minPos = Math.max(0, targetAna - searchRadius);
    const maxPos = Math.min(Math.max(0, inLen - winSize), targetAna + searchRadius);

    let bestPos = Math.max(0, Math.min(Math.max(0, inLen - winSize), targetAna));
    if (maxPos > minPos && outPos + synHop <= outLen) {
      let bestScore = -Infinity;
      for (let cand = minPos; cand <= maxPos; cand += 2) {
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let k = 0; k < synHop; k += cmpStride) {
          const a = out[outPos + k];
          const b = input[cand + k];
          dot += a * b;
          normA += a * a;
          normB += b * b;
        }
        const denom = Math.sqrt(normA * normB) + 1e-8;
        const score = dot / denom;
        if (score > bestScore) {
          bestScore = score;
          bestPos = cand;
        }
      }
    }

    const availIn = Math.min(winSize, inLen - bestPos);
    const availOut = Math.min(availIn, outLen - outPos);
    for (let n = 0; n < availOut; n++) {
      out[outPos + n] += input[bestPos + n] * hann[n];
    }

    outPos += synHop;
    frameIdx++;
  }

  return out;
}

/**
 * Catmull-Rom cubic interpolation resampler.
 * Converts the `stretchFactor`-lengthed buffer back to exact original length `targetLen`,
 * shifting pitch cleanly by `pitchRatio` while restoring the exact original duration.
 */
function cubicResampleToLength(stretched: Float32Array, targetLen: number): Float32Array {
  const out = new Float32Array(targetLen);
  const srcLen = stretched.length;
  if (srcLen < 4 || targetLen < 1) return out;

  const step = (srcLen - 1) / Math.max(1, targetLen - 1);
  for (let i = 0; i < targetLen; i++) {
    const pos = i * step;
    const idx = Math.floor(pos);
    const t = pos - idx;

    const p0 = stretched[Math.max(0, idx - 1)];
    const p1 = stretched[Math.min(srcLen - 1, idx)];
    const p2 = stretched[Math.min(srcLen - 1, idx + 1)];
    const p3 = stretched[Math.min(srcLen - 1, idx + 2)];

    const t2 = t * t;
    const t3 = t2 * t;
    const sample =
      0.5 *
      (2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3);

    out[i] = Math.max(-1, Math.min(1, sample));
  }
  return out;
}

/**
 * Independently shifts pitch by `pitchRatio` (e.g., 0.85 deeper, 1.15 brighter)
 * while preserving exact sample count (exact original duration & 1.0x speed).
 */
export function shiftPitchWsolaPcm(
  channels: Float32Array[],
  sampleRate: number,
  pitchRatio: number
): Float32Array[] {
  const safeRatio = clampPitchRatio(pitchRatio);
  if (Math.abs(safeRatio - 1.0) < 0.012) {
    return channels.map((c) => c.slice());
  }

  return channels.map((ch) => {
    const stretched = wsolaTimeStretchChannel(ch, sampleRate, safeRatio);
    return cubicResampleToLength(stretched, ch.length);
  });
}

export function encodePcmToWavBytes(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const numFrames = channels[0]?.length || 0;
  const dataSize = numFrames * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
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

  let writeIdx = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] || 0));
      const int16 = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
      view.setInt16(writeIdx, int16, true);
      writeIdx += 2;
    }
  }

  return buffer;
}

async function decodeAudioToPcm(
  bytes: ArrayBuffer,
  fallbackAudioContext?: () => AudioContext | null
): Promise<DecodedPcm | null> {
  const wav = parsePcmWav(bytes);
  if (wav) return wav;

  if (typeof window === 'undefined') return null;

  // Prefer OfflineAudioContext: works cleanly even when screen is off or hardware AudioContext is suspended
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (OfflineCtx) {
    try {
      const offline = new OfflineCtx(1, 1, 24000);
      const decoded = await offline.decodeAudioData(bytes.slice(0));
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < Math.min(2, decoded.numberOfChannels); ch++) {
        channels.push(decoded.getChannelData(ch).slice());
      }
      return { sampleRate: decoded.sampleRate, channels };
    } catch {
      // fall through to AudioContext if available
    }
  }

  const ctx = fallbackAudioContext?.() ?? null;
  if (ctx) {
    try {
      const decoded = await ctx.decodeAudioData(bytes.slice(0));
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < Math.min(2, decoded.numberOfChannels); ch++) {
        channels.push(decoded.getChannelData(ch).slice());
      }
      return { sampleRate: decoded.sampleRate, channels };
    } catch {
      return null;
    }
  }

  return null;
}

function computeBytesSignature(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(view.length / 64));
  for (let i = 0; i < view.length; i += step) {
    hash ^= view[i];
    hash = Math.imul(hash, 16777619);
  }
  return `${view.length}:${(hash >>> 0).toString(36)}`;
}

/**
 * Returns a Blob URL whose vocal pitch is shifted to `pitchRatio` with exact
 * original duration/speed preserved. Returns null if no pitch shift is needed
 * (`|pitchRatio - 1.0| < 0.012`) or decoding is unavailable.
 */
export async function createPitchShiftedBlobUrl(
  bytes: ArrayBuffer,
  pitchRatio: number,
  fallbackAudioContext?: () => AudioContext | null
): Promise<string | null> {
  const safeRatio = clampPitchRatio(pitchRatio);
  if (Math.abs(safeRatio - 1.0) < 0.012) return null;
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }

  const pitchKey = safeRatio.toFixed(2);
  const cacheKey = `${computeBytesSignature(bytes)}::${pitchKey}`;
  const cached = pitchBlobUrlCache.get(cacheKey);
  if (cached) {
    pitchBlobUrlCache.delete(cacheKey);
    pitchBlobUrlCache.set(cacheKey, cached);
    return cached;
  }

  const decoded = await decodeAudioToPcm(bytes, fallbackAudioContext);
  if (!decoded || decoded.channels.length === 0 || decoded.channels[0].length < 256) {
    return null;
  }

  const shiftedChannels = shiftPitchWsolaPcm(decoded.channels, decoded.sampleRate, safeRatio);
  const wavBytes = encodePcmToWavBytes(shiftedChannels, decoded.sampleRate);
  const blobUrl = URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }));

  if (pitchBlobUrlCache.size >= PITCH_CACHE_MAX) {
    const oldestKey = pitchBlobUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = pitchBlobUrlCache.get(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {
          // ignore
        }
      }
      pitchBlobUrlCache.delete(oldestKey);
    }
  }
  pitchBlobUrlCache.set(cacheKey, blobUrl);
  return blobUrl;
}
