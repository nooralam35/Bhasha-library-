import {
  DEFAULT_VOICE_PERSONAS,
  resolveVoiceProfileBinding,
  type RoleProfileType,
} from './customizationStore';
import {
  getCachedNeuralAudioEntry,
  saveCachedNeuralAudioEntry,
} from './db';
import {
  resumeBackgroundKeepAliveIfActive,
  setBackgroundAudioKeepAlive,
} from './mediaSessionManager';
import { getOptimizationPolicy, subscribeOptimizer } from './resourceOptimizer';
import { isHtmlFallbackResponse, resolveApiUrl } from './platformConfig';
import {
  computeEffectiveSpeechRate,
  detectAutoToneCue,
  estimateSentenceSeconds,
  getNaturalPauseMs,
  inferSpeechLangCode,
  isSpeakableChunk,
  MAX_EFFECTIVE_SPEECH_RATE,
  MIN_EFFECTIVE_SPEECH_RATE,
  prepareTextForTts,
  resolveFixedSpeechLangCode,
  resolveSpeechLang,
  resolveTtsQueryLang,
  splitProsodySegments,
  splitSpeechChunks,
  TEACHER_VOICE_STYLE_INSTRUCTION,
  tokenizeSentenceWords,
  type AutoToneCue,
  type ProsodyContour,
  type ProsodyOptions,
  type ProsodySegment,
  type WordToken,
} from './speechProsody';
import {
  createSpeechUtterance,
  isSpeechSynthesisSupported,
  listBrowserVoices,
  pickBestSpeechVoice,
  SpeechSynthesisService,
  type BrowserVoiceInfo,
} from './speechSynthesisService';
import {
  clampPitchRatio,
  formatSsmlPitchAttribute,
  resolveNaturalVoicePitchRatio,
} from './pitchShiftProcessor';
import type {
  NeuralVoiceModel,
  StudioTone,
  StudioVoiceCategory,
  VoiceMode,
  VoicePersona,
} from '../types';

export {
  computeEffectiveSpeechRate,
  detectAutoToneCue,
  estimateSentenceSeconds,
  inferSpeechLangCode,
  listBrowserVoices,
  prepareTextForTts,
  resolveFixedSpeechLangCode,
  resolveSpeechLang,
  resolveTtsQueryLang,
  splitProsodySegments,
  splitSpeechChunks,
  TEACHER_VOICE_STYLE_INSTRUCTION,
  tokenizeSentenceWords,
  type AutoToneCue,
  type BrowserVoiceInfo,
  type ProsodyContour,
  type ProsodyOptions,
  type ProsodySegment,
  type WordToken,
};

export const VOICE_PERSONAS: VoicePersona[] = DEFAULT_VOICE_PERSONAS;

const TEACHER_DEFAULT_PERSONA: VoicePersona =
  DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera') || DEFAULT_VOICE_PERSONAS[0];

export type TtsAudioEngine = 'gemini' | 'fallback';
export type TtsModelLock = 'lite' | 'flash' | 'live';

interface CachedAudioAsset {
  url: string;
  bytes: ArrayBuffer;
  engine: TtsAudioEngine;
  model?: TtsModelLock;
}

export interface NeuralFetchStyleOptions {
  personaId?: string;
  voice?: NeuralVoiceModel;
  gender?: 'female' | 'male';
  category?: StudioVoiceCategory;
  tone?: StudioTone;
  autoTone?: boolean;
  cue?: AutoToneCue;
  engineLock?: 'auto' | TtsAudioEngine;
  modelLock?: 'auto' | TtsModelLock;
  pitch?: number;
  pitchSt?: string;
  maxAttempts?: number;
}

class GeminiStreamUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiStreamUnavailableError';
  }
}

let detectedNeuralEngine: 'unknown' | TtsAudioEngine = 'unknown';

// In-memory LRU audio cache + in-flight request deduplication for zero-stall playback
const neuralAudioCache = new Map<string, CachedAudioAsset>();
const inFlightNeuralFetches = new Map<string, Promise<CachedAudioAsset>>();
const MAX_AUDIO_CACHE = 128;

export function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function buildNeuralAudioCacheKey(
  effectiveTl: string,
  text: string,
  styleOpts?: NeuralFetchStyleOptions
): {
  key: string;
  personaKey: string;
  catKey: string;
  toneKey: string;
  genderKey: string;
  voiceKey: NeuralVoiceModel;
  autoToneKey: string;
  cueKey: AutoToneCue;
  engineLockKey: 'auto' | TtsAudioEngine;
  modelLockKey: 'auto' | TtsModelLock;
  pitchParam: string;
  pitchStParam: string;
} {
  const personaKey = styleOpts?.personaId || 'meera';
  const catKey = styleOpts?.category || 'teacher';
  const toneKey = styleOpts?.tone || 'teacher';
  const genderKey = styleOpts?.gender || 'female';
  const voiceKey = styleOpts?.voice || 'Kore';
  const autoToneKey = styleOpts?.autoTone === false ? '0' : '1';
  const cueKey: AutoToneCue =
    autoToneKey === '1' && styleOpts?.cue ? styleOpts.cue : 'statement';
  const engineLockKey: 'auto' | TtsAudioEngine = styleOpts?.engineLock || 'auto';
  const modelLockKey: 'auto' | TtsModelLock =
    engineLockKey === 'gemini' && styleOpts?.modelLock && styleOpts.modelLock !== 'auto'
      ? styleOpts.modelLock
      : 'auto';
  const clampedPitch = clampPitchRatio(typeof styleOpts?.pitch === 'number' ? styleOpts.pitch : 1.0);
  const pitchParam = clampedPitch.toFixed(2);
  const pitchStParam = styleOpts?.pitchSt || formatSsmlPitchAttribute(clampedPitch);
  const pitchCacheSuffix = engineLockKey === 'gemini' ? `::${pitchStParam}` : '';
  const key = `verbatim-v3::${effectiveTl}::${personaKey}::${voiceKey}::${catKey}::${toneKey}::${autoToneKey}::${cueKey}::persona-voice-v9::${engineLockKey}::${modelLockKey}${pitchCacheSuffix}::${text}`;
  return {
    key,
    personaKey,
    catKey,
    toneKey,
    genderKey,
    voiceKey,
    autoToneKey,
    cueKey,
    engineLockKey,
    modelLockKey,
    pitchParam,
    pitchStParam,
  };
}

