import { MAX_EFFECTIVE_SPEECH_RATE, MIN_EFFECTIVE_SPEECH_RATE } from './speechProsody';

function estimateSentenceDurationSec(sentence: string, rate = 1.0): number {
  const chars = Math.max(12, sentence.trim().length);
  return Math.max(1.2, chars / (11.8 * Math.max(MIN_EFFECTIVE_SPEECH_RATE, rate)));
}

export interface MediaSessionTrackInfo {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
}

export interface MediaPositionMetrics {
  duration: number;
  position: number;
  playbackRate: number;
}

export interface MediaSessionActionCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onSeekBackward: (offsetSeconds: number) => void;
  onSeekForward: (offsetSeconds: number) => void;
  onSeekTo: (targetSeconds: number) => void;
}

// 1.0s sub-audible (-90 dBFS) 8kHz 16-bit mono PCM WAV so mobile/desktop OSes treat playback as live active media across pauses & screen lock
function createSilentKeepAliveWavUri(): string {
  const sampleRate = 8000;
  const numSamples = 8000; // 1.0s loop minimizes wakeup overhead while locking OS media focus
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  // Subtle +/-1 LSB (-90 dBFS) pattern prevents Chrome/WebKit from optimizing pure-zero buffers into idle suspend
  for (let i = 0; i < numSamples; i++) {
    const sample = i % 2 === 0 ? 1 : -1;
    view.setInt16(44 + i * 2, sample, true);
  }

  if (typeof btoa === 'function') {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `data:audio/wav;base64,${btoa(binary)}`;
  }

  return 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
}

const DEFAULT_ARTWORK_SVG_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">` +
      `<rect width="512" height="512" rx="96" fill="#1C1917"/>` +
      `<rect x="36" y="36" width="440" height="440" rx="72" fill="#292524" stroke="#B45309" stroke-width="12"/>` +
      `<path d="M136 156c42-18 84-16 120 8 36-24 78-26 120-8v206c-42-16-84-14-120 10-36-24-78-26-120-10V156z" fill="#FBF9F5"/>` +
      `<path d="M256 164v208" stroke="#B45309" stroke-width="12" stroke-linecap="round"/>` +
      `<circle cx="378" cy="134" r="38" fill="#B45309"/>` +
      `<path d="M366 122v24l20-12-20-12z" fill="#FBF9F5"/>` +
      `</svg>`
  );

const keepAliveReasons = new Set<'narration' | 'ambient'>();
let keepAliveAudio: HTMLAudioElement | null = null;
let keepAliveWavUri: string | null = null;
let keepAliveIntentActive = false;
let keepAliveOscillator: OscillatorNode | null = null;
let keepAliveOscGain: GainNode | null = null;
let keepAliveAudioCtx: AudioContext | null = null;

function ensureWebAudioKeepAlive(active: boolean): void {
  if (typeof window === 'undefined') return;
  if (!active) {
    if (keepAliveOscillator) {
      try {
        keepAliveOscillator.stop();
        keepAliveOscillator.disconnect();
      } catch {
        // ignore
      }
      keepAliveOscillator = null;
    }
    if (keepAliveOscGain) {
      try {
        keepAliveOscGain.disconnect();
      } catch {
        // ignore
      }
      keepAliveOscGain = null;
    }
    return;
  }

  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!keepAliveAudioCtx) {
      keepAliveAudioCtx = new Ctor();
    }
    if (
      (keepAliveAudioCtx.state as string) === 'suspended' ||
      (keepAliveAudioCtx.state as string) === 'interrupted'
    ) {
      keepAliveAudioCtx.resume().catch(() => {});
    }
    if (!keepAliveOscillator && typeof keepAliveAudioCtx.createOscillator === 'function') {
      const osc = keepAliveAudioCtx.createOscillator();
      const gain = keepAliveAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 30;
      gain.gain.value = 0.00005;
      osc.connect(gain);
      gain.connect(keepAliveAudioCtx.destination);
      osc.start();
      keepAliveOscillator = osc;
      keepAliveOscGain = gain;
    }
  } catch {
    // Ignore restricted/headless AudioContext environments
  }
}

function getKeepAliveAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!keepAliveAudio) {
    if (!keepAliveWavUri) {
      keepAliveWavUri = createSilentKeepAliveWavUri();
    }
    keepAliveAudio = new Audio(keepAliveWavUri);
    keepAliveAudio.loop = true;
    keepAliveAudio.muted = false;
    keepAliveAudio.volume = 0.015;
    keepAliveAudio.preload = 'auto';
    keepAliveAudio.setAttribute('playsinline', '');
    keepAliveAudio.addEventListener?.('pause', () => {
      if (keepAliveIntentActive && keepAliveReasons.size > 0 && keepAliveAudio?.paused) {
        keepAliveAudio.play().catch(() => {});
      }
    });
  }
  return keepAliveAudio;
}

export function isBackgroundKeepAliveActive(): boolean {
  return keepAliveIntentActive && keepAliveReasons.size > 0;
}

/**
 * Maintains an active silent <audio> media stream + sub-audible AudioContext signal
 * whenever narration or continuous ambient audio is running, preventing mobile/desktop
 * OSes from suspending Web Audio playback or throttling sentence transitions when screen turns off.
 */
export function setBackgroundAudioKeepAlive(
  reason: 'narration' | 'ambient',
  active: boolean
): void {
  if (active) {
    keepAliveReasons.add(reason);
  } else {
    keepAliveReasons.delete(reason);
  }

  keepAliveIntentActive = keepAliveReasons.size > 0;
  ensureWebAudioKeepAlive(keepAliveIntentActive);
  const audio = getKeepAliveAudio();
  if (!audio) return;

  if (keepAliveIntentActive) {
    if (audio.paused) {
      audio.play().catch(() => {
        // Autoplay restriction before user gesture; unlocked on next Play interaction
      });
    }
  } else if (!audio.paused) {
    try {
      audio.pause();
    } catch {
      // ignore pause errors
    }
  }
}

export function resumeBackgroundKeepAliveIfActive(): void {
  if (keepAliveReasons.size === 0) return;
  keepAliveIntentActive = true;
  ensureWebAudioKeepAlive(true);
  const audio = getKeepAliveAudio();
  if (audio && audio.paused) {
    audio.play().catch(() => {});
  }
}

export function resetBackgroundKeepAliveForTests(): void {
  keepAliveReasons.clear();
  keepAliveIntentActive = false;
  ensureWebAudioKeepAlive(false);
  if (keepAliveAudio) {
    try {
      keepAliveAudio.pause();
    } catch {
      // ignore
    }
    keepAliveAudio = null;
  }
  keepAliveWavUri = null;
}

export function computeMediaPositionMetrics(
  sentences: string[],
  sentenceIndex: number,
  playbackRate: number
): MediaPositionMetrics {
  const safeRate = Math.max(
    MIN_EFFECTIVE_SPEECH_RATE,
    Math.min(MAX_EFFECTIVE_SPEECH_RATE, Number.isFinite(playbackRate) ? playbackRate : 0.9)
  );
  if (!sentences || sentences.length === 0) {
    return { duration: 0, position: 0, playbackRate: safeRate };
  }
  const safeIdx = Math.max(0, Math.min(sentenceIndex, sentences.length - 1));
  let duration = 0;
  let position = 0;
  for (let i = 0; i < sentences.length; i++) {
    const sec = estimateSentenceDurationSec(sentences[i] || '', 1.0);
    duration += sec;
    if (i < safeIdx) {
      position += sec;
    }
  }
  const clampedDuration = Math.max(0.1, Number(duration.toFixed(2)));
  const clampedPosition = Math.max(0, Math.min(clampedDuration, Number(position.toFixed(2))));
  return {
    duration: clampedDuration,
    position: clampedPosition,
    playbackRate: safeRate,
  };
}

export function findSentenceIndexAtTime(sentences: string[], targetSeconds: number): number {
  if (!sentences || sentences.length === 0) return 0;
  const target = Math.max(0, Number.isFinite(targetSeconds) ? targetSeconds : 0);
  let elapsed = 0;
  for (let i = 0; i < sentences.length; i++) {
    const sec = estimateSentenceDurationSec(sentences[i] || '', 1.0);
    if (target < elapsed + sec * 0.6) {
      return i;
    }
    elapsed += sec;
  }
  return sentences.length - 1;
}

