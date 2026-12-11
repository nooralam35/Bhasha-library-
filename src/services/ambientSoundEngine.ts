import type { AmbientSoundSettings } from '../types';
import {
  resumeBackgroundKeepAliveIfActive,
  setBackgroundAudioKeepAlive,
} from './mediaSessionManager';

export type AmbientChannelId = 'rain' | 'library' | 'fireplace';

export const DEFAULT_AMBIENT_SETTINGS: AmbientSoundSettings = {
  enabled: false,
  onlyDuringNarration: true,
  rain: 0.4,
  library: 0.25,
  fireplace: 0.35,
};

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

// Deterministic PRNG so buffers are consistent, reproducible, and gentle
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Smooth loop crossfade on the final `fadeSamples` frames so buffer loops click-free
function applySeamlessLoopCrossfade(channel: Float32Array, fadeSamples: number): void {
  const len = channel.length;
  const fade = Math.min(fadeSamples, Math.floor(len / 4));
  if (fade <= 1) return;
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const head = channel[i];
    const tail = channel[len - fade + i];
    // Equal-power-like linear blend between tail and start
    channel[i] = head * t + tail * (1 - t);
  }
}

function buildRainBuffer(ctx: AudioContext): AudioBuffer {
  const durationSec = 6;
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buf = ctx.createBuffer(2, length, sampleRate);
  const fadeSamples = Math.floor(sampleRate * 0.35);

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    const rng = createRng(104729 + ch * 7919);

    // Pink noise state (Paul Kellet's warm filter)
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    // Gentle band-limited drizzle modulation
    const modFreq = 0.33 + ch * 0.05;
    for (let i = 0; i < length; i++) {
      const white = rng() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
      b6 = white * 0.115926;

      const swell = 0.9 + 0.1 * Math.sin((2 * Math.PI * modFreq * i) / sampleRate);
      data[i] = pink * swell;
    }

    // Add soft raindrop transients scattered naturally
    const dropCount = 78;
    for (let d = 0; d < dropCount; d++) {
      const start = Math.floor(rng() * (length - Math.floor(sampleRate * 0.08)));
      const dropLen = Math.floor(sampleRate * (0.012 + rng() * 0.025));
      const freq = 900 + rng() * 1400;
      const amp = 0.045 + rng() * 0.055;
      for (let j = 0; j < dropLen && start + j < length; j++) {
        const env = Math.exp(-j / (dropLen * 0.24));
        const tone = Math.sin((2 * Math.PI * freq * j) / sampleRate);
        data[start + j] += tone * env * amp;
      }
    }

    applySeamlessLoopCrossfade(data, fadeSamples);
  }

  return buf;
}

function buildLibraryMurmurBuffer(ctx: AudioContext): AudioBuffer {
  const durationSec = 8;
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buf = ctx.createBuffer(2, length, sampleRate);
  const fadeSamples = Math.floor(sampleRate * 0.45);

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    const rng = createRng(33199 + ch * 5113);

    let brown = 0;
    let lp1 = 0;
    let lp2 = 0;
    let hp = 0;
    let prevIn = 0;

    // Slow conversational murmur envelope waves (unintelligible distant room warmth)
    const phaseOffset = ch * 1.4;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const w1 = rng() * 2 - 1;
      const w2 = rng() * 2 - 1;

      // Soft warm room tone (low brown noise)
      brown = (brown + 0.018 * w1) / 1.018;

      // Filtered murmur chatter modulated by natural slow speech cadence waves
      const speechEnv =
        Math.max(0, Math.sin(2 * Math.PI * 0.25 * t + phaseOffset)) * 0.55 +
        Math.max(0, Math.sin(2 * Math.PI * 0.625 * t + phaseOffset * 2.1)) * 0.45;
      const syllableMod = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.2 * t + ch);

      // Simple two-stage lowpass around ~480Hz + highpass ~90Hz for muffled room murmur
      lp1 = lp1 + 0.068 * (w2 - lp1);
      lp2 = lp2 + 0.068 * (lp1 - lp2);
      hp = 0.988 * (hp + lp2 - prevIn);
      prevIn = lp2;

      data[i] = brown * 0.48 + hp * speechEnv * syllableMod * 0.52;
    }

    // Subtle soft page turns (quiet brushed air bursts every few seconds)
    const pageTurnPositions = ch === 0 ? [1.6, 5.4] : [3.2, 6.9];
    for (const sec of pageTurnPositions) {
      const start = Math.floor(sec * sampleRate);
      const dur = Math.floor(0.18 * sampleRate);
      let swishLp = 0;
      for (let j = 0; j < dur && start + j < length; j++) {
        const u = j / dur;
        const env = Math.sin(Math.PI * u) * (0.65 + 0.35 * Math.sin(2 * Math.PI * 14 * u));
        const noise = rng() * 2 - 1;
        swishLp = swishLp + 0.18 * (noise - swishLp);
        data[start + j] += swishLp * env * 0.075;
      }
    }

    applySeamlessLoopCrossfade(data, fadeSamples);
  }

  return buf;
}