function rememberNeuralAudioInMemory(key: string, asset: CachedAudioAsset): void {
  if (neuralAudioCache.size >= MAX_AUDIO_CACHE) {
    const oldestKey = neuralAudioCache.keys().next().value;
    if (oldestKey) {
      const oldAsset = neuralAudioCache.get(oldestKey);
      if (oldAsset) URL.revokeObjectURL(oldAsset.url);
      neuralAudioCache.delete(oldestKey);
    }
  }
  neuralAudioCache.set(key, asset);
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('TTS request timed out')), timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function fetchNeuralAudioAsset(
  text: string,
  tl: string,
  signal?: AbortSignal,
  styleOpts?: NeuralFetchStyleOptions
): Promise<CachedAudioAsset> {
  const effectiveTl = resolveFixedSpeechLangCode(tl);
  const {
    key,
    personaKey,
    catKey,
    toneKey,
    genderKey,
    voiceKey,
    autoToneKey,
    cueKey,
    engineLockKey,
    modelLockKey,
    pitchParam,
    pitchStParam,
  } = buildNeuralAudioCacheKey(effectiveTl, text, styleOpts);

  const memCached = neuralAudioCache.get(key);
  if (
    memCached &&
    (engineLockKey === 'fallback' ||
      (memCached.engine === 'gemini' && (engineLockKey === 'auto' || engineLockKey === 'gemini')))
  ) {
    neuralAudioCache.delete(key);
    neuralAudioCache.set(key, memCached);
    return memCached;
  }

  // Persistent IndexedDB audio cache survives reloads & offline mode
  const dbCached = await getCachedNeuralAudioEntry(key);
  if (
    dbCached &&
    (engineLockKey === 'fallback' ||
      (dbCached.engine === 'gemini' && (engineLockKey === 'auto' || engineLockKey === 'gemini')))
  ) {
    const blob = new Blob([dbCached.bytes], { type: dbCached.contentType || 'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    const asset: CachedAudioAsset = {
      url,
      bytes: dbCached.bytes,
      engine: dbCached.engine,
    };
    detectedNeuralEngine = dbCached.engine;
    rememberNeuralAudioInMemory(key, asset);
    return asset;
  }

  if (isDeviceOffline()) {
    throw new Error('Offline mode: neural audio not cached');
  }

  const existingInFlight = inFlightNeuralFetches.get(key);
  if (existingInFlight) {
    if (!signal) return existingInFlight;
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    return await new Promise<CachedAudioAsset>((resolve, reject) => {
      const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
      existingInFlight.then(
        (asset) => {
          signal.removeEventListener('abort', onAbort);
          resolve(asset);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
    });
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
    engineLock: engineLockKey,
    modelLock: modelLockKey,
    pitch: pitchParam,
    pitchSt: pitchStParam,
  });

  const urlStr = resolveApiUrl(`/api/tts?${params.toString()}`);
  const maxAttempts = Math.max(1, Math.min(3, styleOpts?.maxAttempts ?? 2));
  const waitRetry = (ms: number) =>
    new Promise<void>((resolve) => {
      if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
        window.setTimeout(resolve, ms);
      } else {
        setTimeout(resolve, ms);
      }
    });
  const runFetch = (async (): Promise<CachedAudioAsset> => {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (isDeviceOffline()) {
        throw new Error('Offline mode: connection lost');
      }
      try {
        // Use undefined signal on shared in-flight work if caller doesn't abort all consumers;
        // if caller passed signal and no other consumer shares, respect abort via promise race above.
        const res = await fetchWithTimeout(urlStr, 28000, signal);
        if (!res.ok || isHtmlFallbackResponse(res)) {
          if (engineLockKey === 'gemini' && (res.status === 502 || res.status === 503 || res.status === 429)) {
            throw new GeminiStreamUnavailableError(`Gemini TTS unavailable (${res.status})`);
          }
          if (res.status >= 500 && attempt < maxAttempts - 1) {
            await waitRetry(180 * (attempt + 1));
            continue;
          }
          throw new Error(isHtmlFallbackResponse(res) ? 'Neural TTS backend unavailable in static mode' : `Neural TTS HTTP ${res.status}`);
        }
        const bytes = await res.arrayBuffer();
        if (bytes.byteLength < 64) {
          throw new Error('Empty Neural TTS audio');
        }
        const contentType = (res.headers.get('content-type') || 'audio/mpeg').split(';')[0].trim();
        const engineHeader = (res.headers.get('x-tts-engine') || '').toLowerCase();
        const modelHeader = (res.headers.get('x-tts-model') || '').toLowerCase();
        const engine: TtsAudioEngine =
          engineHeader === 'gemini' || contentType.includes('wav') ? 'gemini' : 'fallback';
        const model: TtsModelLock | undefined =
          modelHeader === 'live'
            ? 'live'
            : modelHeader === 'lite'
            ? 'lite'
            : modelHeader === 'flash'
            ? 'flash'
            : undefined;
        detectedNeuralEngine = engine;

        const blob = new Blob([bytes], { type: contentType || 'audio/mpeg' });
        const url = URL.createObjectURL(blob);
        const asset: CachedAudioAsset = { url, bytes, engine, model };
        if (engine === 'gemini' || engineLockKey === 'fallback') {
          rememberNeuralAudioInMemory(key, asset);
          void saveCachedNeuralAudioEntry(key, bytes, contentType || 'audio/mpeg', engine);
        }
        return asset;
      } catch (err) {
        if (err instanceof GeminiStreamUnavailableError) {
          throw err;
        }
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted)) {
          throw err;
        }
        lastErr = err;
        if (attempt < maxAttempts - 1 && !isDeviceOffline()) {
          await waitRetry(180 * (attempt + 1));
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Neural TTS unavailable');
  })();

  inFlightNeuralFetches.set(key, runFetch);
  try {
    return await runFetch;
  } finally {
    if (inFlightNeuralFetches.get(key) === runFetch) {
      inFlightNeuralFetches.delete(key);
    }
  }
}

export async function cacheChapterAudioOffline(
  sentences: string[],
  langCode: string,
  options?: {
    persona?: VoicePersona;
    studioCategory?: StudioVoiceCategory;
    studioTone?: StudioTone;
    autoTone?: boolean;
    onProgress?: (percent: number, done: number, total: number) => void;
    signal?: AbortSignal;
  }
): Promise<{ cachedSegments: number; totalSegments: number }> {
  const persona = options?.persona || TEACHER_DEFAULT_PERSONA;
  const binding = resolveVoiceProfileBinding(
    persona,
    options?.studioCategory,
    options?.studioTone
  );
  const autoTone = options?.autoTone ?? true;
  const fixedTl = resolveFixedSpeechLangCode(langCode);
  const allTasks: Array<{ text: string; tl: string; opts: NeuralFetchStyleOptions }> = [];

  for (const s of sentences) {
    if (!isSpeakableChunk(s || '')) continue;
    const tl = fixedTl;
    const cue: AutoToneCue = autoTone ? detectAutoToneCue(s) : 'statement';
    const segs = splitProsodySegments(s, 240, tl, {
      finePunctuation: s.length > 240,
      expressive: binding.expressive ?? true,
      autoTone,
      continuous: false,
      minClauseLen: 14,
    });
    const styleOpts: NeuralFetchStyleOptions = {
      personaId: binding.personaId,
      voice: binding.neuralVoiceName,
      gender: persona.gender,
      category: binding.category,
      tone: binding.tone,
      autoTone,
      cue,
      engineLock: 'auto',
    };
    for (const seg of segs) {
      allTasks.push({ text: seg.text, tl, opts: styleOpts });
    }
  }

  const total = allTasks.length;
  if (total === 0) return { cachedSegments: 0, totalSegments: 0 };

  let cached = 0;
  let lockedOfflineEngine: 'auto' | TtsAudioEngine = 'auto';
  for (let i = 0; i < total; i++) {
    if (options?.signal?.aborted) break;
    const item = allTasks[i];
    try {
      const asset = await fetchNeuralAudioAsset(item.text, item.tl, options?.signal, {
        ...item.opts,
        engineLock: lockedOfflineEngine,
      });
      if (lockedOfflineEngine === 'auto') {
        lockedOfflineEngine = asset.engine;
      }
      cached++;
    } catch (err) {
      if (options?.signal?.aborted) break;
      if (isDeviceOffline()) break;
      // Skip failing individual segment cleanly
      void err;
    }
    options?.onProgress?.(Math.round(((i + 1) / total) * 100), cached, total);
  }

  return { cachedSegments: cached, totalSegments: total };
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

function clampPlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1.0;
  const clamped = Math.max(MIN_EFFECTIVE_SPEECH_RATE, Math.min(MAX_EFFECTIVE_SPEECH_RATE, rate));
  // Snap near-1.0 speeds to exact 1.0 so HTMLAudioElement never engages WSOLA metallic time-stretching
  return Math.abs(clamped - 1.0) < 0.008 ? 1.0 : clamped;
}

function applyAudioSpeedAndPitchLock(audio: HTMLAudioElement, playbackRate: number): number {
  const safeRate = clampPlaybackRate(playbackRate);
  applyPreservesPitch(audio);
  try {
    audio.defaultPlaybackRate = safeRate;
  } catch {
    // ignore readonly quirk
  }
  audio.playbackRate = safeRate;
  return safeRate;
}

let activeSinglePhraseAudio: HTMLAudioElement | null = null;
let activeSinglePhraseSource: AudioBufferSourceNode | null = null;
let sharedAudioContext: AudioContext | null = null;
let unlockPrimerAudio: HTMLAudioElement | null = null;
let sharedUnlockedAudio: HTMLAudioElement | null = null;
let sharedPhraseAudio: HTMLAudioElement | null = null;
let sharedPhraseAudioUnlocked = false;
let phraseGenerationId = 0;
let sharedAudioUnlocked = false;

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function primeAudioElementGesture(el: HTMLAudioElement, onSuccess?: () => void): void {
  try {
    el.muted = true;
    el.src = SILENT_WAV_DATA_URI;
    el.currentTime = 0;
    el.play()
      .then(() => {
        el.pause();
        el.muted = false;
        onSuccess?.();
      })
      .catch(() => {
        el.muted = false;
      });
  } catch {
    el.muted = false;
  }
}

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

export function unlockAudioPlayback(options?: { skipSpeechResume?: boolean }): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx) {
      if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
        ctx.resume().catch(() => {});
      }
      if (!sharedAudioUnlocked) {
        sharedAudioUnlocked = true;
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = silentBuf;
        source.connect(ctx.destination);
        source.start(0);
      }
    }
  } catch {
    // ignore Web Audio unlock failures
  }
  try {
    // Use a dedicated primer element isolated from active narrator/phrase playback so async unlock never pauses live TTS
    if (!unlockPrimerAudio) {
      unlockPrimerAudio = new Audio(SILENT_WAV_DATA_URI);
      unlockPrimerAudio.setAttribute('playsinline', '');
      primeAudioElementGesture(unlockPrimerAudio);
    } else if (unlockPrimerAudio.paused) {
      primeAudioElementGesture(unlockPrimerAudio);
    }
    if (!sharedUnlockedAudio) {
      sharedUnlockedAudio = new Audio();
      sharedUnlockedAudio.setAttribute('playsinline', '');
      applyPreservesPitch(sharedUnlockedAudio);
      primeAudioElementGesture(sharedUnlockedAudio);
    }
    if (!sharedPhraseAudio) {
      sharedPhraseAudio = new Audio();
      sharedPhraseAudio.setAttribute('playsinline', '');
      applyPreservesPitch(sharedPhraseAudio);
      primeAudioElementGesture(sharedPhraseAudio, () => {
        sharedPhraseAudioUnlocked = true;
      });
    } else if (!sharedPhraseAudioUnlocked && !activeSinglePhraseAudio) {
      primeAudioElementGesture(sharedPhraseAudio, () => {
        sharedPhraseAudioUnlocked = true;
      });
    }
  } catch {
    // ignore HTMLAudioElement unlock failure
  }
  try {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      if (!options?.skipSpeechResume && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }
  } catch {
    // ignore
  }
}