export function computeSeekTargetIndex(
  sentences: string[],
  currentIndex: number,
  offsetSeconds: number,
  direction: 'backward' | 'forward'
): number {
  if (!sentences || sentences.length === 0) return 0;
  const metrics = computeMediaPositionMetrics(sentences, currentIndex, 1.0);
  const delta = Math.max(1, Number.isFinite(offsetSeconds) ? offsetSeconds : 10);
  const targetTime =
    direction === 'backward'
      ? Math.max(0, metrics.position - delta)
      : Math.min(metrics.duration, metrics.position + delta);
  const candidate = findSentenceIndexAtTime(sentences, targetTime);
  if (candidate === currentIndex) {
    return direction === 'backward'
      ? Math.max(0, currentIndex - 1)
      : Math.min(sentences.length - 1, currentIndex + 1);
  }
  return candidate;
}

function hasMediaSession(): boolean {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator && Boolean(navigator.mediaSession);
}

let lastMetadataSignature = '';

export function syncMediaSessionMetadata(info: MediaSessionTrackInfo | null): void {
  if (!hasMediaSession() || typeof MediaMetadata === 'undefined') return;
  if (!info) {
    if (lastMetadataSignature !== '') {
      lastMetadataSignature = '';
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        // ignore unsupported metadata reset
      }
    }
    return;
  }

  const signature = `${info.title}::${info.artist}::${info.album}::${info.artworkUrl || ''}`;
  if (signature === lastMetadataSignature) return;
  lastMetadataSignature = signature;

  const artwork: MediaImage[] = [];
  if (info.artworkUrl && /^(https?:|data:image\/|blob:)/i.test(info.artworkUrl)) {
    artwork.push({ src: info.artworkUrl, sizes: '512x512' });
  }
  artwork.push(
    { src: DEFAULT_ARTWORK_SVG_URI, sizes: '192x192', type: 'image/svg+xml' },
    { src: DEFAULT_ARTWORK_SVG_URI, sizes: '512x512', type: 'image/svg+xml' }
  );

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: info.title || 'Bhasha Library Audiobook',
      artist: info.artist || 'Bhasha Library Narrator',
      album: info.album || 'Bhasha Library',
      artwork,
    });
  } catch {
    // ignore MediaMetadata errors on older browsers
  }
}

export function syncMediaSessionPlaybackState(state: 'playing' | 'paused' | 'none'): void {
  if (!hasMediaSession()) return;
  try {
    navigator.mediaSession.playbackState = state;
  } catch {
    // ignore
  }
}

export function syncMediaSessionPosition(
  sentences: string[],
  sentenceIndex: number,
  playbackRate: number
): void {
  if (!hasMediaSession()) return;
  if (typeof navigator.mediaSession.setPositionState !== 'function') return;
  if (!sentences || sentences.length === 0) {
    try {
      navigator.mediaSession.setPositionState();
    } catch {
      // ignore
    }
    return;
  }

  const metrics = computeMediaPositionMetrics(sentences, sentenceIndex, playbackRate);
  try {
    navigator.mediaSession.setPositionState({
      duration: metrics.duration,
      playbackRate: metrics.playbackRate,
      position: metrics.position,
    });
  } catch {
    // Some browsers throw if duration/position changes mid-state; ignore cleanly
  }
}

const SUPPORTED_ACTIONS: MediaSessionAction[] = [
  'play',
  'pause',
  'stop',
  'previoustrack',
  'nexttrack',
  'seekbackward',
  'seekforward',
  'seekto',
];

export function registerMediaSessionHandlers(callbacks: MediaSessionActionCallbacks): () => void {
  if (!hasMediaSession()) return () => {};

  const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // Some browsers do not support every action (e.g. 'stop')
    }
  };

  safeSet('play', () => callbacks.onPlay());
  safeSet('pause', () => callbacks.onPause());
  safeSet('stop', () => callbacks.onStop());
  safeSet('previoustrack', () => callbacks.onPrevTrack());
  safeSet('nexttrack', () => callbacks.onNextTrack());
  safeSet('seekbackward', (details) =>
    callbacks.onSeekBackward(typeof details.seekOffset === 'number' ? details.seekOffset : 10)
  );
  safeSet('seekforward', (details) =>
    callbacks.onSeekForward(typeof details.seekOffset === 'number' ? details.seekOffset : 10)
  );
  safeSet('seekto', (details) => {
    if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
      callbacks.onSeekTo(details.seekTime);
    }
  });

  return () => {
    for (const action of SUPPORTED_ACTIONS) {
      safeSet(action, null);
    }
  };
}