function buildFireplaceBuffer(ctx: AudioContext): AudioBuffer {
  const durationSec = 7;
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buf = ctx.createBuffer(2, length, sampleRate);
  const fadeSamples = Math.floor(sampleRate * 0.4);

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    const rng = createRng(88211 + ch * 6311);

    // Deep warm flame roar (brown noise with slow organic draft swell)
    let brown = 0;
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const white = rng() * 2 - 1;
      brown = (brown + 0.025 * white) / 1.025;
      lp = lp + 0.045 * (brown - lp);
      const draft =
        0.78 +
        0.14 * Math.sin(2 * Math.PI * (2 / 7) * t + ch) +
        0.08 * Math.sin(2 * Math.PI * (5 / 7) * t + 1.1);
      data[i] = lp * draft * 1.35;
    }

    // Crisp timber crackles & ember pops
    const popCount = 56;
    for (let p = 0; p < popCount; p++) {
      const start = Math.floor(rng() * (length - Math.floor(sampleRate * 0.05)));
      const isSharpPop = rng() > 0.35;
      const popLen = Math.floor(sampleRate * (isSharpPop ? 0.006 + rng() * 0.012 : 0.015 + rng() * 0.025));
      const amp = isSharpPop ? 0.14 + rng() * 0.22 : 0.07 + rng() * 0.1;
      const resFreq = isSharpPop ? 1400 + rng() * 2200 : 520 + rng() * 680;
      let prev = 0;
      for (let j = 0; j < popLen && start + j < length; j++) {
        const env = Math.exp(-j / (popLen * 0.22));
        const impulse =
          0.65 * Math.sin((2 * Math.PI * resFreq * j) / sampleRate) +
          0.35 * (rng() * 2 - 1);
        const filtered = impulse - 0.5 * prev;
        prev = impulse;
        data[start + j] += filtered * env * amp;
      }
    }

    applySeamlessLoopCrossfade(data, fadeSamples);
  }

  return buf;
}

