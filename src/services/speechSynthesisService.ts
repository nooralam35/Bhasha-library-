import {
  DEFAULT_VOICE_PERSONAS,
  resolveVoiceProfileBinding,
} from './customizationStore';
import {
  computeEffectiveSpeechRate,
  inferSpeechLangCode,
  isSpeakableChunk,
  resolveSpeechLang,
  splitProsodySegments,
  type ProsodySegment,
} from './speechProsody';
import type {
  StudioTone,
  StudioVoiceCategory,
  VoiceMode,
  VoicePersona,
} from '../types';

export interface BrowserVoiceInfo {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  isNeural: boolean;
  displayLabel: string;
}

export type SpeechSynthesisPlaybackState = 'idle' | 'playing' | 'paused';

export interface SpeechSynthesisSettings {
  lang?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  voice?: SpeechSynthesisVoice | null;
  voiceURI?: string | null;
  voiceMode?: VoiceMode;
  persona?: VoicePersona;
  studioCategory?: StudioVoiceCategory;
  studioTone?: StudioTone;
  autoTone?: boolean;
  finePunctuation?: boolean;
  maxChunkLength?: number;
  watchdogCheckIntervalMs?: number;
  watchdogStallMs?: number;
}

export interface SpeechSynthesisBoundaryEvent {
  charIndex: number;
  charLength: number;
  overallCharIndex: number;
  chunkIndex: number;
  chunkText: string;
}

export interface WatchdogRecoveryEvent {
  chunkIndex: number;
  action: 'resume' | 'restart';
  reason: string;
}

export interface SpeechSynthesisCallbacks {
  onStateChange?: (
    state: SpeechSynthesisPlaybackState,
    reason?: 'manual' | 'complete' | 'system'
  ) => void;
  onStart?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onEnd?: () => void;
  onChunkStart?: (chunkIndex: number, totalChunks: number, text: string) => void;
  onBoundary?: (event: SpeechSynthesisBoundaryEvent) => void;
  onWatchdogRecover?: (event: WatchdogRecoveryEvent) => void;
  onError?: (error: Error) => void;
}

const DEFAULT_PERSONA: VoicePersona =
  DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera') || DEFAULT_VOICE_PERSONAS[0];

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function listBrowserVoices(
  preferredLangCode?: string,
  voiceMode: VoiceMode = 'neural'
): BrowserVoiceInfo[] {
  if (!isSpeechSynthesisSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return [];

  const targetSpeechLang = preferredLangCode
    ? resolveSpeechLang(preferredLangCode).toLowerCase()
    : '';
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
    const shortName = v.name
      .replace(/Microsoft |Google |Apple /i, '')
      .split(' - ')[0]
      .trim();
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

    const aModeMatch =
      voiceMode === 'neural' ? (a.isNeural ? 1 : 0) : a.localService ? 1 : 0;
    const bModeMatch =
      voiceMode === 'neural' ? (b.isNeural ? 1 : 0) : b.localService ? 1 : 0;
    if (aModeMatch !== bModeMatch) return bModeMatch - aModeMatch;

    return a.name.localeCompare(b.name);
  });

  return mapped;
}

export function pickBestSpeechVoice(
  speechLang: string,
  voiceMode: VoiceMode = 'neural',
  selectedVoiceURI: string | null = null,
  persona: VoicePersona = DEFAULT_PERSONA
): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null;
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
    const neural =
      !v.localService || /natural|neural|online|google|swara|madhur|lekha/i.test(v.name);
    return voiceMode === 'neural' ? neural : v.localService;
  });
  const candidates = modeFiltered.length > 0 ? modeFiltered : langMatches;

  const genderHint =
    persona.gender === 'female'
      ? /female|woman|zainab|layla|meera|zephyr|kore|aria|kalpana|lekha|heera|swara|jenny|samantha|zira|salma|fatima|google हिन्दी/i
      : /male|man|tariq|umar|aarav|puck|fenrir|charon|kabir|hemant|prabhat|madhur|david|daniel|mark|guy|majed|hamza/i;

  return (
    candidates.find(
      (v) => /natural|neural|google|swara|madhur/i.test(v.name) && genderHint.test(v.name)
    ) ||
    candidates.find((v) => genderHint.test(v.name)) ||
    candidates.find((v) => /natural|neural|google|swara|madhur/i.test(v.name)) ||
    candidates[0] ||
    null
  );
}