interface WebAudioProsodyOptions {
  pitchRatio?: number;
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
    await Promise.race([
      ctx.resume().catch(() => {}),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
    ]);
  }
  if ((ctx.state as string) !== 'running') {
    throw new Error('AudioContext suspended');
  }
  const decoded = await ctx.decodeAudioData(bytes.slice(0));
  if (!isStillActive()) return;

  const playBuffer = decoded;

  await new Promise<void>((resolve) => {
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = playBuffer;

    // Speed is controlled strictly by playbackRate without altering WSOLA-shifted vocal pitch
    source.playbackRate.value = clampPlaybackRate(rate);
    gain.gain.value = Math.max(0, Math.min(1, volume));
    source.connect(gain);
    gain.connect(ctx.destination);
    onTrackSource?.(source);
    prosody?.onTrackGain?.(gain);

    let lastTickWall = ctx.currentTime;
    let playedBufferSec = 0;
    const totalBufferDur = Math.max(0.1, playBuffer.duration);
    const maxExpectedDur = Math.max(0.2, totalBufferDur / MIN_EFFECTIVE_SPEECH_RATE);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(safetyTimer);
      window.clearInterval(syncTimer);
      try {
        ctx.removeEventListener?.('statechange', onStateChange);
      } catch {
        // ignore
      }
      onTrackSource?.(null);
      prosody?.onTrackGain?.(null);
      resolve();
    };

    const onStateChange = () => {
      if (!isStillActive()) {
        finish();
        return;
      }
      if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
        ctx.resume().catch(() => {});
      }
    };
    ctx.addEventListener?.('statechange', onStateChange);

    const safetyTimer = window.setTimeout(() => {
      try {
        source.stop();
      } catch {
        // ignore
      }
      finish();
    }, Math.round((maxExpectedDur + 8) * 1000));

    const syncTimer = window.setInterval(() => {
      if (!isStillActive()) {
        try {
          source.stop();
        } catch {
          // ignore
        }
        finish();
        return;
      }
      const nowWall = ctx.currentTime;
      const dt = Math.max(0, nowWall - lastTickWall);
      lastTickWall = nowWall;
      const activeSpeed = Math.max(MIN_EFFECTIVE_SPEECH_RATE, source.playbackRate.value || 1.0);
      playedBufferSec = Math.min(totalBufferDur, playedBufferSec + dt * activeSpeed);
      onProgressFraction?.(Math.min(0.999, playedBufferSec / totalBufferDur));
    }, 80);

    source.onended = finish;
    source.start(0);
  });
}



export interface AudiobookCallbacks {
  onSentenceChange: (sentenceIndex: number) => void;
  onWordChange: (wordTokenIndex: number) => void;
  onPlayStateChange: (isPlaying: boolean, reason?: 'manual' | 'complete' | 'system') => void;
  onChapterComplete: () => void | boolean | Promise<boolean>;
  onFallbackNotice?: (mode: 'offline-local' | 'neural-restored') => void;
}

export class AudiobookEngine {
  private sentences: string[] = [];
  private currentIndex = 0;
  private isPlaying = false;
  private awaitingContinuation = false;
  private speechLang = 'en-US';
  private rate = 1.0;
  private pitch = 1.0;
  private volume = 1.0;
  private voiceMode: VoiceMode = 'neural';
  private selectedVoiceURI: string | null = null;
  private persona: VoicePersona = TEACHER_DEFAULT_PERSONA;

  private studioCategory: StudioVoiceCategory = 'teacher';
  private studioTone: StudioTone = 'teacher';
  private autoTone = true;
  private lockedVoiceId: NeuralVoiceModel = TEACHER_DEFAULT_PERSONA.neuralVoiceName || 'Sulafat';
  private lockedStreamEngine: TtsAudioEngine | null = null;
  private lockedModelLock: TtsModelLock | null = null;
  private lockedSpeechVoiceURI: string | null = null;
  private lockedSpeechVoiceName: string | null = null;
  private lockedSpeechVoiceScope: string | null = null;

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
  private inOfflineLocalFallback = false;
  private neuralCooldownUntil = 0;
  private keepScreenAwake = false;
  private nativeSpeechService = new SpeechSynthesisService();
  private usingNativeSpeech = false;
  private pausedNativeSpeech = false;
  private activeSystemCharOffset = 0;
  private activeSystemSentenceIndex = -1;
  private visibilityListener: (() => void) | null = null;
  private focusListener: (() => void) | null = null;
  private onlineListener: (() => void) | null = null;
  private offlineListener: (() => void) | null = null;
  private optimizerUnsub: (() => void) | null = null;

