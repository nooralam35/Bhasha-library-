import {
  DEFAULT_VOICE_PERSONAS,
  resolveVoiceProfileBinding,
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
  getNaturalPauseMs,
  inferSpeechLangCode,
  isSpeakableChunk,
  prepareTextForTts,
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
} {
  const personaKey = styleOpts?.personaId || 'meera';
  const catKey = styleOpts?.category || 'teacher';
  const toneKey = styleOpts?.tone || 'teacher';
  const genderKey = styleOpts?.gender || 'female';
  const voiceKey = styleOpts?.voice || 'Kore';
  const autoToneKey = styleOpts?.autoTone === false ? '0' : '1';
  const cueKey: AutoToneCue =
    styleOpts?.autoTone === false ? 'statement' : styleOpts?.cue || detectAutoToneCue(text);
  const key = `verbatim-v2::${effectiveTl}::${personaKey}::${voiceKey}::${catKey}::${toneKey}::${autoToneKey}::${cueKey}::${text}`;
  return { key, personaKey, catKey, toneKey, genderKey, voiceKey, autoToneKey, cueKey };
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
  const effectiveTl = inferSpeechLangCode(text, tl);
  const { key, personaKey, catKey, toneKey, genderKey, voiceKey, autoToneKey, cueKey } =
    buildNeuralAudioCacheKey(effectiveTl, text, styleOpts);

  const memCached = neuralAudioCache.get(key);
  if (memCached) {
    neuralAudioCache.delete(key);
    neuralAudioCache.set(key, memCached);
    return memCached;
  }

  // Persistent IndexedDB audio cache survives reloads & offline mode
  const dbCached = await getCachedNeuralAudioEntry(key);
  if (dbCached) {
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
  });

  const urlStr = `/api/tts?${params.toString()}`;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (isDeviceOffline()) {
      throw new Error('Offline mode: connection lost');
    }
    try {
      const res = await fetchWithTimeout(urlStr, 8500, signal);
      if (!res.ok) {
        if (res.status >= 500 && attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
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
      if (attempt === 0 && !isDeviceOffline()) {
        await new Promise((r) => setTimeout(r, 420));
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
  const autoTone = options?.autoTone ?? true;
  const allTasks: Array<{ text: string; tl: string; opts: NeuralFetchStyleOptions }> = [];

  for (const s of sentences) {
    if (!isSpeakableChunk(s || '')) continue;
    const tl = inferSpeechLangCode(s, langCode);
    const cue = autoTone ? detectAutoToneCue(s) : 'statement';
    const segs = splitProsodySegments(s, 165, tl, {
      finePunctuation: false,
      expressive: binding.expressive,
      autoTone,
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

export function unlockAudioPlayback(options?: { skipSpeechResume?: boolean }): void {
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
    source.playbackRate.value = Math.max(0.65, Math.min(1.4, rate));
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
  private autoTone = true;

  private callbacks: AudiobookCallbacks;
  private heartbeatTimer: number | null = null;
  private wordFallbackTimer: number | null = null;
  private pauseTimer: number | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeChunkAsset: CachedAudioAsset | null = null;
  private activePitchSwapToken = 0;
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

  private getBasePitchRatio(): number {
    return clampPitchRatio(this.pitch);
  }

  public setQueue(sentences: string[], speechLang: string, startIndex = 0): void {
    const wasPlaying = this.isPlaying || this.awaitingContinuation;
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
    if (typeof opts.pitch === 'number') this.pitch = clampPitchRatio(opts.pitch);
    if (typeof opts.volume === 'number') this.volume = opts.volume;
    if (opts.speechLang) this.speechLang = opts.speechLang;
    if (opts.voiceMode) this.voiceMode = opts.voiceMode;
    if (opts.voiceURI !== undefined) this.selectedVoiceURI = opts.voiceURI;
    if (opts.persona) this.persona = opts.persona;
    if (opts.studioCategory) this.studioCategory = opts.studioCategory;
    if (opts.studioTone) this.studioTone = opts.studioTone;
    if (typeof opts.autoTone === 'boolean') this.autoTone = opts.autoTone;

    const liveRate = Math.max(0.65, Math.min(1.4, this.getEffectiveRate() * this.activeAssetRateScale));
    const voiceIdentityUnchanged =
      prevLang === this.speechLang &&
      prevMode === this.voiceMode &&
      prevUri === this.selectedVoiceURI &&
      prevPersona === this.persona.id &&
      prevCategory === this.studioCategory &&
      prevTone === this.studioTone &&
      prevAutoTone === this.autoTone;

    // Live adjust volume & speed on active neural Web Audio or HTMLAudio without restarting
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
    }

    if (this.activeAudio) {
      this.activeAudio.volume = Math.max(0, Math.min(1, this.volume));
      applyPreservesPitch(this.activeAudio);
      this.activeAudio.playbackRate = liveRate;

      if (voiceIdentityUnchanged) {
        if (prevPitch === this.pitch) {
          return;
        }
        // Smooth live pitch swap on the active sentence without interrupting speed or position
        if (this.activeChunkAsset && this.isPlaying) {
          const swapToken = ++this.activePitchSwapToken;
          const targetPitch = this.getBasePitchRatio();
          const activeEl = this.activeAudio;
          const assetRef = this.activeChunkAsset;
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
              activeEl.pause();
              activeEl.src = nextSrc;
              applyPreservesPitch(activeEl);
              activeEl.playbackRate = Math.max(
                0.65,
                Math.min(1.4, this.getEffectiveRate() * this.activeAssetRateScale)
              );
              let restored = false;
              const restoreAndPlay = () => {
                if (restored) return;
                restored = true;
                window.clearTimeout(fallbackTimer);
                this.swappingActiveAudioSrc = false;
                if (!this.isPlaying || this.activeAudio !== activeEl) return;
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
                activeEl.play().catch(() => {});
              };
              const fallbackTimer = window.setTimeout(restoreAndPlay, 180);
              activeEl.addEventListener?.('loadedmetadata', restoreAndPlay, { once: true });
              activeEl.load();
            } catch {
              this.swappingActiveAudioSrc = false;
            }
          });
          return;
        }
      }
    }

    const changed =
      prevRate !== this.rate ||
      prevPitch !== this.pitch ||
      prevVol !== this.volume ||
      !voiceIdentityUnchanged;

    if (changed) {
      this.pausedNativeSpeech = false;
      if (this.isPlaying) {
        this.play(this.currentIndex);
      }
    }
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
    this.activePitchSwapToken++;
    this.swappingActiveAudioSrc = false;
    this.activeChunkAsset = null;
    this.nativeSpeechService.stop();
    if (this.activeAudio) {
      try {
        this.activeAudio.onplay = null;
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

    // Always inspect actual text script so Hindi/Devanagari never gets routed to English TTS
    const inferredLang = inferSpeechLangCode(text, this.speechLang);
    const useNeuralCloud = this.voiceMode === 'neural' && !this.selectedVoiceURI;
    if (useNeuralCloud) {
      this.speakNeuralSentence(text, inferredLang, activeGen)
        .then(() => {
          if (this.inOfflineLocalFallback && !isDeviceOffline()) {
            this.inOfflineLocalFallback = false;
            this.callbacks.onFallbackNotice?.('neural-restored');
          }
        })
        .catch(() => {
          if (!this.isPlaying || activeGen !== this.generationId) return;
          if (!this.inOfflineLocalFallback) {
            this.inOfflineLocalFallback = true;
            this.callbacks.onFallbackNotice?.('offline-local');
          }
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
    // Gemini TTS generates natural everyday conversational speech at 1.0x;
    // gently calm fallback TTS so everyday speech stays unhurried and clear
    const assetRateScale = asset.engine === 'fallback' ? 0.96 : 1.0;
    this.activeAssetRateScale = assetRateScale;
    this.activeChunkAsset = asset;
    const playbackRate = Math.max(
      0.65,
      Math.min(1.4, effectiveRate * assetRateScale * (segmentProsody?.rateFactor ?? 1.0))
    );

    const basePitch = this.getBasePitchRatio();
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
        audio.onended = null;
        audio.onerror = null;
        audio.onpause = null;
        audio.onstalled = null;
        audio.onwaiting = null;
        audio.pause();
        audio.src = targetAudioUrl;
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

        // Guard against OS transient pause during screen lock or app switch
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
            }, 80);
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
          contour: segmentProsody?.contour || 'statement',
          dynamicPitchContour: asset.engine === 'fallback' && expressive,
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
      let asset: CachedAudioAsset;
      try {
        asset = await fetchNeuralAudioAsset(segment.text, tl, controller.signal, styleOpts);
      } catch (err) {
        if (!this.isPlaying || activeGen !== this.generationId || controller.signal.aborted) {
          return;
        }
        // Network dropped mid-sentence: finish remaining clauses seamlessly via local offline speech without pausing!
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
    if (!isSpeechSynthesisSupported()) {
      // Keep paced reading continuity until user stops manually even in headless/no-TTS environments
      const estMs = Math.round(estimateSentenceSeconds(text, this.getEffectiveRate()) * 1000);
      this.scheduleAdvance(estMs, activeGen);
      return;
    }

    const effectiveLangCode = inferSpeechLangCode(text, langCode);
    const expressive = this.isExpressiveModulation();
    const effectiveRate = this.getEffectiveRate();
    const tokens = tokenizeSentenceWords(text);
    const wordTokens = tokens
      .map((t, idx) => ({ ...t, tokenIdx: idx }))
      .filter((t) => t.isWord);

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
            const estMs = Math.max(400, (chunkText.length / (13.0 * effectiveRate)) * 1000);
            const approxCount = Math.max(1, Math.min(wordTokens.length, chunkText.split(/\s+/).length));
            const stepMs = Math.max(70, estMs / approxCount);
            let step = 0;
            this.callbacks.onWordChange(wordTokens[0].tokenIdx);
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
        if (wordTokens.length === 0) return;
        const byOffset = wordTokens.find((wt) => wt.end > event.overallCharIndex);
        const byRatio =
          wordTokens[
            Math.min(
              wordTokens.length - 1,
              Math.floor((event.charIndex / Math.max(1, event.chunkText.length)) * wordTokens.length)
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
        this.consecutiveSystemFailures = 0;
        this.callbacks.onWordChange(-1);
        this.scheduleAdvance(getNaturalPauseMs(text, effectiveRate, expressive), activeGen);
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
              Math.round(estimateSentenceSeconds(text, effectiveRate) * 1000)
            );
            this.scheduleAdvance(pacedDelay, activeGen);
            return;
          }
        }
        this.scheduleAdvance(180, activeGen);
      },
    });

    void this.nativeSpeechService.speak(text, {
      lang: effectiveLangCode,
      rate: this.rate,
      pitch: this.pitch,
      volume: this.volume,
      voiceMode: this.voiceMode,
      voiceURI: this.selectedVoiceURI,
      persona: this.persona,
      studioCategory: this.studioCategory,
      studioTone: this.studioTone,
      autoTone: this.autoTone,
      finePunctuation: true,
    });
  }

  private startDesktopHeartbeat(): void {
    const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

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
        return;
      }
      if (!isAndroid && synth.speaking) {
        try {
          synth.pause();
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

  const effectiveRate = computeEffectiveSpeechRate(
    rate,
    binding.rateMultiplier,
    studioCategory,
    studioTone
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

        const assetRateScale = asset.engine === 'fallback' ? 0.96 : 1.0;
        const playbackRate = Math.max(
          0.65,
          Math.min(1.4, effectiveRate * assetRateScale * segment.rateFactor)
        );
        const safeTargetPitch = clampPitchRatio(targetPitch);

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

        try {
          await new Promise<void>((resolve, reject) => {
            const audio = new Audio();
            audio.setAttribute('playsinline', '');
            activeSinglePhraseAudio = audio;
            audio.onended = null;
            audio.onerror = null;
            audio.pause();
            audio.src = phraseUrl;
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
              pitchRatio: safeTargetPitch,
              contour: segment.contour,
              dynamicPitchContour: asset.engine === 'fallback' && expressive,
            }
          );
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

  if (!isSpeechSynthesisSupported()) {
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
  const voice = pickBestSpeechVoice(speechLang, voiceMode, null, persona);

  for (let i = 0; i < sysSegments.length; i++) {
    if (activePhraseGen !== phraseGenerationId) break;
    const segment = sysSegments[i];
    const chunkText = segment.text;
    const segRate = Math.max(0.5, Math.min(2.0, effectiveRate * segment.rateFactor));
    const segPitch = Math.max(0.65, Math.min(1.6, targetPitch + segment.speechPitchDelta));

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
    if (i < sysSegments.length - 1 && activePhraseGen === phraseGenerationId) {
      const pauseMs = Math.round(
        segment.pauseAfterMs / Math.max(0.75, Math.min(1.5, effectiveRate))
      );
      await new Promise((r) => window.setTimeout(r, pauseMs));
    }
  }
  options?.onEnd?.();
}