export async function waitForSpeechVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  if (!isSpeechSynthesisSupported()) return [];
  const synth = window.speechSynthesis;
  const initial = synth.getVoices();
  if (initial.length > 0) return initial;

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      synth.removeEventListener?.('voiceschanged', onVoicesChanged);
      resolve(synth.getVoices());
    };
    const onVoicesChanged = () => {
      if (synth.getVoices().length > 0) finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    synth.addEventListener?.('voiceschanged', onVoicesChanged);
  });
}

export function createSpeechUtterance(
  text: string,
  settings: SpeechSynthesisSettings = {}
): SpeechSynthesisUtterance {
  if (typeof SpeechSynthesisUtterance === 'undefined') {
    throw new Error('SpeechSynthesisUtterance is not supported in this environment.');
  }

  const persona = settings.persona || DEFAULT_PERSONA;
  const binding = resolveVoiceProfileBinding(
    persona,
    settings.studioCategory,
    settings.studioTone
  );
  const langCode = inferSpeechLangCode(text, settings.lang || 'en-US');
  const speechLang = resolveSpeechLang(langCode);

  const rawRate = settings.rate ?? binding.defaultPace;
  const effectiveRate = computeEffectiveSpeechRate(
    rawRate,
    binding.rateMultiplier,
    binding.category,
    binding.tone
  );
  const basePitch = settings.pitch ?? binding.pitch ?? 1.0;
  const effectivePitch = Math.max(0.65, Math.min(1.6, basePitch));
  const effectiveVolume = Math.max(
    0,
    Math.min(1, settings.volume ?? binding.volume ?? 1.0)
  );

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = speechLang;
  utterance.rate = effectiveRate;
  utterance.pitch = effectivePitch;
  utterance.volume = effectiveVolume;

  const selectedVoice =
    settings.voice !== undefined
      ? settings.voice
      : pickBestSpeechVoice(
          speechLang,
          settings.voiceMode || 'neural',
          settings.voiceURI ?? null,
          persona
        );
  if (selectedVoice) {
    utterance.voice = selectedVoice;
  }

  return utterance;
}

interface InternalSegment {
  prosody: ProsodySegment;
  charOffset: number;
}

const MAX_STALL_RECOVERIES = 2;

export class SpeechSynthesisService {
  private settings: SpeechSynthesisSettings;
  private callbacks: SpeechSynthesisCallbacks;
  private state: SpeechSynthesisPlaybackState = 'idle';
  private segments: InternalSegment[] = [];
  private currentChunkIndex = 0;
  private activeSettings: SpeechSynthesisSettings = {};
  private currentUtterance: SpeechSynthesisUtterance | null = null;
  private pausedBetweenChunks = false;
  private generationId = 0;
  private pauseTimer: number | null = null;
  private watchdogTimer: number | null = null;
  private watchdogIntervalTimer: number | null = null;
  private startVerifyTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private resumeVerifyTimer: number | null = null;
  private visibilityListener: (() => void) | null = null;
  private activeRunResolve: ((completed: boolean) => void) | null = null;
  private currentChunkBoundarySeen = false;
  private lastUtteranceActivityAt = 0;
  private nudgedCurrentStall = false;