  constructor(callbacks: AudiobookCallbacks) {
    this.callbacks = callbacks;
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.getVoices();
    }
  }

  public isAwaitingContinuation(): boolean {
    return this.awaitingContinuation;
  }

  public getKeepScreenAwake(): boolean {
    return this.keepScreenAwake;
  }

  private ensureBackgroundListeners(): void {
    if (typeof document !== 'undefined' && !this.visibilityListener) {
      this.visibilityListener = () => {
        if (!this.isPlaying && !this.awaitingContinuation) return;
        resumeBackgroundKeepAliveIfActive();
        const ctx = getOrCreateAudioContext();
        if (ctx && ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted')) {
          ctx.resume().catch(() => {});
        }
        if (this.isPlaying && this.activeAudio && this.activeAudio.paused && !this.activeAudio.ended) {
          this.activeAudio.play().catch(() => {});
        }
        if (document.visibilityState === 'visible') {
          void this.acquireWakeLock();
        } else {
          this.releaseWakeLock();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }

    if (typeof window !== 'undefined' && !this.focusListener) {
      this.focusListener = () => {
        if (!this.isPlaying && !this.awaitingContinuation) return;
        resumeBackgroundKeepAliveIfActive();
        if (this.isPlaying && this.activeAudio && this.activeAudio.paused && !this.activeAudio.ended) {
          this.activeAudio.play().catch(() => {});
        }
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void this.acquireWakeLock();
        }
      };
      window.addEventListener('focus', this.focusListener);
      window.addEventListener('pageshow', this.focusListener);
    }

    if (!this.optimizerUnsub) {
      this.optimizerUnsub = subscribeOptimizer(() => {
        if (!this.isPlaying) return;
        if (this.keepScreenAwake || getOptimizationPolicy().allowWakeLock) {
          void this.acquireWakeLock();
        } else {
          this.releaseWakeLock();
        }
      });
    }

    if (typeof window !== 'undefined' && !this.onlineListener) {
      this.onlineListener = () => {
        this.neuralCooldownUntil = 0;
        if (!this.isPlaying) return;
        if (this.inOfflineLocalFallback && this.voiceMode === 'neural') {
          this.inOfflineLocalFallback = false;
          this.callbacks.onFallbackNotice?.('neural-restored');
        }
      };
      this.offlineListener = () => {
        if (!this.isPlaying) return;
        if (this.voiceMode === 'neural') {
          this.inOfflineLocalFallback = true;
          this.callbacks.onFallbackNotice?.('offline-local');
        }
      };
      window.addEventListener('online', this.onlineListener);
      window.addEventListener('offline', this.offlineListener);
    }
  }

  private detachBackgroundListeners(): void {
    if (typeof document !== 'undefined' && this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.optimizerUnsub) {
      this.optimizerUnsub();
      this.optimizerUnsub = null;
    }
    if (typeof window !== 'undefined') {
      if (this.focusListener) {
        window.removeEventListener('focus', this.focusListener);
        window.removeEventListener('pageshow', this.focusListener);
        this.focusListener = null;
      }
      if (this.onlineListener) {
        window.removeEventListener('online', this.onlineListener);
        this.onlineListener = null;
      }
      if (this.offlineListener) {
        window.removeEventListener('offline', this.offlineListener);
        this.offlineListener = null;
      }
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
    return computeEffectiveSpeechRate(
      this.rate,
      binding.rateMultiplier,
      this.studioCategory,
      this.studioTone
    );
  }

  private getBasePitchRatio(_engine?: TtsAudioEngine): number {
    return 1.0;
  }

  private getRolePitchModulationDelta(_sentenceText: string, _sentenceIdx: number): number {
    return 0;
  }

  private getEffectiveSentencePitchRatio(
    _engine: TtsAudioEngine | undefined,
    _sentenceText: string,
    _sentenceIdx: number
  ): number {
    return 1.0;
  }

  private getInterSentencePauseMs(sentenceText: string): number {
    const binding = this.getResolvedBinding();
    const base = binding.interSentencePauseMs;
    const speedScale =
      1 /
      Math.max(
        MIN_EFFECTIVE_SPEECH_RATE,
        Math.min(MAX_EFFECTIVE_SPEECH_RATE, this.getEffectiveRate())
      );
    const trimmed = (sentenceText || '').trim();
    const cue = this.autoTone ? detectAutoToneCue(trimmed) : 'statement';
    let extra = 0;
    if (cue === 'heading') extra = 110;
    else if (cue === 'question') extra = 85;
    else if (cue === 'explanation') extra = 55;
    else if (/[:;]$/.test(trimmed)) extra = 35;
    if (binding.roleProfile === 'narrator' && trimmed.length > 140) {
      extra += 55;
    }
    return Math.max(60, Math.min(720, Math.round((base + extra) * speedScale)));
  }

  private getVoiceScopeKey(_speechLangCode?: string): string {
    const binding = this.getResolvedBinding();
    return [
      this.voiceMode,
      this.selectedVoiceURI || '',
      this.persona.id,
      binding.voiceLockKey,
      this.studioCategory,
      this.studioTone,
    ].join('::');
  }

  private resolveLockedSpeechVoice(speechLangCode: string): {
    voice: SpeechSynthesisVoice | null;
    voiceURI: string | null;
    voiceName: string | null;
  } {
    if (!isSpeechSynthesisSupported()) {
      return { voice: null, voiceURI: this.selectedVoiceURI, voiceName: null };
    }
    const scopeKey = this.getVoiceScopeKey(speechLangCode);
    const voices = window.speechSynthesis.getVoices();

    if (
      this.lockedSpeechVoiceScope === scopeKey &&
      (this.lockedSpeechVoiceURI || this.lockedSpeechVoiceName)
    ) {
      const existing =
        voices.find(
          (v) =>
            (this.lockedSpeechVoiceURI && v.voiceURI === this.lockedSpeechVoiceURI) ||
            (this.lockedSpeechVoiceName && v.name === this.lockedSpeechVoiceName)
        ) || null;
      if (existing || voices.length === 0) {
        return {
          voice: existing,
          voiceURI: this.lockedSpeechVoiceURI,
          voiceName: this.lockedSpeechVoiceName,
        };
      }
      // Zero fallback policy: locked URI vanished on device -> never substitute OS default
      return {
        voice: null,
        voiceURI: this.lockedSpeechVoiceURI,
        voiceName: this.lockedSpeechVoiceName,
      };
    }

    const picked = pickBestSpeechVoice(
      resolveSpeechLang(speechLangCode),
      this.voiceMode,
      this.selectedVoiceURI,
      this.persona,
      this.studioCategory,
      this.studioTone
    );
    this.lockedSpeechVoiceScope = scopeKey;
    this.lockedSpeechVoiceURI = picked?.voiceURI || this.selectedVoiceURI || null;
    this.lockedSpeechVoiceName = picked?.name || null;

    return {
      voice: picked,
      voiceURI: this.lockedSpeechVoiceURI,
      voiceName: this.lockedSpeechVoiceName,
    };
  }

  public getLockedVoiceId(): NeuralVoiceModel {
    return this.lockedVoiceId;
  }

  public getLockedVoiceProfileState(): {
    personaId: string;
    voiceName: string;
    neuralVoiceName: NeuralVoiceModel;
    roleProfile: RoleProfileType;
    category: StudioVoiceCategory;
    tone: StudioTone;
    lockedSpeechVoiceURI: string | null;
    lockedSpeechVoiceName: string | null;
    interSentencePauseMs: number;
    pitchModulationAmount: number;
    pitch: number;
  } {
    const binding = this.getResolvedBinding();
    return {
      personaId: binding.personaId,
      voiceName: binding.voiceName,
      neuralVoiceName: this.lockedVoiceId || binding.neuralVoiceName,
      roleProfile: binding.roleProfile,
      category: binding.category,
      tone: binding.tone,
      lockedSpeechVoiceURI: this.lockedSpeechVoiceURI,
      lockedSpeechVoiceName: this.lockedSpeechVoiceName,
      interSentencePauseMs: binding.interSentencePauseMs,
      pitchModulationAmount: binding.pitchModulationAmount,
      pitch: this.pitch,
    };
  }

  public setQueue(sentences: string[], speechLang: string, startIndex = 0): void {
    const targetStart = Math.max(0, Math.min(startIndex, Math.max(0, sentences.length - 1)));
    const isSameQueue =
      this.speechLang === speechLang &&
      this.currentIndex === targetStart &&
      sentences.length === this.sentences.length &&
      sentences.every((s, idx) => s === this.sentences[idx]);
    if (isSameQueue && (this.isPlaying || this.awaitingContinuation)) {
      return;
    }

    const wasPlaying = this.isPlaying || this.awaitingContinuation;
    this.stopInternal(false, wasPlaying);
    this.sentences = sentences;
    this.speechLang = speechLang;
    this.currentIndex = targetStart;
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
    lockedVoiceId?: NeuralVoiceModel;
    keepScreenAwake?: boolean;
    suppressAutoRestart?: boolean;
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
    const prevLockedVoice = this.lockedVoiceId;

    if (typeof opts.keepScreenAwake === 'boolean') {
      this.keepScreenAwake = opts.keepScreenAwake;
      if (this.isPlaying) {
        if (this.keepScreenAwake || getOptimizationPolicy().allowWakeLock) {
          void this.acquireWakeLock();
        } else {
          this.releaseWakeLock();
        }
      }
    }

    if (typeof opts.rate === 'number') this.rate = opts.rate;
    this.pitch = 1.0;
    if (typeof opts.volume === 'number') this.volume = opts.volume;
    if (opts.speechLang) this.speechLang = opts.speechLang;
    if (opts.voiceMode) this.voiceMode = opts.voiceMode;
    if (opts.voiceURI !== undefined) this.selectedVoiceURI = opts.voiceURI;
    if (opts.persona) this.persona = opts.persona;
    if (opts.studioCategory) this.studioCategory = opts.studioCategory;
    if (opts.studioTone) this.studioTone = opts.studioTone;
    if (typeof opts.autoTone === 'boolean') this.autoTone = opts.autoTone;
    if (opts.lockedVoiceId) {
      this.lockedVoiceId = opts.lockedVoiceId;
    } else if (opts.persona || opts.studioCategory || opts.studioTone) {
      this.lockedVoiceId = resolveVoiceProfileBinding(
        this.persona,
        this.studioCategory,
        this.studioTone
      ).neuralVoiceName;
    }

    const liveRate = clampPlaybackRate(this.getEffectiveRate() * this.activeAssetRateScale);
    const voiceIdentityUnchanged =
      prevMode === this.voiceMode &&
      prevUri === this.selectedVoiceURI &&
      prevPersona === this.persona.id &&
      prevCategory === this.studioCategory &&
      prevTone === this.studioTone &&
      prevAutoTone === this.autoTone &&
      prevLockedVoice === this.lockedVoiceId;

    if (!voiceIdentityUnchanged) {
      this.lockedStreamEngine = null;
      this.lockedModelLock = null;
      this.lockedSpeechVoiceURI = null;
      this.lockedSpeechVoiceName = null;
      this.lockedSpeechVoiceScope = null;
    }

    // Smoothly ramp Web Audio speed & gain live without restarting the current sentence
    if (this.activeBufferSource) {
      try {
        const ctx = getOrCreateAudioContext();
        if (ctx && typeof this.activeBufferSource.playbackRate.setTargetAtTime === 'function') {
          this.activeBufferSource.playbackRate.setTargetAtTime(liveRate, ctx.currentTime, 0.035);
        } else {
          this.activeBufferSource.playbackRate.value = liveRate;
        }
      } catch {
        // ignore
      }
      if (this.activeGainNode) {
        this.activeGainNode.gain.value = Math.max(0, Math.min(1, this.volume));
      }
      if (voiceIdentityUnchanged) {
        return;
      }
    }

    if (this.activeAudio) {
      this.activeAudio.volume = Math.max(0, Math.min(1, this.volume));
      applyAudioSpeedAndPitchLock(this.activeAudio, liveRate);

      if (voiceIdentityUnchanged) {
        return;
      }
    }

    // If waiting cleanly in the natural inter-sentence pause timer, apply new rate/volume to the next sentence
    if (this.pauseTimer !== null && voiceIdentityUnchanged) {
      return;
    }

    const changed =
      prevRate !== this.rate ||
      prevVol !== this.volume ||
      !voiceIdentityUnchanged;

    if (changed) {
      this.pausedNativeSpeech = false;
      if (this.isPlaying && !opts.suppressAutoRestart) {
        if (
          this.usingNativeSpeech &&
          voiceIdentityUnchanged &&
          this.activeSystemSentenceIndex === this.currentIndex
        ) {
          this.generationId++;
          const activeGen = this.generationId;
          const curText = this.sentences[this.currentIndex] || '';
          this.nativeSpeechService.stop();
          this.speakSystemSentence(
            curText,
            resolveFixedSpeechLangCode(this.speechLang),
            activeGen,
            this.activeSystemCharOffset
          );
        } else {
          this.play(this.currentIndex);
        }
      }
    }
  }

  private resolveWordBoundaryOffset(text: string, charOffset: number): number {
    if (!text || charOffset <= 0) return 0;
    const clamped = Math.max(0, Math.min(charOffset, text.length));
    const tokens = tokenizeSentenceWords(text).filter((t) => t.isWord);
    if (tokens.length === 0) return clamped;
    const currentWord = tokens.find((t) => t.end > clamped);
    if (!currentWord) return text.length;
    return currentWord.start;
  }

  public play(fromIndex?: number): void {
    if (typeof window === 'undefined') return;
    if (this.sentences.length === 0) return;

    if (
      this.pausedNativeSpeech &&
      (fromIndex === undefined || fromIndex === this.currentIndex) &&
      this.nativeSpeechService.isPaused()
    ) {
      this.resume();
      return;
    }

    unlockAudioPlayback();
    setBackgroundAudioKeepAlive('narration', true);
    resumeBackgroundKeepAliveIfActive();
    this.ensureBackgroundListeners();
    if (!this.reusableAudio) {
      this.reusableAudio = sharedUnlockedAudio || new Audio();
      applyPreservesPitch(this.reusableAudio);
    }

    if (typeof fromIndex === 'number') {
      this.currentIndex = Math.max(0, Math.min(fromIndex, this.sentences.length - 1));
    }

    this.generationId++;
    this.awaitingContinuation = false;
    this.pausedNativeSpeech = false;
    this.usingNativeSpeech = false;
    this.consecutiveSystemFailures = 0;
    const activeGen = this.generationId;

    this.cleanupActivePlayback();
    this.clearTimers();

    this.isPlaying = true;
    this.callbacks.onPlayStateChange(true, 'manual');
    this.acquireWakeLock();
    this.startDesktopHeartbeat();
    this.speakCurrentSentence(activeGen);
  }

  public pause(): void {
    this.awaitingContinuation = false;
    if (this.isPlaying && this.usingNativeSpeech && this.nativeSpeechService.isPlaying()) {
      this.clearTimers();
      this.releaseWakeLock();
      setBackgroundAudioKeepAlive('narration', false);
      this.isPlaying = false;
      this.pausedNativeSpeech = this.nativeSpeechService.pause();
      this.callbacks.onPlayStateChange(false, 'manual');
      return;
    }
    this.pausedNativeSpeech = false;
    this.usingNativeSpeech = false;
    this.stopInternal(true, false, 'manual');
  }

  public resume(): void {
    if (typeof window === 'undefined') return;
    if (this.isPlaying || this.sentences.length === 0) return;

    if (this.pausedNativeSpeech && this.nativeSpeechService.isPaused()) {
      unlockAudioPlayback({ skipSpeechResume: true });
      setBackgroundAudioKeepAlive('narration', true);
      resumeBackgroundKeepAliveIfActive();
      this.ensureBackgroundListeners();
      this.pausedNativeSpeech = false;
      this.isPlaying = true;
      this.callbacks.onPlayStateChange(true, 'manual');
      this.acquireWakeLock();
      this.nativeSpeechService.resume();
      return;
    }

    this.play(this.currentIndex);
  }

  public stop(): void {
    this.awaitingContinuation = false;
    this.pausedNativeSpeech = false;
    this.usingNativeSpeech = false;
    this.lockedStreamEngine = null;
    this.lockedModelLock = null;
    this.stopInternal(true, false, 'manual');
    this.currentIndex = 0;
    this.callbacks.onSentenceChange(0);
    this.callbacks.onWordChange(-1);
  }

  public togglePlay(): void {
    if (this.isPlaying) {
      unlockAudioPlayback();
      this.pause();
    } else {
      unlockAudioPlayback({ skipSpeechResume: this.pausedNativeSpeech });
      this.resume();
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
    this.awaitingContinuation = false;
    this.detachBackgroundListeners();
    this.stopInternal(false);
    setBackgroundAudioKeepAlive('narration', false);
  }

  private cleanupActivePlayback(): void {
    this.neuralAbortController?.abort();
    this.neuralAbortController = null;
    this.pausedNativeSpeech = false;
    this.usingNativeSpeech = false;
    this.activeSystemCharOffset = 0;
    this.activeSystemSentenceIndex = -1;
    this.nativeSpeechService.stop();
    if (this.activeAudio) {
      try {
        this.activeAudio.onplay = null;
        this.activeAudio.onloadedmetadata = null;
        this.activeAudio.onended = null;
        this.activeAudio.onerror = null;
        this.activeAudio.onpause = null;
        this.activeAudio.onstalled = null;
        this.activeAudio.onwaiting = null;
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
  }

  private stopInternal(
    notifyPlayState: boolean,
    keepAliveDuringTransition = false,
    reason: 'manual' | 'complete' | 'system' = 'manual'
  ): void {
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
      this.callbacks.onPlayStateChange(false, reason);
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
      this.callbacks.onWordChange(-1);
      // Keep narration background keep-alive active while async next-page/chapter handler loads
      this.awaitingContinuation = true;
      setBackgroundAudioKeepAlive('narration', true);
      const result = this.callbacks.onChapterComplete();
      if (result && typeof (result as Promise<boolean>).then === 'function') {
        void (result as Promise<boolean>)
          .then((continued) => {
            if (activeGen !== this.generationId || !this.awaitingContinuation) return;
            if (!continued && !this.isPlaying) {
              this.awaitingContinuation = false;
              this.releaseWakeLock();
              setBackgroundAudioKeepAlive('narration', false);
              this.callbacks.onPlayStateChange(false, 'complete');
            }
          })
          .catch(() => {
            if (activeGen !== this.generationId || !this.awaitingContinuation) return;
            if (!this.isPlaying) {
              this.awaitingContinuation = false;
              this.releaseWakeLock();
              setBackgroundAudioKeepAlive('narration', false);
              this.callbacks.onPlayStateChange(false, 'complete');
            }
          });
      } else if (!this.isPlaying && result !== true) {
        this.awaitingContinuation = false;
        this.releaseWakeLock();
        setBackgroundAudioKeepAlive('narration', false);
        this.callbacks.onPlayStateChange(false, 'complete');
      }
      return;
    }

    const text = this.sentences[this.currentIndex];
    this.callbacks.onSentenceChange(this.currentIndex);

    const fixedLang = resolveFixedSpeechLangCode(this.speechLang);
    const isCoolingDownOnline =
      !isDeviceOffline() && this.neuralCooldownUntil > 0 && Date.now() < this.neuralCooldownUntil;
    const useNaturalCloud = this.voiceMode === 'neural' && !isCoolingDownOnline;
    if (useNaturalCloud) {
      this.speakNeuralSentence(text, fixedLang, activeGen)
        .then(() => {
          this.neuralCooldownUntil = 0;
          if (this.inOfflineLocalFallback && !isDeviceOffline()) {
            this.inOfflineLocalFallback = false;
            this.callbacks.onFallbackNotice?.('neural-restored');
          }
        })
        .catch(() => {
          if (!this.isPlaying || activeGen !== this.generationId) return;
          // Never break playback on offline state OR transient online server/cellular/screen-off blips:
          // hand off cleanly to local device/paced reading and auto-recover neural after cooldown.
          if (isDeviceOffline()) {
            if (!this.inOfflineLocalFallback) {
              this.inOfflineLocalFallback = true;
              this.callbacks.onFallbackNotice?.('offline-local');
            }
          } else {
            this.neuralCooldownUntil = Date.now() + 25000;
            if (!this.inOfflineLocalFallback) {
              this.inOfflineLocalFallback = true;
              this.callbacks.onFallbackNotice?.('offline-local');
            }
          }
          this.speakSystemSentence(text, fixedLang, activeGen);
        });
      return;
    }

    if (!isDeviceOffline() && isCoolingDownOnline && Date.now() >= this.neuralCooldownUntil) {
      this.neuralCooldownUntil = 0;
    }
    this.speakSystemSentence(text, fixedLang, activeGen);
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

    const assetRateScale = 1.0;
    this.activeAssetRateScale = assetRateScale;
    const playbackRate = clampPlaybackRate(
      effectiveRate * assetRateScale * (segmentProsody?.rateFactor ?? 1.0)
    );
    const targetAudioUrl = asset.url;

    if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
      return;
    }

    try {
      await new Promise<void>((resolve, reject) => {
        const audio = this.reusableAudio || sharedUnlockedAudio || new Audio();
        this.reusableAudio = audio;
        this.activeAudio = audio;
        audio.onplay = null;
        audio.onloadedmetadata = null;
        audio.onended = null;
        audio.onerror = null;
        audio.onpause = null;
        audio.onstalled = null;
        audio.onwaiting = null;
        if (!audio.paused && !audio.ended) {
          audio.pause();
        }
        audio.src = targetAudioUrl;
        audio.muted = false;
        audio.volume = Math.max(0, Math.min(1, this.volume));
        applyAudioSpeedAndPitchLock(audio, playbackRate);
        const reapplyRate = () => {
          const latestRate = clampPlaybackRate(
            this.getEffectiveRate() * this.activeAssetRateScale * (segmentProsody?.rateFactor ?? 1.0)
          );
          applyAudioSpeedAndPitchLock(audio, latestRate);
        };
        audio.onloadedmetadata = reapplyRate;
        audio.oncanplay = reapplyRate;
        audio.onplaying = reapplyRate;

        const clearSyncTimer = () => {
          if (this.wordFallbackTimer !== null) {
            window.clearInterval(this.wordFallbackTimer);
            this.wordFallbackTimer = null;
          }
        };

        let settled = false;
        let hasStarted = false;
        let lastTime = 0;
        let lastProgressAt = Date.now();
        let nudgedRecovery = false;

        const failAudio = (reason: string) => {
          if (settled) return;
          settled = true;
          audio.oncanplay = null;
          audio.onplaying = null;
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(new Error(reason));
        };

        const estSegSeconds = segmentProsody
          ? estimateSentenceSeconds(segmentProsody.text, playbackRate)
          : 12;
        const safetyTimeoutMs = Math.max(45000, Math.round(estSegSeconds * 1000) + 35000);
        const safetyTimer = window.setTimeout(() => {
          failAudio('Audio element start/play timeout');
        }, safetyTimeoutMs);

        audio.onplay = () => {
          hasStarted = true;
          lastProgressAt = Date.now();
          const latestRate = clampPlaybackRate(
            this.getEffectiveRate() * this.activeAssetRateScale * (segmentProsody?.rateFactor ?? 1.0)
          );
          applyAudioSpeedAndPitchLock(audio, latestRate);
          resumeBackgroundKeepAliveIfActive();
          clearSyncTimer();
          this.wordFallbackTimer = window.setInterval(() => {
            if (!this.isPlaying || activeGen !== this.generationId) {
              clearSyncTimer();
              return;
            }
            const cur = audio.currentTime || 0;
            const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
            const stallThresholdMs = isHidden ? 16000 : 8000;
            if (Math.abs(cur - lastTime) > 0.01) {
              lastTime = cur;
              lastProgressAt = Date.now();
              nudgedRecovery = false;
            } else if (
              Date.now() - lastProgressAt > stallThresholdMs &&
              !audio.ended &&
              (audio.paused || !isHidden)
            ) {
              if (!nudgedRecovery) {
                nudgedRecovery = true;
                lastProgressAt = Date.now();
                audio.play().catch(() => {});
              } else {
                failAudio('Audio element stalled in background');
                return;
              }
            }
            const dur = audio.duration;
            if (dur && Number.isFinite(dur) && dur > 0) {
              onWordFrac(Math.min(0.999, cur / dur));
            }
          }, getOptimizationPolicy().wordFallbackIntervalMs);
        };

        // Guard against OS transient pause during screen lock or app switch: resume aggressively
        audio.onpause = () => {
          if (
            settled ||
            audio.ended ||
            !this.isPlaying ||
            activeGen !== this.generationId
          ) {
            return;
          }
          resumeBackgroundKeepAliveIfActive();
          if (hasStarted) {
            audio.play().catch(() => {
              [90, 320].forEach((retryDelay) => {
                window.setTimeout(() => {
                  if (
                    !settled &&
                    !audio.ended &&
                    audio.paused &&
                    this.isPlaying &&
                    activeGen === this.generationId
                  ) {
                    resumeBackgroundKeepAliveIfActive();
                    audio.play().catch(() => {});
                  }
                }, retryDelay);
              });
            });
          }
        };

        audio.onstalled = () => {
          if (!settled && this.isPlaying && activeGen === this.generationId) {
            resumeBackgroundKeepAliveIfActive();
          }
        };

        audio.onwaiting = () => {
          if (!settled && this.isPlaying && activeGen === this.generationId) {
            resumeBackgroundKeepAliveIfActive();
          }
        };

        audio.onended = () => {
          if (settled) return;
          settled = true;
          audio.onpause = null;
          audio.onstalled = null;
          audio.onwaiting = null;
          audio.onended = null;
          audio.onerror = null;
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          resolve();
        };

        audio.onerror = () => {
          failAudio('Audio element playback failed');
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
      // Fallback transparently to unlocked Web AudioContext decoding at natural 1.0 pitch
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
          pitchRatio: 1.0,
          contour: 'statement',
          dynamicPitchContour: false,
          clauseIndex,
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
    const tl = resolveFixedSpeechLangCode(langCode);
    const binding = this.getResolvedBinding();
    const lockedVoice = this.lockedVoiceId || binding.neuralVoiceName;
    const streamEngineLock: 'auto' | TtsAudioEngine = this.lockedStreamEngine || 'auto';
    const sentencePitch = this.getEffectiveSentencePitchRatio(
      this.lockedStreamEngine || 'fallback',
      text,
      this.currentIndex
    );
    const autoTone = this.autoTone;
    const sentenceCue: AutoToneCue = autoTone ? detectAutoToneCue(text) : 'statement';
    const makeStyleOpts = (
      overrideEngine?: 'auto' | TtsAudioEngine,
      overrideModel?: 'auto' | TtsModelLock,
      overrideCue?: AutoToneCue
    ): NeuralFetchStyleOptions => {
      const effectiveEngine = overrideEngine || this.lockedStreamEngine || 'auto';
      const effectiveModel =
        overrideModel !== undefined
          ? overrideModel
          : effectiveEngine === 'gemini' && this.lockedModelLock
          ? this.lockedModelLock
          : 'auto';
      return {
        personaId: binding.personaId,
        voice: lockedVoice,
        gender: this.persona.gender,
        category: binding.category,
        tone: binding.tone,
        autoTone,
        cue: overrideCue ?? sentenceCue,
        engineLock: effectiveEngine,
        modelLock: effectiveModel,
        pitch: Number(sentencePitch.toFixed(2)),
        pitchSt: formatSsmlPitchAttribute(sentencePitch),
      };
    };

    const segments = splitProsodySegments(text, 240, tl, {
      finePunctuation: text.length > 240,
      expressive: binding.expressive ?? true,
      autoTone,
      continuous: false,
      minClauseLen: 14,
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
    const totalChunkChars = Math.max(
      1,
      segments.reduce((sum, seg) => sum + seg.text.length, 0)
    );
    let consumedChars = 0;

    for (let cIdx = 0; cIdx < segments.length; cIdx++) {
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        return;
      }

      const segment = segments[cIdx];
      let asset: CachedAudioAsset;
      try {
        asset = await fetchNeuralAudioAsset(segment.text, tl, controller.signal, makeStyleOpts());
      } catch (err) {
        if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
          return;
        }
        if (isDeviceOffline()) {
          const remainingText = segments
            .slice(cIdx)
            .map((s) => s.text)
            .join(' ');
          if (!this.inOfflineLocalFallback) {
            this.inOfflineLocalFallback = true;
            this.callbacks.onFallbackNotice?.('offline-local');
          }
          this.speakSystemSentence(remainingText || text, tl, activeGen);
          return;
        }
        // Keep the exact chosen Gemini speaker by unlocking modelLock to 'auto' (allowing Gemini Live)
        // before ever falling back to single-voice fallback.
        if (
          err instanceof GeminiStreamUnavailableError ||
          this.lockedStreamEngine === 'gemini'
        ) {
          if (this.lockedModelLock && this.lockedModelLock !== 'live') {
            this.lockedModelLock = null;
            try {
              asset = await fetchNeuralAudioAsset(
                segment.text,
                tl,
                controller.signal,
                makeStyleOpts('gemini', 'auto')
              );
            } catch (geminiAutoErr) {
              if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
                return;
              }
              void geminiAutoErr;
              this.lockedStreamEngine = 'fallback';
              this.lockedModelLock = null;
              asset = await fetchNeuralAudioAsset(
                segment.text,
                tl,
                controller.signal,
                makeStyleOpts('fallback')
              );
            }
          } else {
            this.lockedStreamEngine = 'fallback';
            this.lockedModelLock = null;
            asset = await fetchNeuralAudioAsset(
              segment.text,
              tl,
              controller.signal,
              makeStyleOpts('fallback')
            );
          }
        } else {
          // One fast resilience retry for transient cloud hiccups while online, then single fallback attempt before device/paced speech
          await new Promise((r) => window.setTimeout(r, 220));
          if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
            return;
          }
          try {
            asset = await fetchNeuralAudioAsset(segment.text, tl, controller.signal, {
              ...makeStyleOpts(),
              maxAttempts: 1,
            });
          } catch (retryErr) {
            if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
              return;
            }
            void retryErr;
            this.lockedStreamEngine = 'fallback';
            this.lockedModelLock = null;
            asset = await fetchNeuralAudioAsset(segment.text, tl, controller.signal, {
              ...makeStyleOpts('fallback'),
              maxAttempts: 1,
            });
          }
        }
      }
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        return;
      }

      // Lock the TTS engine & Gemini model strictly for the entire active stream
      if (!this.lockedStreamEngine) {
        this.lockedStreamEngine = asset.engine;
      }
      if (asset.engine === 'gemini' && !this.lockedModelLock && asset.model) {
        this.lockedModelLock = asset.model;
      }
      if (asset.engine === 'gemini' && asset.model) {
        this.lockedModelLock = asset.model;
      }

      // Sequential lookahead prefetch AFTER active chunk resolves so playback flows with zero inter-sentence pause/stall
      if (cIdx + 1 < segments.length) {
        const nextSeg = segments[cIdx + 1];
        const nextSegCue = autoTone ? detectAutoToneCue(nextSeg.text) : 'statement';
        fetchNeuralAudioAsset(
          nextSeg.text,
          tl,
          controller.signal,
          makeStyleOpts(undefined, undefined, nextSegCue)
        ).catch(() => {});
      } else {
        let nextSentenceIdx = this.currentIndex + 1;
        while (
          nextSentenceIdx < this.sentences.length &&
          !isSpeakableChunk(this.sentences[nextSentenceIdx] || '')
        ) {
          nextSentenceIdx++;
        }
        const nextSentenceText = this.sentences[nextSentenceIdx];
        if (nextSentenceText) {
          const nextFirstSeg = splitProsodySegments(nextSentenceText, 240, tl, {
            finePunctuation: nextSentenceText.length > 240,
            expressive: binding.expressive ?? true,
            autoTone,
            continuous: false,
            minClauseLen: 14,
          })[0];
          const nextCue = autoTone ? detectAutoToneCue(nextSentenceText) : 'statement';
          const prefetchOpts = makeStyleOpts(undefined, undefined, nextCue);
          if (nextFirstSeg) {
            fetchNeuralAudioAsset(nextFirstSeg.text, tl, undefined, prefetchOpts).catch(() => {});
          }
          if (!isDeviceOffline() && getOptimizationPolicy().allowOverlayPrefetch) {
            let secondIdx = nextSentenceIdx + 1;
            while (
              secondIdx < this.sentences.length &&
              !isSpeakableChunk(this.sentences[secondIdx] || '')
            ) {
              secondIdx++;
            }
            const secondText = this.sentences[secondIdx];
            if (secondText) {
              const secondSeg = splitProsodySegments(secondText, 240, tl, {
                finePunctuation: secondText.length > 240,
                expressive: binding.expressive ?? true,
                autoTone,
                continuous: false,
                minClauseLen: 14,
              })[0];
              if (secondSeg) {
                const secondCue = autoTone ? detectAutoToneCue(secondText) : 'statement';
                fetchNeuralAudioAsset(
                  secondSeg.text,
                  tl,
                  undefined,
                  makeStyleOpts(undefined, undefined, secondCue)
                ).catch(() => {});
              }
            }
          }
        }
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

      const playChunk = () =>
        this.playChunkAsset(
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

      try {
        await playChunk();
      } catch (playErr) {
        if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
          return;
        }
        unlockAudioPlayback();
        await new Promise((r) => window.setTimeout(r, 180));
        if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
          return;
        }
        try {
          await playChunk();
        } catch {
          void playErr;
          throw playErr;
        }
      }

      if (
        cIdx + 1 < segments.length &&
        segment.pauseAfterMs > 0 &&
        this.isPlaying &&
        activeGen === this.generationId &&
        !controller.signal.aborted
      ) {
        const clausePauseMs = Math.max(
          45,
          Math.min(480, Math.round(segment.pauseAfterMs / Math.max(MIN_EFFECTIVE_SPEECH_RATE, this.getEffectiveRate())))
        );
        await new Promise<void>((resolve) => {
          const onAbort = () => {
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(() => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve();
          }, clausePauseMs);
          controller.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
    }

    if (!this.isPlaying || activeGen !== this.generationId) return;
    this.callbacks.onWordChange(-1);
    const hasNextSentence = this.currentIndex < this.sentences.length - 1;
    const pauseMs = hasNextSentence ? this.getInterSentencePauseMs(text) : 0;
    this.scheduleAdvance(pauseMs, activeGen);
  }

  private speakSystemSentence(
    text: string,
    langCode: string,
    activeGen: number,
    startCharOffset = 0
  ): void {
    if (!this.isPlaying || activeGen !== this.generationId) return;
    if (!isSpeechSynthesisSupported()) {
      // Keep paced reading continuity until user stops manually even in headless/no-TTS environments
      const estMs = Math.round(estimateSentenceSeconds(text, this.getEffectiveRate()) * 1000);
      this.scheduleAdvance(estMs, activeGen);
      return;
    }

    const safeStart = Math.max(0, Math.min(startCharOffset, Math.max(0, text.length - 1)));
    const spokenText = safeStart > 0 ? text.slice(safeStart) : text;
    if (!spokenText.trim()) {
      this.scheduleAdvance(0, activeGen);
      return;
    }

    const effectiveLangCode = resolveFixedSpeechLangCode(langCode);
    const effectiveRate = this.getEffectiveRate();
    const lockedSpeech = this.resolveLockedSpeechVoice(effectiveLangCode);
    if (!lockedSpeech.voice) {
      // Never break reading/listening even on devices lacking pre-installed non-robotic system voices:
      // continue smoothly with timed pacing so pages & chapters advance uninterrupted until manually stopped.
      const estMs = Math.max(
        1100,
        Math.round(estimateSentenceSeconds(spokenText, effectiveRate) * 1000)
      );
      this.consecutiveSystemFailures = 0;
      this.scheduleAdvance(estMs, activeGen);
      return;
    }
    const systemPitch = 1.0;
    const tokens = tokenizeSentenceWords(text);
    const wordTokens = tokens
      .map((t, idx) => ({ ...t, tokenIdx: idx }))
      .filter((t) => t.isWord);
    const startWordTokenPos = Math.max(
      0,
      wordTokens.findIndex((wt) => wt.end > safeStart)
    );

    const clearWordFallback = () => {
      if (this.wordFallbackTimer !== null) {
        window.clearInterval(this.wordFallbackTimer);
        this.wordFallbackTimer = null;
      }
    };

    const startedAt = Date.now();
    let boundarySeen = false;
    let chunkFallbackTimerArm: number | null = null;

    this.usingNativeSpeech = true;
    this.pausedNativeSpeech = false;
    this.activeSystemSentenceIndex = this.currentIndex;
    this.activeSystemCharOffset = safeStart;

    this.nativeSpeechService.setCallbacks({
      onChunkStart: (_chunkIdx, _totalChunks, chunkText) => {
        if (activeGen !== this.generationId || !this.isPlaying) return;
        this.consecutiveSystemFailures = 0;
        boundarySeen = false;
        clearWordFallback();
        if (chunkFallbackTimerArm !== null) {
          window.clearTimeout(chunkFallbackTimerArm);
          chunkFallbackTimerArm = null;
        }
        if (wordTokens.length > 0) {
          chunkFallbackTimerArm = window.setTimeout(() => {
            chunkFallbackTimerArm = null;
            if (boundarySeen || !this.isPlaying || activeGen !== this.generationId) return;
            const remainingWords = Math.max(1, wordTokens.length - startWordTokenPos);
            const estMs = Math.max(400, (chunkText.length / (13.0 * effectiveRate)) * 1000);
            const approxCount = Math.max(1, Math.min(remainingWords, chunkText.split(/\s+/).length));
            const stepMs = Math.max(70, estMs / approxCount);
            let step = startWordTokenPos;
            this.callbacks.onWordChange(wordTokens[step].tokenIdx);
            this.wordFallbackTimer = window.setInterval(() => {
              if (boundarySeen || !this.isPlaying || activeGen !== this.generationId) {
                clearWordFallback();
                return;
              }
              step++;
              if (step < wordTokens.length) {
                this.callbacks.onWordChange(wordTokens[step].tokenIdx);
              } else {
                clearWordFallback();
              }
            }, stepMs);
          }, 220);
        }
      },
      onBoundary: (event) => {
        if (activeGen !== this.generationId || !this.isPlaying) return;
        boundarySeen = true;
        clearWordFallback();
        const absCharIndex = safeStart + (event.overallCharIndex || 0);
        this.activeSystemCharOffset = absCharIndex;
        if (wordTokens.length === 0) return;
        const byOffset = wordTokens.find((wt) => wt.end > absCharIndex);
        const byRatio =
          wordTokens[
            Math.min(
              wordTokens.length - 1,
              startWordTokenPos +
                Math.floor(
                  (event.charIndex / Math.max(1, event.chunkText.length)) *
                    Math.max(1, wordTokens.length - startWordTokenPos)
                )
            )
          ];
        const target = byOffset || byRatio;
        if (target) {
          this.callbacks.onWordChange(target.tokenIdx);
        }
      },
      onEnd: () => {
        clearWordFallback();
        if (chunkFallbackTimerArm !== null) {
          window.clearTimeout(chunkFallbackTimerArm);
          chunkFallbackTimerArm = null;
        }
        if (activeGen !== this.generationId || !this.isPlaying) return;
        this.usingNativeSpeech = false;
        this.pausedNativeSpeech = false;
        this.activeSystemCharOffset = 0;
        this.activeSystemSentenceIndex = -1;
        this.consecutiveSystemFailures = 0;
        this.callbacks.onWordChange(-1);
        const hasNextSentence = this.currentIndex < this.sentences.length - 1;
        const pauseMs = hasNextSentence ? this.getInterSentencePauseMs(text) : 0;
        this.scheduleAdvance(pauseMs, activeGen);
      },
      onError: () => {
        clearWordFallback();
        if (chunkFallbackTimerArm !== null) {
          window.clearTimeout(chunkFallbackTimerArm);
          chunkFallbackTimerArm = null;
        }
        if (activeGen !== this.generationId || !this.isPlaying) return;
        this.usingNativeSpeech = false;
        this.pausedNativeSpeech = false;
        const elapsed = Date.now() - startedAt;
        if (elapsed < 150) {
          this.consecutiveSystemFailures++;
          if (this.consecutiveSystemFailures >= 3) {
            const pacedDelay = Math.max(
              1400,
              Math.round(estimateSentenceSeconds(spokenText, effectiveRate) * 1000)
            );
            this.scheduleAdvance(pacedDelay, activeGen);
            return;
          }
        }
        this.scheduleAdvance(0, activeGen);
      },
    });

    void this.nativeSpeechService.speak(spokenText, {
      lang: effectiveLangCode,
      rate: this.rate,
      pitch: systemPitch,
      volume: this.volume,
      voiceMode: this.voiceMode,
      voice: lockedSpeech.voice ?? undefined,
      voiceURI: lockedSpeech.voiceURI ?? this.selectedVoiceURI,
      persona: this.persona,
      studioCategory: this.studioCategory,
      studioTone: this.studioTone,
      autoTone: this.autoTone,
      finePunctuation: true,
    });
  }

  private startDesktopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      if (
        !this.isPlaying ||
        this.usingNativeSpeech ||
        !isSpeechSynthesisSupported()
      ) {
        return;
      }
      const synth = window.speechSynthesis;
      if (synth.paused) {
        try {
          synth.resume();
        } catch {
          // ignore
        }
      }
    }, 9500);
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
      const policy = getOptimizationPolicy();
      const shouldKeepAwake = this.keepScreenAwake || policy.allowWakeLock;
      if (!shouldKeepAwake) {
        this.releaseWakeLock();
        return;
      }
      if (
        typeof navigator !== 'undefined' &&
        'wakeLock' in navigator &&
        !this.wakeLockSentinel &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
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
  rate = 1.0,
  voiceMode: VoiceMode = 'neural',
  options?: {
    pitch?: number;
    volume?: number;
    voiceURI?: string | null;
    persona?: VoicePersona;
    studioCategory?: StudioVoiceCategory;
    studioTone?: StudioTone;
    autoTone?: boolean;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (error: Error) => void;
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
  const targetPitch = 1.0;
  const studioCategory: StudioVoiceCategory = binding.category;
  const studioTone: StudioTone = binding.tone;
  const autoTone = options?.autoTone ?? true;
  const phraseCue: AutoToneCue = autoTone ? detectAutoToneCue(trimmed) : 'statement';

  const effectiveRate = computeEffectiveSpeechRate(
    rate,
    binding.rateMultiplier,
    studioCategory,
    studioTone
  );
  const effectiveLangCode = resolveFixedSpeechLangCode(langCode);
  const styleOpts: NeuralFetchStyleOptions = {
    personaId: binding.personaId,
    voice: binding.neuralVoiceName,
    gender: persona.gender,
    category: studioCategory,
    tone: studioTone,
    autoTone,
    cue: phraseCue,
    engineLock: 'auto',
    pitch: 1.0,
    pitchSt: '0st',
  };

  if (voiceMode === 'neural') {
    const tl = effectiveLangCode;
    const segments = splitProsodySegments(trimmed, 220, tl, {
      finePunctuation: trimmed.length > 220,
      expressive: binding.expressive ?? true,
      autoTone,
      continuous: false,
      minClauseLen: 14,
    });
    if (segments.length === 0) {
      options?.onEnd?.();
      return;
    }
    let startedAnySegment = false;
    let notifiedStart = false;
    const notifyStarted = () => {
      if (!notifiedStart && activePhraseGen === phraseGenerationId) {
        notifiedStart = true;
        options?.onStart?.();
      }
    };
    try {
      let phraseEngineLock: 'auto' | TtsAudioEngine = 'auto';
      for (let i = 0; i < segments.length; i++) {
        if (activePhraseGen !== phraseGenerationId) {
          options?.onEnd?.();
          return;
        }
        const segment = segments[i];
        const asset = await fetchNeuralAudioAsset(segment.text, tl, undefined, {
          ...styleOpts,
          engineLock: phraseEngineLock,
        });
        if (phraseEngineLock === 'auto') {
          phraseEngineLock = asset.engine;
        }
        if (activePhraseGen !== phraseGenerationId) {
          options?.onEnd?.();
          return;
        }
        if (i + 1 < segments.length) {
          fetchNeuralAudioAsset(segments[i + 1].text, tl, undefined, {
            ...styleOpts,
            engineLock: phraseEngineLock,
          }).catch(() => {});
        }

        const assetRateScale = 1.0;
        const playbackRate = clampPlaybackRate(effectiveRate * assetRateScale);
        const safeTargetPitch = targetPitch;
        const phraseUrl = asset.url;
        if (activePhraseGen !== phraseGenerationId) {
          options?.onEnd?.();
          return;
        }

        startedAnySegment = true;
        try {
          await new Promise<void>((resolve, reject) => {
            const audio = sharedPhraseAudio || new Audio();
            sharedPhraseAudio = audio;
            audio.setAttribute('playsinline', '');
            activeSinglePhraseAudio = audio;
            audio.onloadedmetadata = null;
            audio.onplay = null;
            audio.onended = null;
            audio.onerror = null;
            if (!audio.paused && !audio.ended) {
              audio.pause();
            }
            audio.src = phraseUrl;
            audio.muted = false;
            audio.volume = targetVol;
            applyAudioSpeedAndPitchLock(audio, playbackRate);
            audio.onloadedmetadata = () => {
              applyAudioSpeedAndPitchLock(audio, playbackRate);
            };
            audio.onplay = () => {
              applyAudioSpeedAndPitchLock(audio, playbackRate);
              notifyStarted();
            };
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
        } catch (audioErr) {
          if (activePhraseGen !== phraseGenerationId) {
            options?.onEnd?.();
            return;
          }
          try {
            await playAssetViaWebAudio(
              asset.bytes,
              playbackRate,
              targetVol,
              () => activePhraseGen === phraseGenerationId,
              (frac) => {
                if (frac >= 0) notifyStarted();
              },
              (src) => {
                activeSinglePhraseSource = src;
                if (src) notifyStarted();
              },
              {
                pitchRatio: safeTargetPitch,
                contour: 'statement',
                dynamicPitchContour: false,
              }
            );
          } catch (webAudioErr) {
            throw webAudioErr instanceof Error
              ? webAudioErr
              : audioErr instanceof Error
              ? audioErr
              : new Error('Unable to play voice audio.');
          }
        }
      }
      options?.onEnd?.();
      return;
    } catch (err) {
      if (activePhraseGen !== phraseGenerationId) {
        options?.onEnd?.();
        return;
      }
      if (!isDeviceOffline() || startedAnySegment) {
        const cleanErr =
          err instanceof Error
            ? err
            : new Error('Voice playback could not start. Please tap Test again.');
        options?.onError?.(cleanErr);
        options?.onEnd?.();
        return;
      }
    }
  }

  if (activePhraseGen !== phraseGenerationId) {
    options?.onEnd?.();
    return;
  }

  options?.onStart?.();

  if (!isSpeechSynthesisSupported()) {
    options?.onEnd?.();
    return;
  }
  const speechLang = resolveSpeechLang(effectiveLangCode);
  const sysSegments = splitProsodySegments(trimmed, 165, effectiveLangCode, {
    finePunctuation: true,
    expressive: binding.expressive ?? true,
    autoTone,
    continuous: false,
    minClauseLen: 10,
  });
  const voice = pickBestSpeechVoice(
    speechLang,
    voiceMode,
    options?.voiceURI ?? null,
    persona,
    studioCategory,
    studioTone
  );
  if (!voice) {
    options?.onError?.(
      new Error('Locked speech voice unavailable; refusing fallback to system default voice.')
    );
    options?.onEnd?.();
    return;
  }

  for (let i = 0; i < sysSegments.length; i++) {
    if (activePhraseGen !== phraseGenerationId) break;
    const segment = sysSegments[i];
    const chunkText = segment.text;
    const segRate = Math.max(
      MIN_EFFECTIVE_SPEECH_RATE,
      Math.min(MAX_EFFECTIVE_SPEECH_RATE, effectiveRate * segment.rateFactor)
    );
    const segPitch = Math.max(0.94, Math.min(1.08, 1.0 + (segment.speechPitchDelta ?? 0)));

    await new Promise<void>((resolve) => {
      let settled = false;
      let restartAttempts = 0;
      let started = false;
      let boundarySeen = false;
      let lastActivityAt = Date.now();
      let safetyTimer: number | null = null;
      let watchdogTimer: number | null = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (safetyTimer !== null) {
          window.clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        if (watchdogTimer !== null) {
          window.clearInterval(watchdogTimer);
          watchdogTimer = null;
        }
        resolve();
      };

      const launchUtterance = () => {
        if (settled || activePhraseGen !== phraseGenerationId) {
          finish();
          return;
        }
        started = false;
        boundarySeen = false;
        lastActivityAt = Date.now();

        const utterance = createSpeechUtterance(chunkText, {
          lang: effectiveLangCode,
          rate,
          pitch: segPitch,
          volume: targetVol,
          voice,
          voiceURI: options?.voiceURI ?? null,
          voiceMode,
          persona,
          studioCategory,
          studioTone,
          autoTone,
        });
        utterance.rate = segRate;
        utterance.pitch = segPitch;

        utterance.onstart = () => {
          started = true;
          lastActivityAt = Date.now();
        };
        utterance.onboundary = () => {
          boundarySeen = true;
          lastActivityAt = Date.now();
        };
        utterance.onresume = () => {
          lastActivityAt = Date.now();
        };
        utterance.onend = finish;
        utterance.onerror = (ev) => {
          const errCode = (ev as SpeechSynthesisErrorEvent | undefined)?.error || 'unknown';
          if (errCode === 'canceled' || errCode === 'interrupted') {
            return;
          }
          finish();
        };

        try {
          const synth = window.speechSynthesis;
          if (synth.speaking || synth.pending || synth.paused) {
            synth.cancel();
          }
          if (synth.paused) {
            synth.resume();
          }
          synth.speak(utterance);
        } catch {
          finish();
        }
      };

      safetyTimer = window.setTimeout(finish, Math.max(7000, chunkText.length * 180));
      watchdogTimer = window.setInterval(() => {
        if (settled) return;
        if (activePhraseGen !== phraseGenerationId) {
          finish();
          return;
        }
        const synth = window.speechSynthesis;
        const idleMs = Date.now() - lastActivityAt;

        if (synth.paused) {
          try {
            synth.resume();
            lastActivityAt = Date.now();
          } catch {
            if (restartAttempts < 2) {
              restartAttempts++;
              try {
                synth.cancel();
              } catch {
                // ignore
              }
              launchUtterance();
            } else {
              finish();
            }
          }
          return;
        }

        const droppedMidSentence = started && !synth.speaking && !synth.pending;
        const unstartedStall = !started && idleMs >= 2600;
        const boundaryStall = started && boundarySeen && idleMs >= 4500;

        if (droppedMidSentence || unstartedStall || boundaryStall) {
          if (restartAttempts < 2) {
            restartAttempts++;
            try {
              synth.cancel();
            } catch {
              // ignore
            }
            launchUtterance();
          } else {
            finish();
          }
        }
      }, 1000);

      launchUtterance();
    });
  }
  options?.onEnd?.();
}
