import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('continuous playback: AudiobookEngine never breaks when online TTS & fallback fail, and resets cooldown on online event', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
  const { resetBackgroundKeepAliveForTests } = await import('../src/services/mediaSessionManager');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origAudio = (globalThis as { Audio?: unknown }).Audio;
  const origFetch = globalThis.fetch;

  const listeners = new Map<string, Set<() => void>>();
  let unexpectedSystemStops = 0;
  const fallbackNotices: string[] = [];
  const sentenceEvents: number[] = [];
  let chapterCompleted = 0;

  class MockAudio {
    src = '';
    loop = false;
    muted = false;
    volume = 1;
    playbackRate = 1;
    preload = 'auto';
    paused = true;
    ended = false;
    setAttribute() {}
    removeAttribute() {}
    addEventListener() {}
    load() {}
    pause() {
      this.paused = true;
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'node-test' },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
  globalThis.fetch = (async () => new Response('Server down', { status: 502 })) as typeof fetch;
  (globalThis as { window?: unknown }).window = {
    addEventListener: (ev: string, fn: () => void) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(fn);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      listeners.get(ev)?.delete(fn);
    },
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setTimeout(fn, Math.min(ms ?? 0, 5)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setInterval(fn, Math.max(20, ms ?? 50)),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
  };

  let engine: InstanceType<typeof AudiobookEngine> | null = null;
  try {
    engine = new AudiobookEngine({
      onSentenceChange: (idx) => sentenceEvents.push(idx),
      onWordChange: () => {},
      onPlayStateChange: (playing, reason) => {
        if (!playing && reason === 'system') unexpectedSystemStops++;
      },
      onFallbackNotice: (mode) => fallbackNotices.push(mode),
      onChapterComplete: () => {
        chapterCompleted++;
      },
    });

    engine.setQueue(
      ['First sentence survives cloud outage.', 'Second sentence finishes chapter seamlessly.'],
      'en-US',
      0
    );
    engine.play(0);

    const deadline = Date.now() + 2000;
    while (chapterCompleted < 1 && Date.now() < deadline) {
      await new Promise((r) => globalThis.setTimeout(r, 15));
    }

    assert.equal(chapterCompleted, 1, 'Chapter must finish without breaking on online 502 errors');
    assert.equal(unexpectedSystemStops, 0, 'Audiobook must never stop with system error reason');
    assert.ok(sentenceEvents.includes(0));
    assert.ok(sentenceEvents.includes(1));
    assert.ok(fallbackNotices.includes('offline-local'));

    // Reconnecting online resets neural cooldown and restores neural cleanly on active playback
    engine.setQueue(['Restored sentence.'], 'en-US', 0);
    engine.play(0);
    listeners.get('online')?.forEach((fn) => fn());
    assert.ok(
      fallbackNotices.includes('neural-restored'),
      'Online reconnect listener must restore neural mode cleanly'
    );
  } finally {
    engine?.destroy();
    resetBackgroundKeepAliveForTests();
    globalThis.fetch = origFetch;
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('continuous playback: offline/headless devices lacking non-robotic OS voices keep paced reading until manual stop', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
  const { resetBackgroundKeepAliveForTests } = await import('../src/services/mediaSessionManager');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origAudio = (globalThis as { Audio?: unknown }).Audio;

  class MockAudio {
    src = '';
    loop = false;
    muted = false;
    volume = 1;
    playbackRate = 1;
    preload = 'auto';
    paused = true;
    setAttribute() {}
    removeAttribute() {}
    addEventListener() {}
    load() {}
    pause() {
      this.paused = true;
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
  }

  let wakeLockRequests = 0;
  let wakeLockReleases = 0;

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: false,
      userAgent: 'node-test',
      wakeLock: {
        request: async () => {
          wakeLockRequests++;
          return {
            addEventListener: () => {},
            release: async () => {
              wakeLockReleases++;
            },
          };
        },
      },
    },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = class {};
  (globalThis as { window?: unknown }).window = {
    speechSynthesis: {
      // Only robotic voice present -> pickBestSpeechVoice returns null, engine must pace-advance instead of halting
      getVoices: () => [
        { voiceURI: 'espeak-hi', name: 'eSpeak Hindi', lang: 'hi-IN', localService: true, default: true },
      ],
      speaking: false,
      paused: false,
      pending: false,
      cancel: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setTimeout(fn, Math.min(ms ?? 0, 5)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setInterval(fn, Math.max(20, ms ?? 50)),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
  };

  let engineRef: InstanceType<typeof AudiobookEngine> | null = null;
  try {
    let unexpectedStops = 0;
    let continuationSeenPending = false;

    engineRef = new AudiobookEngine({
      onSentenceChange: () => {},
      onWordChange: () => {},
      onPlayStateChange: (playing, reason) => {
        if (!playing && reason === 'system') unexpectedStops++;
      },
      onChapterComplete: async () => {
        continuationSeenPending = Boolean(engineRef?.isAwaitingContinuation());
        await new Promise((r) => globalThis.setTimeout(r, 20));
        return false;
      },
    });

    engineRef.setSettings({ keepScreenAwake: true });
    assert.equal(engineRef.getKeepScreenAwake(), true);

    engineRef.setQueue(['Offline sentence one.', 'Offline sentence two.'], 'hi-IN', 0);
    engineRef.play(0);

    const deadline = Date.now() + 800;
    while (!continuationSeenPending && Date.now() < deadline) {
      await new Promise((r) => globalThis.setTimeout(r, 15));
    }

    await new Promise((r) => globalThis.setTimeout(r, 50));
    assert.equal(continuationSeenPending, true, 'Engine must flag awaitingContinuation while next page/chapter loads');
    assert.equal(engineRef.isAwaitingContinuation(), false);
    assert.equal(unexpectedStops, 0, 'Missing non-robotic voices must never emit a system stop');
    assert.ok(wakeLockRequests >= 1, 'KeepScreenAwake setting should request screen wake lock');
    assert.ok(wakeLockReleases >= 1);
  } finally {
    engineRef?.destroy();
    resetBackgroundKeepAliveForTests();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('screen-off background keep-alive produces active non-zero -90 dBFS PCM WAV & toggles cleanly', async () => {
  const {
    isBackgroundKeepAliveActive,
    resetBackgroundKeepAliveForTests,
    setBackgroundAudioKeepAlive,
  } = await import('../src/services/mediaSessionManager');

  resetBackgroundKeepAliveForTests();
  const origWindow = (globalThis as { window?: unknown }).window;
  const origAudio = (globalThis as { Audio?: unknown }).Audio;
  const createdAudioUris: string[] = [];

  class MockKeepAliveAudio {
    src: string;
    loop = false;
    muted = false;
    volume = 1;
    preload = 'auto';
    paused = true;
    constructor(src = '') {
      this.src = src;
      if (src) createdAudioUris.push(src);
    }
    setAttribute() {}
    addEventListener() {}
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }

  (globalThis as { window?: unknown }).window = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { Audio?: unknown }).Audio = MockKeepAliveAudio;

  try {
    assert.equal(isBackgroundKeepAliveActive(), false);
    setBackgroundAudioKeepAlive('narration', true);
    assert.equal(isBackgroundKeepAliveActive(), true);
    assert.ok(createdAudioUris.length >= 1);

    const wavUri = createdAudioUris[0];
    assert.ok(wavUri.startsWith('data:audio/wav;base64,'));
    const raw = Buffer.from(wavUri.replace('data:audio/wav;base64,', ''), 'base64');
    assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(raw.subarray(8, 12).toString('ascii'), 'WAVE');
    // Verify PCM samples after 44-byte WAV header are non-zero (+/-1 dithered) so mobile OSes never idle-suspend
    const sample0 = raw.readInt16LE(44);
    const sample1 = raw.readInt16LE(46);
    assert.equal(sample0, 1);
    assert.equal(sample1, -1);

    setBackgroundAudioKeepAlive('narration', false);
    assert.equal(isBackgroundKeepAliveActive(), false);
  } finally {
    resetBackgroundKeepAliveForTests();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
  }
});

test('uncapped continuous multi-page/chapter scanning & comprehensive keyboard shortcuts wiring', () => {
  const readerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ReaderView.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const dockSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AudiobookDock.tsx'), 'utf8');
  const paletteSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/GlobalCommandPalette.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/KeyboardShortcutsModal.tsx'), 'utf8');

  // Uncapped page & chapter continuation loops
  assert.ok(!readerSrc.includes('pdfPage + 12'), 'ReaderView must not cap PDF continuation at 12 pages');
  assert.ok(!readerSrc.includes('chapterIndex + 10'), 'ReaderView must not cap chapter continuation at 10 chapters');
  assert.ok(!appSrc.includes('pdfPage + 12'), 'App cross-tab continuation must not cap PDF continuation at 12 pages');

  // Offline immediate original-text fallback & background visibility stall resilience
  assert.ok(readerSrc.includes('navigator.onLine === false'), 'Offline continuation must skip blocking remote translation');
  assert.ok(
    /if\s*\(e\.altKey\s*\|\|\s*e\.ctrlKey\s*\|\|\s*e\.metaKey\)/.test(readerSrc),
    'ReaderView must yield modified shortcuts to global handler'
  );

  // Transition-locked MediaSession & boundary lookahead prefetch
  assert.ok(appSrc.includes('isTransitioningAudio'), 'App must lock MediaSession playing state across page transitions');
  assert.ok(appSrc.includes('isAwaitingContinuation()'), 'App must preserve playing state while awaiting continuation');
  assert.ok(appSrc.includes('prefetchedBoundaryRef'), 'App must proactively prefetch adjacent page/chapter near sentence end');
  assert.ok(appSrc.includes('bhashabook_keep_awake_v1'), 'App must persist keep-screen-awake preference');

  // Global keyboard shortcuts & modal wiring
  assert.ok(appSrc.includes('KeyboardShortcutsModal'), 'App must render KeyboardShortcutsModal');
  assert.ok(appSrc.includes("lower === 'k'") && appSrc.includes("lower === 'j'") && appSrc.includes("lower === 'l'"), 'App must support K/J/L transport shortcuts');
  assert.ok(appSrc.includes("e.key === 'F1'") && appSrc.includes("e.key === '?'"), 'App must open KeyboardShortcutsModal via ? / F1');
  assert.ok(appSrc.includes('onOpenShortcuts={() => setShortcutsOpen(true)}'), 'Dock must wire Keyboard Shortcuts trigger');
  assert.ok(dockSrc.includes('onToggleKeepScreenAwake') && dockSrc.includes('Screen: Awake'), 'AudiobookDock studio drawer must expose Keep Screen Awake toggle');
  assert.ok(dockSrc.includes('onOpenShortcuts') && dockSrc.includes('Shortcuts'), 'AudiobookDock studio drawer must expose Keyboard Shortcuts button');
  assert.ok(paletteSrc.includes('Keyboard Shortcuts Guide (?)'), 'GlobalCommandPalette must expose Keyboard Shortcuts item');
  assert.ok(modalSrc.includes('Audiobook & Playback') && modalSrc.includes('Reader Navigation & View') && modalSrc.includes('<kbd'), 'KeyboardShortcutsModal must render organized kbd shortcuts');
});