  constructor(
    initialSettings: SpeechSynthesisSettings = {},
    callbacks: SpeechSynthesisCallbacks = {}
  ) {
    this.settings = {
      lang: 'en-US',
      rate: 0.9,
      pitch: 1.0,
      volume: 1.0,
      voiceMode: 'neural',
      voiceURI: null,
      persona: DEFAULT_PERSONA,
      studioCategory: 'teacher',
      studioTone: 'teacher',
      autoTone: true,
      finePunctuation: true,
      maxChunkLength: 165,
      ...initialSettings,
    };
    this.callbacks = callbacks;
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // ignore browser initialization quirks
      }
    }
  }

  public isSupported(): boolean {
    return isSpeechSynthesisSupported();
  }

  public setCallbacks(callbacks: SpeechSynthesisCallbacks): void {
    this.callbacks = callbacks;
  }

  public configure(settings: SpeechSynthesisSettings): void {
    this.settings = { ...this.settings, ...settings };
  }

  public getSettings(): Readonly<SpeechSynthesisSettings> {
    return this.settings;
  }

  public getState(): SpeechSynthesisPlaybackState {
    return this.state;
  }

  public isPlaying(): boolean {
    return this.state === 'playing';
  }

  public isPaused(): boolean {
    return this.state === 'paused';
  }

  public getVoices(): SpeechSynthesisVoice[] {
    if (!isSpeechSynthesisSupported()) return [];
    return window.speechSynthesis.getVoices();
  }

  public waitForVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
    return waitForSpeechVoices(timeoutMs);
  }

  public selectVoice(settingsOverride?: SpeechSynthesisSettings): SpeechSynthesisVoice | null {
    const merged = { ...this.settings, ...settingsOverride };
    if (merged.voice !== undefined) return merged.voice;
    const speechLang = resolveSpeechLang(merged.lang || 'en-US');
    return pickBestSpeechVoice(
      speechLang,
      merged.voiceMode || 'neural',
      merged.voiceURI ?? null,
      merged.persona || DEFAULT_PERSONA
    );
  }

  public createUtterance(
    text: string,
    settingsOverride?: SpeechSynthesisSettings
  ): SpeechSynthesisUtterance {
    return createSpeechUtterance(text, { ...this.settings, ...settingsOverride });
  }

  public start(
    input: string | string[],
    settingsOverride?: SpeechSynthesisSettings
  ): void {
    void this.speak(input, settingsOverride);
  }

  public speak(
    input: string | string[],
    settingsOverride?: SpeechSynthesisSettings
  ): Promise<boolean> {
    const merged: SpeechSynthesisSettings = {
      ...this.settings,
      ...settingsOverride,
    };
    if (settingsOverride) {
      this.settings = merged;
    }

    const parts = (Array.isArray(input) ? input : [input])
      .map((s) => (s || '').trim())
      .filter((s) => s.length > 0 && isSpeakableChunk(s));

    this.cancelInternal(false);

    if (parts.length === 0 || !this.isSupported()) {
      if (!this.isSupported()) {
        this.callbacks.onError?.(
          new Error('Browser window.speechSynthesis API is not available.')
        );
      }
      return Promise.resolve(false);
    }

    const persona = merged.persona || DEFAULT_PERSONA;
    const binding = resolveVoiceProfileBinding(
      persona,
      merged.studioCategory,
      merged.studioTone
    );
    const expressive = binding.expressive;
    const autoTone = merged.autoTone ?? true;
    const finePunctuation = merged.finePunctuation ?? true;
    const maxLen = merged.maxChunkLength ?? 165;

    const builtSegments: InternalSegment[] = [];
    let runningOffset = 0;

    for (const part of parts) {
      const effectiveLang = inferSpeechLangCode(part, merged.lang || 'en');
      const segs = splitProsodySegments(part, maxLen, effectiveLang, {
        finePunctuation,
        expressive,
        autoTone,
        minClauseLen: 8,
      });
      for (const seg of segs) {
        builtSegments.push({ prosody: seg, charOffset: runningOffset });
        runningOffset += seg.text.length + 1;
      }
    }

    if (builtSegments.length === 0) {
      return Promise.resolve(false);
    }

    this.generationId++;
    const activeGen = this.generationId;
    this.segments = builtSegments;
    this.currentChunkIndex = 0;
    this.pausedBetweenChunks = false;
    this.activeSettings = { ...merged };
    this.state = 'playing';

    this.callbacks.onStateChange?.('playing', 'manual');
    this.callbacks.onStart?.();
    this.ensureVisibilityRecovery();
    this.startDesktopHeartbeat();

    return new Promise<boolean>((resolve) => {
      this.activeRunResolve = resolve;
      this.speakChunkAt(0, activeGen);
    });
  }

  public pause(): boolean {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    this.clearHeartbeat();
    this.clearWatchdog();
    this.clearResumeVerifyTimer();

    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
      this.pausedBetweenChunks = true;
    } else if (this.isSupported()) {
      try {
        window.speechSynthesis.pause();
      } catch {
        // Ignore browser pause quirks
      }
    }

    this.callbacks.onPause?.();
    this.callbacks.onStateChange?.('paused', 'manual');
    return true;
  }

  public resume(): boolean {
    if (this.state !== 'paused') return false;
    if (!this.isSupported()) return false;

    const activeGen = this.generationId;
    this.state = 'playing';
    this.callbacks.onResume?.();
    this.callbacks.onStateChange?.('playing', 'manual');
    this.ensureVisibilityRecovery();
    this.startDesktopHeartbeat();

    if (this.pausedBetweenChunks) {
      this.pausedBetweenChunks = false;
      this.speakChunkAt(this.currentChunkIndex + 1, activeGen);
      return true;
    }

    const synth = window.speechSynthesis;
    try {
      synth.resume();
    } catch {
      // Fall through to recovery check below
    }

    // Guard against Chromium/mobile bug where speechSynthesis.pause()+resume() stalls or drops the utterance
    this.clearResumeVerifyTimer();
    this.resumeVerifyTimer = window.setTimeout(() => {
      this.resumeVerifyTimer = null;
      if (this.state !== 'playing' || activeGen !== this.generationId) return;
      if (!synth.speaking && !synth.pending) {
        this.speakChunkAt(this.currentChunkIndex, activeGen);
      } else if (synth.paused) {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        this.speakChunkAt(this.currentChunkIndex, activeGen);
      } else {
        const seg = this.segments[this.currentChunkIndex];
        if (seg) {
          this.armWatchdog(seg.prosody.text, activeGen, this.currentChunkIndex);
        }
      }
    }, 320);

    return true;
  }

  public togglePauseResume(): boolean {
    if (this.state === 'playing') return this.pause();
    if (this.state === 'paused') return this.resume();
    return false;
  }

  public stop(): void {
    this.cancelInternal(true);
  }

  public destroy(): void {
    this.detachVisibilityRecovery();
    this.cancelInternal(false);
  }

  private cancelInternal(notify: boolean): void {
    const wasActive = this.state !== 'idle';
    this.generationId++;
    this.state = 'idle';
    this.pausedBetweenChunks = false;
    this.segments = [];
    this.currentChunkIndex = 0;
    this.clearAllTimers();

    if (this.currentUtterance) {
      this.currentUtterance.onstart = null;
      this.currentUtterance.onboundary = null;
      this.currentUtterance.onpause = null;
      this.currentUtterance.onresume = null;
      this.currentUtterance.onend = null;
      this.currentUtterance.onerror = null;
      this.currentUtterance = null;
    }

    if (this.isSupported()) {
      const synth = window.speechSynthesis;
      if (wasActive || synth.speaking || synth.pending || synth.paused) {
        try {
          synth.cancel();
        } catch {
          // ignore cancel errors
        }
      }
    }

    const pendingResolve = this.activeRunResolve;
    this.activeRunResolve = null;
    pendingResolve?.(false);

    if (notify && wasActive) {
      this.callbacks.onStateChange?.('idle', 'manual');
    }
  }

  private speakChunkAt(chunkIdx: number, activeGen: number, restartAttempt = 0): void {
    if (this.state !== 'playing' || activeGen !== this.generationId) return;
    if (!this.isSupported()) return;

    if (chunkIdx >= this.segments.length) {
      this.state = 'idle';
      this.clearAllTimers();
      this.currentUtterance = null;
      const doneResolve = this.activeRunResolve;
      this.activeRunResolve = null;
      this.callbacks.onEnd?.();
      this.callbacks.onStateChange?.('idle', 'complete');
      doneResolve?.(true);
      return;
    }

    this.currentChunkIndex = chunkIdx;
    const item = this.segments[chunkIdx];
    const segment = item.prosody;
    const effective = { ...this.settings, ...this.activeSettings };
    const persona = effective.persona || DEFAULT_PERSONA;
    const binding = resolveVoiceProfileBinding(
      persona,
      effective.studioCategory,
      effective.studioTone
    );
    const effectiveRate = computeEffectiveSpeechRate(
      effective.rate ?? binding.defaultPace,
      binding.rateMultiplier,
      binding.category,
      binding.tone
    );

    const utterance = this.createUtterance(segment.text, effective);
    utterance.rate = Math.max(0.5, Math.min(2.0, utterance.rate * segment.rateFactor));
    utterance.pitch = Math.max(
      0.65,
      Math.min(1.6, utterance.pitch + segment.speechPitchDelta)
    );
    this.currentUtterance = utterance;

    let settled = false;
    let chunkStarted = false;
    this.currentChunkBoundarySeen = false;
    this.nudgedCurrentStall = false;
    this.lastUtteranceActivityAt = Date.now();

    const restartOrAdvanceChunk = (reason: string) => {
      if (settled || activeGen !== this.generationId || this.state !== 'playing') return;
      settled = true;
      this.clearWatchdog();
      this.clearStartVerifyTimer();
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
      if (restartAttempt < MAX_STALL_RECOVERIES) {
        this.callbacks.onWatchdogRecover?.({
          chunkIndex: chunkIdx,
          action: 'restart',
          reason,
        });
        this.speakChunkAt(chunkIdx, activeGen, restartAttempt + 1);
      } else {
        this.speakChunkAt(chunkIdx + 1, activeGen, 0);
      }
    };

    this.armWatchdog(
      segment.text,
      activeGen,
      chunkIdx,
      () => {
        if (settled || activeGen !== this.generationId || this.state !== 'playing') return;
        settled = true;
        this.clearWatchdog();
        this.clearStartVerifyTimer();
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        this.speakChunkAt(chunkIdx + 1, activeGen, 0);
      },
      () => chunkStarted,
      () => settled,
      restartOrAdvanceChunk
    );

    this.clearStartVerifyTimer();
    const startVerifyMs = Math.min(2600, Math.max(300, effective.watchdogStallMs ?? 2600));
    this.startVerifyTimer = window.setTimeout(() => {
      this.startVerifyTimer = null;
      if (settled || chunkStarted || activeGen !== this.generationId || this.state !== 'playing') {
        return;
      }
      const synth = window.speechSynthesis;
      if (synth.paused) {
        try {
          synth.resume();
          this.lastUtteranceActivityAt = Date.now();
          this.callbacks.onWatchdogRecover?.({
            chunkIndex: chunkIdx,
            action: 'resume',
            reason: 'start-paused',
          });
        } catch {
          restartOrAdvanceChunk('start-resume-failed');
        }
      } else if (!synth.speaking && !synth.pending) {
        restartOrAdvanceChunk('start-dropped');
      }
    }, startVerifyMs);

    utterance.onstart = () => {
      chunkStarted = true;
      this.lastUtteranceActivityAt = Date.now();
      this.nudgedCurrentStall = false;
      this.clearStartVerifyTimer();
      if (activeGen !== this.generationId || this.state !== 'playing') return;
      if (restartAttempt === 0) {
        this.callbacks.onChunkStart?.(chunkIdx, this.segments.length, segment.text);
      }
    };

    utterance.onboundary = (event) => {
      this.currentChunkBoundarySeen = true;
      this.lastUtteranceActivityAt = Date.now();
      this.nudgedCurrentStall = false;
      if (activeGen !== this.generationId || this.state !== 'playing') return;
      if (typeof event.charIndex !== 'number') return;
      this.callbacks.onBoundary?.({
        charIndex: event.charIndex,
        charLength: typeof event.charLength === 'number' ? event.charLength : 0,
        overallCharIndex: item.charOffset + event.charIndex,
        chunkIndex: chunkIdx,
        chunkText: segment.text,
      });
    };

    utterance.onresume = () => {
      this.lastUtteranceActivityAt = Date.now();
      if (activeGen !== this.generationId) return;
      this.clearResumeVerifyTimer();
    };

    utterance.onend = () => {
      this.clearWatchdog();
      this.clearStartVerifyTimer();
      this.clearResumeVerifyTimer();
      if (settled || activeGen !== this.generationId) return;
      settled = true;
      if (this.currentUtterance === utterance) this.currentUtterance = null;
      if (this.state !== 'playing') return;

      if (chunkIdx < this.segments.length - 1) {
        const pauseMs = Math.round(
          segment.pauseAfterMs / Math.max(0.75, Math.min(1.5, effectiveRate))
        );
        if (pauseMs <= 0) {
          this.speakChunkAt(chunkIdx + 1, activeGen, 0);
          return;
        }
        this.pauseTimer = window.setTimeout(() => {
          this.pauseTimer = null;
          if (this.state !== 'playing' || activeGen !== this.generationId) return;
          this.speakChunkAt(chunkIdx + 1, activeGen, 0);
        }, pauseMs);
      } else {
        this.speakChunkAt(chunkIdx + 1, activeGen, 0);
      }
    };

    utterance.onerror = (event) => {
      this.clearWatchdog();
      this.clearStartVerifyTimer();
      this.clearResumeVerifyTimer();
      if (settled || activeGen !== this.generationId) return;
      const errCode = (event as SpeechSynthesisErrorEvent | undefined)?.error || 'unknown';
      if (errCode === 'canceled' || errCode === 'interrupted') {
        settled = true;
        return;
      }
      settled = true;
      if (this.currentUtterance === utterance) this.currentUtterance = null;
      this.callbacks.onError?.(new Error(`SpeechSynthesis error: ${errCode}`));
      if (this.state !== 'playing') return;
      this.pauseTimer = window.setTimeout(() => {
        this.pauseTimer = null;
        if (this.state === 'playing' && activeGen === this.generationId) {
          if (restartAttempt < 1) {
            this.speakChunkAt(chunkIdx, activeGen, restartAttempt + 1);
          } else {
            this.speakChunkAt(chunkIdx + 1, activeGen, 0);
          }
        }
      }, 150);
    };

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utterance);
    } catch (err) {
      this.clearWatchdog();
      this.clearStartVerifyTimer();
      if (!settled) {
        settled = true;
        this.callbacks.onError?.(
          err instanceof Error ? err : new Error('Failed to start SpeechSynthesis')
        );
        if (this.state === 'playing' && activeGen === this.generationId) {
          this.pauseTimer = window.setTimeout(() => {
            this.pauseTimer = null;
            this.speakChunkAt(chunkIdx + 1, activeGen, 0);
          }, 250);
        }
      }
    }
  }

  private armWatchdog(
    chunkText: string,
    activeGen: number,
    chunkIdx: number,
    onTimeout?: () => void,
    hasStarted?: () => boolean,
    isSettled?: () => boolean,
    onStallRestart?: (reason: string) => void
  ): void {
    this.clearWatchdog();
    const rate = Math.max(0.5, this.settings.rate ?? 0.9);
    const timeoutMs = Math.max(
      10000,
      Math.round((chunkText.length / rate) * 180) + 4500
    );
    this.watchdogTimer = window.setTimeout(() => {
      this.watchdogTimer = null;
      if (this.state !== 'playing' || activeGen !== this.generationId) return;
      if (onTimeout) {
        onTimeout();
      } else {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        this.speakChunkAt(chunkIdx + 1, activeGen, 0);
      }
    }, timeoutMs);

    const checkIntervalMs = Math.max(25, this.settings.watchdogCheckIntervalMs ?? 1000);
    const stallMs = Math.max(150, this.settings.watchdogStallMs ?? 4500);
    const isAndroid =
      typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

    this.watchdogIntervalTimer = window.setInterval(() => {
      if (
        this.state !== 'playing' ||
        activeGen !== this.generationId ||
        this.pauseTimer !== null ||
        this.pausedBetweenChunks ||
        isSettled?.()
      ) {
        return;
      }
      if (!this.isSupported()) return;

      const synth = window.speechSynthesis;
      const idleMs = Date.now() - this.lastUtteranceActivityAt;
      const started = hasStarted ? hasStarted() : true;

      // 1. Paused unexpectedly while playback state is still playing -> immediate resume
      if (synth.paused) {
        try {
          synth.resume();
          this.callbacks.onWatchdogRecover?.({
            chunkIndex: chunkIdx,
            action: 'resume',
            reason: 'paused-while-playing',
          });
          this.lastUtteranceActivityAt = Date.now();
          if (!this.nudgedCurrentStall) {
            this.nudgedCurrentStall = true;
            return;
          }
        } catch {
          // Fall through to restart
        }
        onStallRestart?.('resume-failed');
        return;
      }

      // 2. Utterance silently dropped by Chrome/Android mid-sentence -> restart current chunk immediately
      if (started && !synth.speaking && !synth.pending) {
        onStallRestart?.('dropped-mid-sentence');
        return;
      }

      // 3. Stalled before firing onstart
      if (!started && idleMs >= Math.min(2600, stallMs)) {
        onStallRestart?.('unstarted-stall');
        return;
      }

      // 4. Mid-sentence boundary stall (voices with onboundary events) or long un-nudged stall
      if (started && this.currentChunkBoundarySeen && idleMs >= stallMs) {
        if (!this.nudgedCurrentStall) {
          this.nudgedCurrentStall = true;
          try {
            if (!isAndroid && synth.speaking) {
              synth.pause();
            }
            synth.resume();
            this.callbacks.onWatchdogRecover?.({
              chunkIndex: chunkIdx,
              action: 'resume',
              reason: 'boundary-stall-nudge',
            });
            return;
          } catch {
            // Restart below
          }
        }
        if (idleMs >= stallMs + Math.min(2000, stallMs)) {
          onStallRestart?.('boundary-stall-restart');
        }
      }
    }, checkIntervalMs);
  }

  private startDesktopHeartbeat(): void {
    const isAndroid =
      typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
    this.clearHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.state !== 'playing' || !this.isSupported()) return;
      const synth = window.speechSynthesis;
      if (synth.paused) {
        try {
          synth.resume();
          this.lastUtteranceActivityAt = Date.now();
        } catch {
          // ignore
        }
        return;
      }
      if (!isAndroid && synth.speaking) {
        try {
          synth.pause();
          synth.resume();
          this.lastUtteranceActivityAt = Date.now();
        } catch {
          // ignore
        }
      }
    }, 9500);
  }

  private ensureVisibilityRecovery(): void {
    if (typeof document === 'undefined' || this.visibilityListener) return;
    this.visibilityListener = () => {
      if (this.state !== 'playing' || !this.isSupported()) return;
      if (this.pauseTimer !== null || this.pausedBetweenChunks) return;
      const synth = window.speechSynthesis;
      try {
        if (synth.paused) {
          synth.resume();
          this.lastUtteranceActivityAt = Date.now();
        } else if (!synth.speaking && !synth.pending && this.currentChunkIndex < this.segments.length) {
          this.speakChunkAt(this.currentChunkIndex, this.generationId, 0);
        }
      } catch {
        // ignore visibility transition errors
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private detachVisibilityRecovery(): void {
    if (typeof document !== 'undefined' && this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.watchdogIntervalTimer !== null) {
      window.clearInterval(this.watchdogIntervalTimer);
      this.watchdogIntervalTimer = null;
    }
  }

  private clearStartVerifyTimer(): void {
    if (this.startVerifyTimer !== null) {
      window.clearTimeout(this.startVerifyTimer);
      this.startVerifyTimer = null;
    }
  }

  private clearResumeVerifyTimer(): void {
    if (this.resumeVerifyTimer !== null) {
      window.clearTimeout(this.resumeVerifyTimer);
      this.resumeVerifyTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearHeartbeat();
    this.clearWatchdog();
    this.clearStartVerifyTimer();
    this.clearResumeVerifyTimer();
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }
}

export const speechSynthesisService = new SpeechSynthesisService();
