import {
  DEFAULT_VOICE_PERSONAS,
  resolveVoiceProfileBinding,
} from './customizationStore';
import {
  computeEffectiveSpeechRate,
  isSpeakableChunk,
  MAX_EFFECTIVE_SPEECH_RATE,
  MIN_EFFECTIVE_SPEECH_RATE,
  resolveFixedSpeechLangCode,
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
  prosodyPitchDelta?: number;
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

export const ROBOTIC_VOICE_REGEX =
  /espeak|mbrola|festival|flite|pico|rhvoice|sapi4|sapi5|speech[\s_-]?dispatcher|svox|nvda|orca|robotic|\bsynth\b/i;

const LEGACY_ROBOTIC_DESKTOP_VOICE_REGEX =
  /\b(?:kalpana|heera|hemant|ravi|zira|hazel|mark|george)\b|microsoft\s+david\b/i;

export function isRoboticSpeechVoice(name: string): boolean {
  const clean = name || '';
  if (ROBOTIC_VOICE_REGEX.test(clean)) return true;
  if (LEGACY_ROBOTIC_DESKTOP_VOICE_REGEX.test(clean) && !/natural|online/i.test(clean)) {
    return true;
  }
  return false;
}

const FEMALE_VOICE_HINT_REGEX =
  /\b(female|woman|girl)\b|zainab|layla|meera|kavya|ananya|diya|tara|naina|zephyr|kore|aoede|vindemiatrix|aria|swara|neerja|kalpana|lekha|heera|jenny|samantha|zira|hazel|susan|karen|moira|tessa|serena|victoria|kate|emma|salli|joanna|kendra|kimberly|ivy|uzma|salma|fatima|zariyah|google हिन्दी/i;

const MALE_VOICE_HINT_REGEX =
  /\b(male|man|boy)\b|tariq|umar|aarav|kabir|rohan|vihaan|antariksh|puck|fenrir|charon|orus|hemant|prabhat|madhur|ravi|david|daniel|mark|guy|george|arthur|alex|oliver|brian|matthew|joey|justin|asad|faiz|hamed|majed|hamza/i;

const INDIC_BASE_LANGS = new Set([
  'hi',
  'mr',
  'ne',
  'bn',
  'gu',
  'pa',
  'ta',
  'te',
  'kn',
  'ml',
  'or',
  'as',
  'sa',
  'sd',
]);

function detectSpeechVoiceGender(name: string): 'female' | 'male' | 'unknown' {
  const clean = name || '';
  if (FEMALE_VOICE_HINT_REGEX.test(clean) && !/\b(male|man|boy)\b/i.test(clean)) {
    return 'female';
  }
  if (MALE_VOICE_HINT_REGEX.test(clean)) {
    return 'male';
  }
  return 'unknown';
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
    if (isRoboticSpeechVoice(v.name)) continue;
    const dedupKey = `${v.voiceURI}::${v.lang.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const isNeural =
      !v.localService || /natural|online|google|wavenet|studio|swara|madhur|prabhat|neerja|lekha|jenny|aria/i.test(v.name);
    const regionTag = v.localService ? 'Device' : 'Natural';
    const cleanLang = v.lang.replace('-', '_');
    const shortName = v.name
      .replace(/Microsoft |Google |Apple /i, '')
      .replace(/Online \(Natural\)/i, 'Natural')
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
  persona: VoicePersona = DEFAULT_PERSONA,
  studioCategory?: StudioVoiceCategory,
  studioTone?: StudioTone
): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  // 1. Honor explicit locked voiceURI / voiceName strictly with zero fallback
  if (selectedVoiceURI) {
    const normalizedUri = selectedVoiceURI.trim();
    const chosen =
      voices.find((v) => v.voiceURI === normalizedUri) ||
      voices.find((v) => v.name === normalizedUri);
    return chosen || null;
  }

  // 2. Globally exclude robotic engines; never fall back to robotic synths
  const nonRobotic = voices.filter((v) => !isRoboticSpeechVoice(v.name));
  if (nonRobotic.length === 0) return null;
  const eligible = nonRobotic;

  const targetLangLower = (speechLang || 'en-US').toLowerCase();
  const targetBase = targetLangLower.split(/[-_]/)[0] || 'en';
  const binding = resolveVoiceProfileBinding(persona, studioCategory, studioTone);
  const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const exactVoiceRegex = new RegExp(
    `\\b(${[binding.voiceName, binding.neuralVoiceName]
      .filter((s) => Boolean(s && s.trim()))
      .map((s) => escapeRegExp(s.trim()))
      .join('|')})\\b`,
    'i'
  );

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const vLang = (v.lang || '').toLowerCase();
    const vBase = vLang.split(/[-_]/)[0] || '';
    const vName = v.name || '';
    const vNameLower = vName.toLowerCase();
    const vUriLower = (v.voiceURI || '').toLowerCase();

    let score = 0;

    // Language closeness tier (primary deterministic axis)
    if (vLang === targetLangLower) {
      score += 3000;
    } else if (vBase === targetBase) {
      score += 2200;
    } else if (INDIC_BASE_LANGS.has(targetBase)) {
      if (vLang === 'hi-in' || vBase === 'hi') score += 950;
      else if (vLang === 'en-in') score += 800;
      else if (vBase === 'en') score += 550;
    } else if (targetBase === 'ur') {
      if (vLang === 'hi-in' || vBase === 'hi') score += 1100;
      else if (vBase === 'ar') score += 750;
      else if (vBase === 'en') score += 550;
    } else if (targetBase === 'ar' || targetBase === 'fa') {
      if (vBase === 'ur' || vBase === 'ar' || vBase === 'fa') score += 900;
      else if (vBase === 'en') score += 500;
    } else if (vBase === 'en') {
      score += 550;
    }

    // Strict persona/neural name match
    if (exactVoiceRegex.test(vNameLower) || exactVoiceRegex.test(vUriLower)) {
      score += 1200;
    }

    // Role preference list order (e.g. Swara/Neerja/Jenny for Female Teacher, Daniel/Prabhat for Narrator)
    for (let idx = 0; idx < binding.preferredSystemVoiceNames.length; idx++) {
      const hint = binding.preferredSystemVoiceNames[idx].toLowerCase();
      if (hint && (vNameLower.includes(hint) || vUriLower.includes(hint))) {
        score += Math.max(80, 480 - idx * 35);
        break;
      }
    }

    // Strict gender alignment (never pick opposite gender unless no choice exists)
    const detectedGender = detectSpeechVoiceGender(vName);
    if (detectedGender === binding.gender) {
      score += 700;
    } else if (detectedGender !== 'unknown' && detectedGender !== binding.gender) {
      score -= 900;
    }

    // Natural & voice mode fidelity
    const isNatural =
      !v.localService ||
      /natural|online|google|apple|microsoft|wavenet|studio|neural|swara|madhur|prabhat|neerja|lekha|jenny|aria|guy|daniel|samantha/i.test(
        vName
      );
    if (voiceMode === 'neural') {
      if (isNatural) score += 260;
    } else {
      if (v.localService) score += 220;
      if (isNatural) score += 100;
    }

    // Subtle role cadence affinity
    if (binding.roleProfile === 'narrator') {
      if (/aria|charon|daniel|george|arthur|prabhat|samantha|moira|tessa|deep|narrator/i.test(vName)) {
        score += 90;
      }
    } else if (binding.roleProfile === 'teacher') {
      if (/swara|neerja|jenny|orus|prabhat|madhur|samantha|karen|zira|teacher/i.test(vName)) {
        score += 90;
      }
    } else if (/kore|neerja|jenny|guy|mark|google|balanced/i.test(vName)) {
      score += 90;
    }

    return score;
  };

  const ranked = [...eligible].sort((a, b) => {
    const scoreDiff = scoreVoice(b) - scoreVoice(a);
    if (scoreDiff !== 0) return scoreDiff;
    if (a.localService !== b.localService) return a.localService ? 1 : -1;
    const uriCmp = (a.voiceURI || '').localeCompare(b.voiceURI || '');
    if (uriCmp !== 0) return uriCmp;
    return (a.name || '').localeCompare(b.name || '');
  });

  return ranked[0] || null;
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
  const langCode = resolveFixedSpeechLangCode(settings.lang || 'en-US');
  const speechLang = resolveSpeechLang(langCode);

  const rawRate = settings.rate ?? binding.defaultPace;
  const effectiveRate = computeEffectiveSpeechRate(
    rawRate,
    binding.rateMultiplier,
    binding.category,
    binding.tone
  );
  const prosodyDelta =
    typeof settings.prosodyPitchDelta === 'number' && Number.isFinite(settings.prosodyPitchDelta)
      ? settings.prosodyPitchDelta
      : 0;
  const effectivePitch = Math.max(0.94, Math.min(1.08, 1.0 + prosodyDelta));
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
          persona,
          binding.category,
          binding.tone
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
  private lockedVoice: SpeechSynthesisVoice | null = null;
  private sessionLockedVoice: SpeechSynthesisVoice | null = null;
  private sessionLockedVoiceURI: string | null = null;
  private sessionLockScopeKey: string | null = null;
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

  public getLockedVoiceURI(): string | null {
    return this.sessionLockedVoiceURI || this.lockedVoice?.voiceURI || null;
  }

  public clearSessionLock(): void {
    this.sessionLockedVoice = null;
    this.sessionLockedVoiceURI = null;
    this.sessionLockScopeKey = null;
    this.lockedVoice = null;
  }

  private computeSessionScopeKey(s: SpeechSynthesisSettings): string {
    return [
      s.voiceMode || 'neural',
      (s.voiceURI || '').trim(),
      s.persona?.id || DEFAULT_PERSONA.id,
      s.studioCategory || '',
      s.studioTone || '',
    ].join('::');
  }

  private syncSessionLockForIncomingSettings(s: SpeechSynthesisSettings): void {
    const nextScope = this.computeSessionScopeKey(s);
    if (s.voice !== undefined) {
      const incomingUri = s.voice?.voiceURI || null;
      if (incomingUri !== this.sessionLockedVoiceURI) {
        this.sessionLockedVoice = s.voice ?? null;
        this.sessionLockedVoiceURI = incomingUri;
        this.sessionLockScopeKey = nextScope;
      }
      return;
    }
    if (this.sessionLockScopeKey && this.sessionLockScopeKey !== nextScope) {
      this.sessionLockedVoice = null;
      this.sessionLockedVoiceURI = null;
      this.sessionLockScopeKey = null;
      this.lockedVoice = null;
    }
  }

  private resolveLockedSessionVoice(s: SpeechSynthesisSettings): SpeechSynthesisVoice | null {
    if (!this.isSupported()) return null;
    const nextScope = this.computeSessionScopeKey(s);
    if (s.voice !== undefined) {
      this.sessionLockedVoice = s.voice;
      this.sessionLockedVoiceURI = s.voice?.voiceURI || null;
      this.sessionLockScopeKey = nextScope;
      return s.voice;
    }

    const voices = window.speechSynthesis.getVoices();
    const targetUri = this.sessionLockedVoiceURI || (s.voiceURI ? s.voiceURI.trim() : null);
    if (targetUri) {
      const match =
        voices.find((v) => v.voiceURI === targetUri) ||
        voices.find((v) => v.name === targetUri) ||
        null;
      if (match) {
        this.sessionLockedVoice = match;
        this.sessionLockedVoiceURI = match.voiceURI;
        this.sessionLockScopeKey = nextScope;
        return match;
      }
      if (voices.length === 0 && this.sessionLockedVoice?.voiceURI === targetUri) {
        return this.sessionLockedVoice;
      }
      // Zero fallback policy: requested/locked voice URI missing -> never substitute another voice
      return null;
    }

    const picked = pickBestSpeechVoice(
      resolveSpeechLang(s.lang || 'en-US'),
      s.voiceMode || 'neural',
      null,
      s.persona || DEFAULT_PERSONA,
      s.studioCategory,
      s.studioTone
    );
    if (picked) {
      this.sessionLockedVoice = picked;
      this.sessionLockedVoiceURI = picked.voiceURI;
      this.sessionLockScopeKey = nextScope;
    }
    return picked;
  }

  public configure(settings: SpeechSynthesisSettings): void {
    const merged = { ...this.settings, ...settings };
    this.syncSessionLockForIncomingSettings(merged);
    this.settings = merged;
    if (this.state !== 'idle') {
      this.activeSettings = { ...this.activeSettings, ...settings };
    }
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
    const hasCustomVoiceAxis = Boolean(
      settingsOverride &&
        (settingsOverride.voice !== undefined ||
          settingsOverride.voiceURI !== undefined ||
          settingsOverride.lang !== undefined ||
          settingsOverride.voiceMode !== undefined ||
          settingsOverride.persona !== undefined ||
          settingsOverride.studioCategory !== undefined ||
          settingsOverride.studioTone !== undefined)
    );
    if (!hasCustomVoiceAxis && this.sessionLockedVoiceURI) {
      return this.resolveLockedSessionVoice(merged);
    }
    if (merged.voice !== undefined) return merged.voice;
    return pickBestSpeechVoice(
      resolveSpeechLang(resolveFixedSpeechLangCode(merged.lang || 'en-US')),
      merged.voiceMode || 'neural',
      merged.voiceURI ?? null,
      merged.persona || DEFAULT_PERSONA,
      merged.studioCategory,
      merged.studioTone
    );
  }

  public createUtterance(
    text: string,
    settingsOverride?: SpeechSynthesisSettings
  ): SpeechSynthesisUtterance {
    const merged = { ...this.settings, ...settingsOverride };
    const resolvedVoice = this.selectVoice(settingsOverride);
    return createSpeechUtterance(text, {
      ...merged,
      voice: resolvedVoice,
      voiceURI: resolvedVoice?.voiceURI || merged.voiceURI || null,
    });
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
    this.syncSessionLockForIncomingSettings(merged);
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
    const expressive = binding.expressive ?? true;
    const autoTone = merged.autoTone ?? true;
    const finePunctuation = merged.finePunctuation ?? true;
    const maxLen = merged.maxChunkLength ?? 165;
    const effectiveLang = resolveFixedSpeechLangCode(merged.lang || 'en');
    const resolvedVoice = this.resolveLockedSessionVoice({ ...merged, lang: effectiveLang });
    if (!resolvedVoice) {
      this.callbacks.onError?.(
        new Error('Locked speech voice unavailable; refusing fallback to system default voice.')
      );
      return Promise.resolve(false);
    }
    this.lockedVoice = resolvedVoice;

    const builtSegments: InternalSegment[] = [];
    let runningOffset = 0;

    for (const part of parts) {
      const segs = splitProsodySegments(part, maxLen, effectiveLang, {
        finePunctuation,
        expressive,
        autoTone,
        continuous: false,
        minClauseLen: 36,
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
    this.activeSettings = {
      ...merged,
      lang: effectiveLang,
      autoTone,
      finePunctuation,
      voice: resolvedVoice,
      voiceURI: resolvedVoice.voiceURI,
    };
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
    const effectiveVoice =
      this.lockedVoice ?? this.resolveLockedSessionVoice(this.activeSettings);
    if (!effectiveVoice) {
      this.state = 'idle';
      this.clearAllTimers();
      this.currentUtterance = null;
      const failResolve = this.activeRunResolve;
      this.activeRunResolve = null;
      this.callbacks.onError?.(
        new Error('Locked speech voice unavailable; refusing OS default fallback.')
      );
      this.callbacks.onStateChange?.('idle', 'system');
      failResolve?.(false);
      return;
    }
    this.lockedVoice = effectiveVoice;
    const effective = {
      ...this.settings,
      ...this.activeSettings,
      voice: effectiveVoice,
      voiceURI: effectiveVoice.voiceURI,
    };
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

    const prevUtterance = this.currentUtterance;
    if (prevUtterance) {
      prevUtterance.onstart = null;
      prevUtterance.onboundary = null;
      prevUtterance.onpause = null;
      prevUtterance.onresume = null;
      prevUtterance.onend = null;
      prevUtterance.onerror = null;
    }

    const modulatedRawRate = Math.max(
      MIN_EFFECTIVE_SPEECH_RATE,
      Math.min(
        MAX_EFFECTIVE_SPEECH_RATE,
        (effective.rate ?? binding.defaultPace) * (segment.rateFactor ?? 1.0)
      )
    );
    const utterance = createSpeechUtterance(segment.text, {
      ...effective,
      pitch: 1.0,
      prosodyPitchDelta: effective.autoTone ? segment.speechPitchDelta ?? 0 : 0,
      rate: modulatedRawRate,
    });
    utterance.voice = effectiveVoice;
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
          segment.pauseAfterMs /
            Math.max(MIN_EFFECTIVE_SPEECH_RATE, Math.min(MAX_EFFECTIVE_SPEECH_RATE, effectiveRate))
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
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending || synth.paused) {
        synth.cancel();
      }
      if (synth.paused) {
        synth.resume();
      }
      synth.speak(utterance);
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
            if (synth.paused) {
              synth.resume();
            }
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
