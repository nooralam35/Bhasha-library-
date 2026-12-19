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
import {
  computeEffectiveSpeechRate,
  detectAutoToneCue,
  estimateSentenceSeconds,
  inferSpeechLangCode,
  isSpeakableChunk,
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
  createPitchShiftedBlobUrl,
  formatSsmlPitchAttribute,
  resolveNaturalVoicePitchRatio,
  shiftPitchWsolaPcm,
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
  engineLock?: 'auto' | TtsAudioEngine;
  pitch?: number;
  pitchSt?: string;
}

let detectedNeuralEngine: 'unknown' | TtsAudioEngine = 'unknown';

// In-memory LRU audio cache (Blob URL + raw ArrayBuffer) for instant playback + AudioContext fallback
const neuralAudioCache = new Map<string, CachedAudioAsset>();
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
  pitchParam: string;
  pitchStParam: string;
} {
  const personaKey = styleOpts?.personaId || 'meera';
  const catKey = styleOpts?.category || 'teacher';
  const toneKey = styleOpts?.tone || 'teacher';
  const genderKey = styleOpts?.gender || 'female';
  const voiceKey = styleOpts?.voice || 'Kore';
  const autoToneKey = '0';
  const cueKey: AutoToneCue = 'statement';
  const engineLockKey: 'auto' | TtsAudioEngine = styleOpts?.engineLock || 'fallback';
  const clampedPitch = clampPitchRatio(typeof styleOpts?.pitch === 'number' ? styleOpts.pitch : 1.0);
  const pitchParam = clampedPitch.toFixed(2);
  const pitchStParam = styleOpts?.pitchSt || formatSsmlPitchAttribute(clampedPitch);
  const pitchCacheSuffix = engineLockKey === 'gemini' ? `::${pitchStParam}` : '';
  const key = `verbatim-v2::${effectiveTl}::${personaKey}::${voiceKey}::${catKey}::${toneKey}::${autoToneKey}::${cueKey}::locked-v4::${engineLockKey}${pitchCacheSuffix}::${text}`;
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
    pitchParam,
    pitchStParam,
  } = buildNeuralAudioCacheKey(effectiveTl, text, styleOpts);

  const memCached = neuralAudioCache.get(key);
  if (memCached && (engineLockKey === 'auto' || memCached.engine === engineLockKey)) {
    neuralAudioCache.delete(key);
    neuralAudioCache.set(key, memCached);
    return memCached;
  }

  // Persistent IndexedDB audio cache survives reloads & offline mode
  const dbCached = await getCachedNeuralAudioEntry(key);
  if (dbCached && (engineLockKey === 'auto' || dbCached.engine === engineLockKey)) {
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
    pitch: pitchParam,
    pitchSt: pitchStParam,
  });

  const urlStr = `/api/tts?${params.toString()}`;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (isDeviceOffline()) {
      throw new Error('Offline mode: connection lost');
    }
    try {
      const res = await fetchWithTimeout(urlStr, 22000, signal);
      if (!res.ok) {
        if (res.status >= 500 && attempt < 2) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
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
      const asset: CachedAudioAsset = { url, bytes, engine };
      rememberNeuralAudioInMemory(key, asset);
      void saveCachedNeuralAudioEntry(key, bytes, contentType || 'audio/mpeg', engine);
      return asset;
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted)) {
        throw err;
      }
      lastErr = err;
      if (attempt < 2 && !isDeviceOffline()) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Neural TTS unavailable');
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
  const autoTone = false;
  const fixedTl = resolveFixedSpeechLangCode(langCode);
  const allTasks: Array<{ text: string; tl: string; opts: NeuralFetchStyleOptions }> = [];

  for (const s of sentences) {
    if (!isSpeakableChunk(s || '')) continue;
    const tl = fixedTl;
    const cue: AutoToneCue = 'statement';
    const segs = splitProsodySegments(s, 165, tl, {
      finePunctuation: false,
      expressive: false,
      autoTone,
      continuous: true,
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
      engineLock: 'fallback',
    };
    for (const seg of segs) {
      allTasks.push({ text: seg.text, tl, opts: styleOpts });
    }
  }

  const total = allTasks.length;
  if (total === 0) return { cachedSegments: 0, totalSegments: 0 };

  let cached = 0;
  for (let i = 0; i < total; i++) {
    if (options?.signal?.aborted) break;
    const item = allTasks[i];
    try {
      await fetchNeuralAudioAsset(item.text, item.tl, options?.signal, item.opts);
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
  return Math.max(0.65, Math.min(1.45, rate));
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
    await ctx.resume();
  }
  if ((ctx.state as string) !== 'running') {
    throw new Error('AudioContext suspended');
  }
  const decoded = await ctx.decodeAudioData(bytes.slice(0));
  if (!isStillActive()) return;

  const targetPitchRatio = clampPitchRatio(
    typeof prosody?.pitchRatio === 'number'
      ? prosody.pitchRatio
      : typeof prosody?.pitchCents === 'number'
      ? Math.pow(2, prosody.pitchCents / 1200)
      : 1.0
  );

  let playBuffer = decoded;
  if (Math.abs(targetPitchRatio - 1.0) >= 0.012 && decoded.length >= 256) {
    const rawChannels: Float32Array[] = [];
    for (let ch = 0; ch < Math.min(2, decoded.numberOfChannels); ch++) {
      rawChannels.push(decoded.getChannelData(ch));
    }
    const shifted = shiftPitchWsolaPcm(rawChannels, decoded.sampleRate, targetPitchRatio);
    const outBuffer = ctx.createBuffer(shifted.length, shifted[0].length, decoded.sampleRate);
    for (let ch = 0; ch < shifted.length; ch++) {
      outBuffer.getChannelData(ch).set(shifted[ch]);
    }
    playBuffer = outBuffer;
  }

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

    const startWall = ctx.currentTime;
    const expectedDur = Math.max(0.1, playBuffer.duration / source.playbackRate.value);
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
    }, Math.round((expectedDur + 6) * 1000));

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
      const elapsed = Math.max(0, ctx.currentTime - startWall);
      onProgressFraction?.(Math.min(0.999, elapsed / expectedDur));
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
  private autoTone = false;
  private lockedVoiceId: NeuralVoiceModel = TEACHER_DEFAULT_PERSONA.neuralVoiceName || 'Kore';
  private lockedStreamEngine: TtsAudioEngine | null = null;
  private lockedSpeechVoiceURI: string | null = null;
  private lockedSpeechVoiceName: string | null = null;
  private lockedSpeechVoiceScope: string | null = null;

  private callbacks: AudiobookCallbacks;
  private heartbeatTimer: number | null = null;
  private wordFallbackTimer: number | null = null;
  private pauseTimer: number | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeChunkAsset: CachedAudioAsset | null = null;
  private activePitchSwapToken = 0;
  private livePitchSwapTimer: number | null = null;
  private swappingActiveAudioSrc = false;
  private activeBufferSource: AudioBufferSourceNode | null = null;
  private activeGainNode: GainNode | null = null;
  private activeAssetRateScale = 1.0;
  private reusableAudio: HTMLAudioElement | null = null;
  private neuralAbortController: AbortController | null = null;
  private generationId = 0;
  private consecutiveSystemFailures = 0;
  private inOfflineLocalFallback = false;
  private nativeSpeechService = new SpeechSynthesisService();
  private usingNativeSpeech = false;
  private pausedNativeSpeech = false;
  private activeSystemCharOffset = 0;
  private activeSystemSentenceIndex = -1;
  private visibilityListener: (() => void) | null = null;
  private onlineListener: (() => void) | null = null;
  private offlineListener: (() => void) | null = null;

  constructor(callbacks: AudiobookCallbacks) {
    this.callbacks = callbacks;
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.getVoices();
    }
  }

  private ensureBackgroundListeners(): void {
    if (typeof document !== 'undefined' && !this.visibilityListener) {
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

    if (typeof window !== 'undefined' && !this.onlineListener) {
      this.onlineListener = () => {
        if (!this.isPlaying) return;
        if (this.inOfflineLocalFallback && this.voiceMode === 'neural' && !this.selectedVoiceURI) {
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
    if (typeof window !== 'undefined') {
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

  private getBasePitchRatio(engine?: TtsAudioEngine): number {
    return resolveNaturalVoicePitchRatio({
      pitch: this.pitch,
      gender: this.persona.gender,
      engine: engine || this.lockedStreamEngine || 'fallback',
      isCloudNaturalVoice: this.voiceMode === 'neural' && !this.selectedVoiceURI,
    });
  }

  private getRolePitchModulationDelta(sentenceText: string, sentenceIdx: number): number {
    const binding = this.getResolvedBinding();
    const amount = binding.pitchModulationAmount;
    if (!amount || binding.roleProfile === 'balanced') {
      return 0;
    }
    const trimmed = (sentenceText || '').trim();
    if (binding.roleProfile === 'teacher') {
      if (/[?!]$/.test(trimmed)) {
        return amount;
      }
      return sentenceIdx % 2 === 0 ? amount * 0.6 : -amount * 0.35;
    }
    // Narrator profile: deeper storytelling cadence with slight lift only on sharp dramatic questions/exclamations
    const absAmt = Math.abs(amount);
    if (/[?!]$/.test(trimmed)) {
      return -absAmt * 0.25;
    }
    return -absAmt;
  }

  private getEffectiveSentencePitchRatio(
    engine: TtsAudioEngine | undefined,
    sentenceText: string,
    sentenceIdx: number
  ): number {
    const base = this.getBasePitchRatio(engine);
    const delta = this.getRolePitchModulationDelta(sentenceText, sentenceIdx);
    return clampPitchRatio(base * (1 + delta));
  }

  private getInterSentencePauseMs(sentenceText: string): number {
    const binding = this.getResolvedBinding();
    const base = binding.interSentencePauseMs;
    const speedScale = 1 / Math.max(0.75, Math.min(1.35, this.getEffectiveRate()));
    const trimmed = (sentenceText || '').trim();
    let extra = 0;
    if (binding.roleProfile === 'teacher') {
      if (/[?]$/.test(trimmed)) extra = 45;
      else if (/[:;]$/.test(trimmed)) extra = 20;
    } else if (binding.roleProfile === 'narrator') {
      if (/[?!…]$|\.\.\.$/.test(trimmed)) extra = 90;
      else if (trimmed.length > 140) extra = 45;
    }
    return Math.max(40, Math.min(600, Math.round((base + extra) * speedScale)));
  }

  private getVoiceScopeKey(speechLangCode: string): string {
    const binding = this.getResolvedBinding();
    const fixedLang = resolveFixedSpeechLangCode(speechLangCode);
    return [
      fixedLang,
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

    if (typeof opts.rate === 'number') this.rate = opts.rate;
    if (typeof opts.pitch === 'number') this.pitch = clampPitchRatio(opts.pitch);
    if (typeof opts.volume === 'number') this.volume = opts.volume;
    if (opts.speechLang) this.speechLang = opts.speechLang;
    if (opts.voiceMode) this.voiceMode = opts.voiceMode;
    if (opts.voiceURI !== undefined) this.selectedVoiceURI = opts.voiceURI;
    if (opts.persona) this.persona = opts.persona;
    if (opts.studioCategory) this.studioCategory = opts.studioCategory;
    if (opts.studioTone) this.studioTone = opts.studioTone;
    // Always enforce single-voice continuity: lock autoTone off
    this.autoTone = false;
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
      prevLang === this.speechLang &&
      prevMode === this.voiceMode &&
      prevUri === this.selectedVoiceURI &&
      prevPersona === this.persona.id &&
      prevCategory === this.studioCategory &&
      prevTone === this.studioTone &&
      prevAutoTone === this.autoTone &&
      prevLockedVoice === this.lockedVoiceId;

    if (!voiceIdentityUnchanged) {
      this.lockedStreamEngine = null;
      this.lockedSpeechVoiceURI = null;
      this.lockedSpeechVoiceName = null;
      this.lockedSpeechVoiceScope = null;
    }

    // Live adjust volume & speed on active neural Web Audio without restarting
    if (this.activeBufferSource) {
      try {
        this.activeBufferSource.playbackRate.value = liveRate;
      } catch {
        // ignore
      }
      if (this.activeGainNode) {
        this.activeGainNode.gain.value = Math.max(0, Math.min(1, this.volume));
      }
      if (voiceIdentityUnchanged && prevPitch === this.pitch) {
        return;
      }
      if (voiceIdentityUnchanged && this.isPlaying) {
        if (this.livePitchSwapTimer !== null) {
          window.clearTimeout(this.livePitchSwapTimer);
        }
        const activeGenAtSchedule = this.generationId;
        this.livePitchSwapTimer = window.setTimeout(() => {
          this.livePitchSwapTimer = null;
          if (this.isPlaying && activeGenAtSchedule === this.generationId) {
            this.play(this.currentIndex);
          }
        }, 120);
        return;
      }
    }

    if (this.activeAudio) {
      this.activeAudio.volume = Math.max(0, Math.min(1, this.volume));
      applyAudioSpeedAndPitchLock(this.activeAudio, liveRate);

      if (voiceIdentityUnchanged) {
        if (prevPitch === this.pitch) {
          return;
        }
        // Debounced live pitch swap on the active sentence without interrupting speed or resetting playbackRate
        if (this.activeChunkAsset && this.isPlaying) {
          if (this.livePitchSwapTimer !== null) {
            window.clearTimeout(this.livePitchSwapTimer);
          }
          const swapToken = ++this.activePitchSwapToken;
          const activeEl = this.activeAudio;
          const assetRef = this.activeChunkAsset;
          this.livePitchSwapTimer = window.setTimeout(() => {
            this.livePitchSwapTimer = null;
            if (
              swapToken !== this.activePitchSwapToken ||
              !this.isPlaying ||
              this.activeAudio !== activeEl
            ) {
              return;
            }
            const targetPitch = this.getEffectiveSentencePitchRatio(
              assetRef.engine,
              this.sentences[this.currentIndex] || '',
              this.currentIndex
            );
            void createPitchShiftedBlobUrl(
              assetRef.bytes,
              targetPitch,
              () => getOrCreateAudioContext()
            ).then((shiftedUrl) => {
              if (
                swapToken !== this.activePitchSwapToken ||
                !this.isPlaying ||
                this.activeAudio !== activeEl
              ) {
                return;
              }
              const nextSrc = shiftedUrl || assetRef.url;
              if (activeEl.src === nextSrc) return;
              const resumeTime = Number.isFinite(activeEl.currentTime) ? activeEl.currentTime : 0;
              this.swappingActiveAudioSrc = true;
              try {
                const latestRate = clampPlaybackRate(
                  this.getEffectiveRate() * this.activeAssetRateScale
                );
                activeEl.pause();
                activeEl.src = nextSrc;
                applyAudioSpeedAndPitchLock(activeEl, latestRate);
                let restored = false;
                const restoreAndPlay = () => {
                  if (restored) return;
                  restored = true;
                  window.clearTimeout(fallbackTimer);
                  this.swappingActiveAudioSrc = false;
                  if (!this.isPlaying || this.activeAudio !== activeEl) return;
                  const currentRate = clampPlaybackRate(
                    this.getEffectiveRate() * this.activeAssetRateScale
                  );
                  applyAudioSpeedAndPitchLock(activeEl, currentRate);
                  try {
                    if (resumeTime > 0 && Number.isFinite(activeEl.duration)) {
                      activeEl.currentTime = Math.min(
                        resumeTime,
                        Math.max(0, activeEl.duration - 0.08)
                      );
                    }
                  } catch {
                    // ignore seek quirk
                  }
                  activeEl
                    .play()
                    .then(() => {
                      applyAudioSpeedAndPitchLock(activeEl, currentRate);
                    })
                    .catch(() => {});
                };
                const fallbackTimer = window.setTimeout(restoreAndPlay, 200);
                activeEl.addEventListener?.('loadedmetadata', restoreAndPlay, { once: true });
                activeEl.load();
              } catch {
                this.swappingActiveAudioSrc = false;
              }
            });
          }, 85);
          return;
        }
      }
    }

    if (voiceIdentityUnchanged && prevPitch !== this.pitch) {
      const nextSystemPitch = clampPitchRatio(
        this.pitch +
          this.getRolePitchModulationDelta(
            this.sentences[this.currentIndex] || '',
            this.currentIndex
          )
      );
      this.nativeSpeechService.configure({
        rate: this.rate,
        volume: this.volume,
        pitch: nextSystemPitch,
      });

      if (
        prevRate === this.rate &&
        this.usingNativeSpeech &&
        this.isPlaying &&
        !opts.suppressAutoRestart
      ) {
        if (this.livePitchSwapTimer !== null) {
          window.clearTimeout(this.livePitchSwapTimer);
        }
        const activeGenAtSchedule = this.generationId;
        const targetSentenceIdx = this.currentIndex;
        const fixedLang = resolveFixedSpeechLangCode(this.speechLang);
        this.livePitchSwapTimer = window.setTimeout(() => {
          this.livePitchSwapTimer = null;
          if (
            !this.isPlaying ||
            activeGenAtSchedule !== this.generationId ||
            !this.usingNativeSpeech ||
            this.currentIndex !== targetSentenceIdx
          ) {
            return;
          }
          const fullText = this.sentences[targetSentenceIdx] || '';
          const resumeOffset =
            this.activeSystemSentenceIndex === targetSentenceIdx
              ? this.resolveWordBoundaryOffset(fullText, this.activeSystemCharOffset)
              : 0;
          const remainingTail = fullText.slice(resumeOffset).trim();
          if (remainingTail.length < 6) {
            // Let the final word finish naturally; the next sentence picks up the new pitch cleanly
            return;
          }
          this.speakSystemSentence(fullText, fixedLang, activeGenAtSchedule, resumeOffset);
        }, 120);
        return;
      }
    }

    const changed =
      prevRate !== this.rate ||
      prevPitch !== this.pitch ||
      prevVol !== this.volume ||
      !voiceIdentityUnchanged;

    if (changed) {
      this.pausedNativeSpeech = false;
      if (this.isPlaying && !opts.suppressAutoRestart) {
        this.play(this.currentIndex);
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
    this.activePitchSwapToken++;
    if (this.livePitchSwapTimer !== null) {
      window.clearTimeout(this.livePitchSwapTimer);
      this.livePitchSwapTimer = null;
    }
    this.swappingActiveAudioSrc = false;
    this.activeChunkAsset = null;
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
    const useNaturalCloud = this.voiceMode === 'neural' && !this.selectedVoiceURI;
    if (useNaturalCloud) {
      this.speakNeuralSentence(text, fixedLang, activeGen)
        .then(() => {
          if (this.inOfflineLocalFallback && !isDeviceOffline()) {
            this.inOfflineLocalFallback = false;
            this.callbacks.onFallbackNotice?.('neural-restored');
          }
        })
        .catch(() => {
          if (!this.isPlaying || activeGen !== this.generationId) return;
          if (isDeviceOffline()) {
            if (!this.inOfflineLocalFallback) {
              this.inOfflineLocalFallback = true;
              this.callbacks.onFallbackNotice?.('offline-local');
            }
            this.speakSystemSentence(text, fixedLang, activeGen);
            return;
          }
          // Never swap to an OS synthetic voice for a single transient cloud blip when online;
          // pause cleanly at current sentence so single-voice continuity holds 100%.
          this.stopInternal(true, false, 'system');
        });
      return;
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

    const expressive = this.isExpressiveModulation();
    // Keep 1.0x natural pace faithful to the user's Speed slider across cloud engines
    const assetRateScale = 1.0;
    this.activeAssetRateScale = assetRateScale;
    this.activeChunkAsset = asset;
    const playbackRate = clampPlaybackRate(
      effectiveRate * assetRateScale * (segmentProsody?.rateFactor ?? 1.0)
    );

    const basePitch = this.getEffectiveSentencePitchRatio(
      asset.engine,
      segmentProsody?.text || this.sentences[this.currentIndex] || '',
      this.currentIndex
    );
    // Pre-shift vocal pitch cleanly via WSOLA + cubic resampling so HTMLAudioElement
    // maintains rock-solid background/screen-off playback while preservesPitch keeps Speed independent!
    let targetAudioUrl = asset.url;
    if (Math.abs(basePitch - 1.0) >= 0.012) {
      try {
        const shiftedUrl = await createPitchShiftedBlobUrl(
          asset.bytes,
          basePitch,
          () => getOrCreateAudioContext()
        );
        if (shiftedUrl) {
          targetAudioUrl = shiftedUrl;
        }
      } catch {
        targetAudioUrl = asset.url;
      }
    }

    if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
      this.activeChunkAsset = null;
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
        audio.onloadedmetadata = () => {
          const latestRate = clampPlaybackRate(
            this.getEffectiveRate() * this.activeAssetRateScale * (segmentProsody?.rateFactor ?? 1.0)
          );
          applyAudioSpeedAndPitchLock(audio, latestRate);
        };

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
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(new Error(reason));
        };

        const safetyTimer = window.setTimeout(() => {
          failAudio('Audio element start/play timeout');
        }, 35000);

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
            if (this.swappingActiveAudioSrc) {
              lastProgressAt = Date.now();
              return;
            }
            const cur = audio.currentTime || 0;
            if (Math.abs(cur - lastTime) > 0.01) {
              lastTime = cur;
              lastProgressAt = Date.now();
            } else if (Date.now() - lastProgressAt > 6500 && !audio.ended) {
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
          }, 120);
        };

        // Guard against OS transient pause during screen lock or app switch: resume immediately
        audio.onpause = () => {
          if (
            settled ||
            this.swappingActiveAudioSrc ||
            audio.ended ||
            !this.isPlaying ||
            activeGen !== this.generationId
          ) {
            return;
          }
          resumeBackgroundKeepAliveIfActive();
          if (hasStarted) {
            audio.play().catch(() => {
              window.setTimeout(() => {
                if (
                  !settled &&
                  !this.swappingActiveAudioSrc &&
                  !audio.ended &&
                  audio.paused &&
                  this.isPlaying &&
                  activeGen === this.generationId
                ) {
                  audio.play().catch(() => {});
                }
              }, 60);
            });
          }
        };

        audio.onstalled = () => {
          if (!settled && !this.swappingActiveAudioSrc && this.isPlaying && activeGen === this.generationId) {
            resumeBackgroundKeepAliveIfActive();
          }
        };

        audio.onwaiting = () => {
          if (!settled && !this.swappingActiveAudioSrc && this.isPlaying && activeGen === this.generationId) {
            resumeBackgroundKeepAliveIfActive();
          }
        };

        audio.onended = () => {
          if (settled) return;
          if (this.swappingActiveAudioSrc) return;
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
          if (this.swappingActiveAudioSrc) return;
          failAudio('Audio element playback failed');
        };

        audio.play().catch((err) => {
          if (this.swappingActiveAudioSrc) return;
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          clearSyncTimer();
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(err);
        });
      });
      this.activeChunkAsset = null;
      this.activeAssetRateScale = 1.0;
      return;
    } catch {
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        this.activeChunkAsset = null;
        return;
      }
      // Fallback transparently to unlocked Web AudioContext decoding with independent WSOLA pitch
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
          pitchRatio: basePitch,
          contour: 'statement',
          dynamicPitchContour: false,
          clauseIndex,
          onTrackGain: (g) => {
            this.activeGainNode = g;
          },
        }
      );
      this.activeChunkAsset = null;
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
    const sentencePitch = this.getEffectiveSentencePitchRatio(
      this.lockedStreamEngine || 'fallback',
      text,
      this.currentIndex
    );
    const makeStyleOpts = (): NeuralFetchStyleOptions => ({
      personaId: binding.personaId,
      voice: lockedVoice,
      gender: this.persona.gender,
      category: binding.category,
      tone: binding.tone,
      autoTone: false,
      cue: 'statement',
      engineLock: this.lockedStreamEngine || 'fallback',
      pitch: Number(sentencePitch.toFixed(2)),
      pitchSt: formatSsmlPitchAttribute(sentencePitch),
    });

    const segments = splitProsodySegments(text, 380, tl, {
      finePunctuation: false,
      expressive: false,
      autoTone: false,
      continuous: true,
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
        throw err;
      }
      if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
        return;
      }

      // Lock the TTS engine strictly for the entire active stream without ever mutating mid-book
      if (!this.lockedStreamEngine) {
        this.lockedStreamEngine = asset.engine;
      }

      // Sequential 1-ahead prefetch AFTER active chunk resolves so we never burst-throttle upstream
      if (cIdx + 1 < segments.length) {
        fetchNeuralAudioAsset(segments[cIdx + 1].text, tl, controller.signal, makeStyleOpts()).catch(
          () => {}
        );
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
          const nextFirstSeg = splitProsodySegments(nextSentenceText, 380, tl, {
            finePunctuation: false,
            expressive: false,
            autoTone: false,
            continuous: true,
            minClauseLen: 14,
          })[0];
          if (nextFirstSeg) {
            fetchNeuralAudioAsset(nextFirstSeg.text, tl, undefined, makeStyleOpts()).catch(
              () => {}
            );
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
    const systemPitch = clampPitchRatio(
      this.pitch + this.getRolePitchModulationDelta(text, this.currentIndex)
    );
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
      autoTone: false,
      finePunctuation: false,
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
  const rawBasePitch = clampPitchRatio(options?.pitch ?? binding.pitch);
  const targetPitch = resolveNaturalVoicePitchRatio({
    pitch: rawBasePitch,
    gender: persona.gender,
    engine: 'fallback',
    isCloudNaturalVoice: voiceMode === 'neural' && !options?.voiceURI,
  });
  const studioCategory: StudioVoiceCategory = binding.category;
  const studioTone: StudioTone = binding.tone;
  const autoTone = false;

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
    cue: 'statement',
    engineLock: 'fallback',
    pitch: Number(targetPitch.toFixed(2)),
    pitchSt: formatSsmlPitchAttribute(targetPitch),
  };

  if (voiceMode === 'neural' && !options?.voiceURI) {
    const tl = effectiveLangCode;
    const segments = splitProsodySegments(trimmed, 175, tl, {
      finePunctuation: false,
      expressive: false,
      autoTone: false,
      continuous: true,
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
      const phraseEngineLock: TtsAudioEngine = 'fallback';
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
        const safeTargetPitch = resolveNaturalVoicePitchRatio({
          pitch: rawBasePitch,
          gender: persona.gender,
          engine: asset.engine,
          isCloudNaturalVoice: true,
        });

        let phraseUrl = asset.url;
        if (Math.abs(safeTargetPitch - 1.0) >= 0.012) {
          try {
            const shifted = await createPitchShiftedBlobUrl(
              asset.bytes,
              safeTargetPitch,
              () => getOrCreateAudioContext()
            );
            if (shifted) phraseUrl = shifted;
          } catch {
            phraseUrl = asset.url;
          }
        }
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
    finePunctuation: false,
    expressive: false,
    autoTone: false,
    continuous: true,
    minClauseLen: 8,
  });
  const voice = pickBestSpeechVoice(
    speechLang,
    voiceMode,
    options?.voiceURI ?? null,
    persona,
    studioCategory,
    studioTone
  );

  for (let i = 0; i < sysSegments.length; i++) {
    if (activePhraseGen !== phraseGenerationId) break;
    const segment = sysSegments[i];
    const chunkText = segment.text;
    const segRate = Math.max(0.5, Math.min(2.0, effectiveRate * segment.rateFactor));
    const segPitch = clampPitchRatio(rawBasePitch + segment.speechPitchDelta);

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
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
          window.speechSynthesis.speak(utterance);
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