class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private channels: Record<
    AmbientChannelId,
    {
      buffer: AudioBuffer | null;
      source: AudioBufferSourceNode | null;
      filter: BiquadFilterNode | null;
      gain: GainNode | null;
      lfo: OscillatorNode | null;
      lfoGain: GainNode | null;
    }
  > = {
    rain: { buffer: null, source: null, filter: null, gain: null, lfo: null, lfoGain: null },
    library: { buffer: null, source: null, filter: null, gain: null, lfo: null, lfoGain: null },
    fireplace: { buffer: null, source: null, filter: null, gain: null, lfo: null, lfoGain: null },
  };
  private isRunning = false;
  private settings: AmbientSoundSettings = { ...DEFAULT_AMBIENT_SETTINGS };
  private isNarrationPlaying = false;
  private stopTimeoutId: number | null = null;
  private visibilityListener: (() => void) | null = null;

  private ensureVisibilityListener(): void {
    if (typeof document === 'undefined' || this.visibilityListener) return;
    this.visibilityListener = () => {
      if (!this.shouldBeAudible()) return;
      resumeBackgroundKeepAliveIfActive();
      if (this.ctx) {
        const st = this.ctx.state as string;
        if (st === 'suspended' || st === 'interrupted') {
          this.ctx.resume().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
      this.channels.rain.buffer = null;
      this.channels.library.buffer = null;
      this.channels.fireplace.buffer = null;
    }

    return this.ctx;
  }

  private startSourcesIfNeeded(): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return false;

    this.ensureVisibilityListener();
    const ctxState = ctx.state as string;
    if (ctxState === 'suspended' || ctxState === 'interrupted') {
      ctx.resume().catch(() => {});
    }

    if (this.stopTimeoutId !== null) {
      window.clearTimeout(this.stopTimeoutId);
      this.stopTimeoutId = null;
    }

    if (this.isRunning) return true;

    const now = ctx.currentTime;

    // 1. Rain chain: pink-noise rain -> gentle lowpass (1850Hz) -> channel gain -> master
    if (!this.channels.rain.buffer) {
      this.channels.rain.buffer = buildRainBuffer(ctx);
    }
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.channels.rain.buffer;
    rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.setValueAtTime(1850, now);
    rainFilter.Q.setValueAtTime(0.65, now);
    const rainGain = ctx.createGain();
    rainGain.gain.setValueAtTime(this.computeChannelGain('rain'), now);
    rainSrc.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(this.masterGain);
    rainSrc.start(now);
    this.channels.rain.source = rainSrc;
    this.channels.rain.filter = rainFilter;
    this.channels.rain.gain = rainGain;

    // 2. Library murmur chain: warm room murmur -> lowpass (950Hz) -> channel gain -> master
    if (!this.channels.library.buffer) {
      this.channels.library.buffer = buildLibraryMurmurBuffer(ctx);
    }
    const libSrc = ctx.createBufferSource();
    libSrc.buffer = this.channels.library.buffer;
    libSrc.loop = true;
    const libFilter = ctx.createBiquadFilter();
    libFilter.type = 'lowpass';
    libFilter.frequency.setValueAtTime(1150, now);
    libFilter.Q.setValueAtTime(0.5, now);
    const libGain = ctx.createGain();
    libGain.gain.setValueAtTime(this.computeChannelGain('library'), now);
    libSrc.connect(libFilter);
    libFilter.connect(libGain);
    libGain.connect(this.masterGain);
    libSrc.start(now);
    this.channels.library.source = libSrc;
    this.channels.library.filter = libFilter;
    this.channels.library.gain = libGain;

    // 3. Fireplace crackle chain: warm ember rumble & crackle -> subtle presence shelf -> gain -> master
    if (!this.channels.fireplace.buffer) {
      this.channels.fireplace.buffer = buildFireplaceBuffer(ctx);
    }
    const fireSrc = ctx.createBufferSource();
    fireSrc.buffer = this.channels.fireplace.buffer;
    fireSrc.loop = true;
    const fireFilter = ctx.createBiquadFilter();
    fireFilter.type = 'lowshelf';
    fireFilter.frequency.setValueAtTime(280, now);
    fireFilter.gain.setValueAtTime(2.5, now);
    const fireGain = ctx.createGain();
    fireGain.gain.setValueAtTime(this.computeChannelGain('fireplace'), now);
    fireSrc.connect(fireFilter);
    fireFilter.connect(fireGain);
    fireGain.connect(this.masterGain);
    fireSrc.start(now);
    this.channels.fireplace.source = fireSrc;
    this.channels.fireplace.filter = fireFilter;
    this.channels.fireplace.gain = fireGain;

    this.isRunning = true;
    return true;
  }

  private teardownSources(): void {
    const ids: AmbientChannelId[] = ['rain', 'library', 'fireplace'];
    for (const id of ids) {
      const ch = this.channels[id];
      try {
        ch.source?.stop();
      } catch {
        // already stopped
      }
      try {
        ch.source?.disconnect();
        ch.filter?.disconnect();
        ch.gain?.disconnect();
        ch.lfo?.stop();
        ch.lfo?.disconnect();
        ch.lfoGain?.disconnect();
      } catch {
        // ignore disconnect errors
      }
      ch.source = null;
      ch.filter = null;
      ch.gain = null;
      ch.lfo = null;
      ch.lfoGain = null;
    }
    this.isRunning = false;
  }

  private computeChannelGain(id: AmbientChannelId): number {
    const raw = clamp01(this.settings[id]);
    // Quadratic taper feels natural for human ear and keeps narration intelligible
    const shaped = raw * raw;
    if (id === 'rain') return shaped * 0.42;
    if (id === 'library') return shaped * 0.46;
    return shaped * 0.52;
  }

  private shouldBeAudible(): boolean {
    if (!this.settings.enabled) return false;
    const hasLevel =
      this.settings.rain > 0.01 ||
      this.settings.library > 0.01 ||
      this.settings.fireplace > 0.01;
    if (!hasLevel) return false;
    if (this.settings.onlyDuringNarration && !this.isNarrationPlaying) return false;
    return true;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx) {
      const st = ctx.state as string;
      if (st === 'suspended' || st === 'interrupted') {
        ctx.resume().catch(() => {});
      }
    }
  }

  public sync(nextSettings: AmbientSoundSettings, narrationPlaying: boolean): void {
    this.settings = {
      enabled: Boolean(nextSettings.enabled),
      onlyDuringNarration: Boolean(nextSettings.onlyDuringNarration),
      rain: clamp01(nextSettings.rain),
      library: clamp01(nextSettings.library),
      fireplace: clamp01(nextSettings.fireplace),
    };
    this.isNarrationPlaying = Boolean(narrationPlaying);

    const active = this.shouldBeAudible();
    setBackgroundAudioKeepAlive('ambient', active);

    if (active) {
      if (!this.startSourcesIfNeeded()) return;
      const ctx = this.ctx;
      if (!ctx || !this.masterGain) return;
      const now = ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(1.0, now, 0.16);
      this.channels.rain.gain?.gain.setTargetAtTime(this.computeChannelGain('rain'), now, 0.06);
      this.channels.library.gain?.gain.setTargetAtTime(
        this.computeChannelGain('library'),
        now,
        0.06
      );
      this.channels.fireplace.gain?.gain.setTargetAtTime(
        this.computeChannelGain('fireplace'),
        now,
        0.06
      );
    } else if (this.isRunning && this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(0, now, 0.11);
      if (this.stopTimeoutId !== null) {
        window.clearTimeout(this.stopTimeoutId);
      }
      this.stopTimeoutId = window.setTimeout(() => {
        this.stopTimeoutId = null;
        if (!this.shouldBeAudible()) {
          this.teardownSources();
        }
      }, 480);
    }
  }

  public dispose(): void {
    setBackgroundAudioKeepAlive('ambient', false);
    if (typeof document !== 'undefined' && this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.stopTimeoutId !== null) {
      window.clearTimeout(this.stopTimeoutId);
      this.stopTimeoutId = null;
    }
    this.teardownSources();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
  }
}

export const ambientSoundEngine = new AmbientSoundEngine();
