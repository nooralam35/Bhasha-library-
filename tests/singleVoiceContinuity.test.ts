import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_VOICE_PERSONAS,
  resolveVoiceProfileBinding,
} from '../src/services/customizationStore';
import {
  DEFAULT_SESSION_PREFERENCES,
  sanitizeSessionPreferences,
} from '../src/services/sessionStateStore';
import {
  resolveFixedSpeechLangCode,
  splitProsodySegments,
} from '../src/services/speechProsody';

test('single-voice continuity: resolveVoiceProfileBinding locks fallbackVoiceName equal to neuralVoiceName for every persona', () => {
  for (const persona of DEFAULT_VOICE_PERSONAS) {
    const binding = resolveVoiceProfileBinding(persona);
    assert.equal(
      binding.fallbackVoiceName,
      binding.neuralVoiceName,
      `Expected locked fallbackVoiceName === neuralVoiceName for ${persona.id}`
    );
  }
});

test('single-voice continuity: sanitizeSessionPreferences disables dynamic autoTone regardless of persisted state', () => {
  assert.equal(DEFAULT_SESSION_PREFERENCES.autoTone, false);
  const sanitized = sanitizeSessionPreferences({ autoTone: true });
  assert.equal(sanitized.autoTone, false);
});

test('single-voice continuity: resolveFixedSpeechLangCode strictly preserves configured language without script auto-detection', () => {
  assert.equal(resolveFixedSpeechLangCode('en-US'), 'en');
  assert.equal(resolveFixedSpeechLangCode('hi-IN'), 'hi');
  assert.equal(resolveFixedSpeechLangCode('ur-PK'), 'ur');
  assert.equal(resolveFixedSpeechLangCode('auto'), 'en');
  assert.equal(resolveFixedSpeechLangCode(''), 'en');

  const segs = splitProsodySegments('Why did Hindi text नमस्ते world! Keep going?', 165, 'en', {
    finePunctuation: false,
    expressive: false,
    autoTone: false,
    continuous: true,
  });
  assert.equal(segs.length, 1);
  assert.equal(segs[0].contour, 'statement');
  assert.equal(segs[0].pauseAfterMs, 0);
  assert.equal(segs[0].pitchOffsetSemitones, 0);
  assert.equal(segs[0].speechPitchDelta, 0);
  assert.equal(segs[0].rateFactor, 1.0);
});

test('single-voice continuity: AudiobookEngine locks one voice ID & fixed language across mixed-script continuous playback', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origAudio = (globalThis as { Audio?: unknown }).Audio;
  const origFetch = globalThis.fetch;
  const origCreateObjectUrl = URL.createObjectURL;
  const origRevokeObjectUrl = URL.revokeObjectURL;

  const requestedUrls: string[] = [];
  const fakeAudioBytes = new Uint8Array(256).fill(1).buffer;
  let audioPauseCalls = 0;
  let audioPlayCalls = 0;

  class MockAudio {
    src = '';
    muted = false;
    volume = 1;
    playbackRate = 1;
    duration = 1;
    currentTime = 0;
    paused = true;
    ended = false;
    onplay: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onpause: (() => void) | null = null;
    onstalled: (() => void) | null = null;
    onwaiting: (() => void) | null = null;
    setAttribute() {}
    removeAttribute() {}
    load() {}
    pause() {
      this.paused = true;
    }
    play() {
      audioPlayCalls++;
      this.paused = false;
      this.onplay?.();
      globalThis.setTimeout(() => {
        if (audioPlayCalls === 1 && this.onpause && !this.ended) {
          // Simulate an OS transient pause while still playing -> engine must auto-resume immediately
          this.paused = true;
          this.onpause();
        }
        this.ended = true;
        this.onended?.();
      }, 5);
      return Promise.resolve();
    }
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'node-test' },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
  URL.createObjectURL = () => 'blob:mock-audio';
  URL.revokeObjectURL = () => {};
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : String(input);
    requestedUrls.push(url);
    return new Response(fakeAudioBytes, {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'X-TTS-Engine': 'gemini',
      },
    });
  }) as typeof fetch;

  (globalThis as { window?: unknown }).window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setTimeout(fn, Math.min(ms ?? 0, 5)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setInterval(fn, Math.max(20, ms ?? 50)),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
  };

  try {
    let completed = 0;
    const playStates: Array<{ playing: boolean; reason?: string }> = [];
    const engine = new AudiobookEngine({
      onSentenceChange: () => {},
      onWordChange: () => {},
      onPlayStateChange: (playing, reason) => {
        if (!playing && reason !== 'complete') audioPauseCalls++;
        playStates.push({ playing, reason });
      },
      onChapterComplete: () => {
        completed++;
      },
    });

    const targetPersona =
      DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'antariksh') || DEFAULT_VOICE_PERSONAS[0];
    engine.setSettings({
      speechLang: 'hi-IN',
      voiceMode: 'neural',
      persona: targetPersona,
      lockedVoiceId: 'Orus',
      autoTone: true, // Should be clamped off
    });

    assert.equal(engine.getLockedVoiceId(), 'Orus');

    const mixedSentences = [
      'Chapter 1: नमस्ते दुनिया!',
      'What is this text about? यह अंग्रेजी और हिंदी वाक्य है।',
      'السلام علیکم اور خوش آمدید।',
    ];
    engine.setQueue(mixedSentences, 'hi-IN', 0);
    engine.play(0);

    // Calling setQueue with identical sentences while active must NOT interrupt or pause stream
    engine.setQueue([...mixedSentences], 'hi-IN', 0);

    const deadline = Date.now() + 1000;
    while (completed < 1 && Date.now() < deadline) {
      await new Promise((r) => globalThis.setTimeout(r, 15));
    }

    assert.equal(completed, 1);
    assert.equal(audioPauseCalls, 0);
    assert.ok(requestedUrls.length >= 3);

    for (const rawUrl of requestedUrls) {
      const parsed = new URL(rawUrl, 'http://localhost');
      assert.equal(parsed.searchParams.get('voice'), 'Orus');
      assert.equal(parsed.searchParams.get('tl'), 'hi');
      assert.equal(parsed.searchParams.get('autoTone'), '0');
      assert.equal(parsed.searchParams.get('cue'), 'statement');
    }

    engine.destroy();
  } finally {
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectUrl;
    URL.revokeObjectURL = origRevokeObjectUrl;
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('single-voice continuity: SpeechSynthesisService locks voiceURI, disables script language override, and never emits synth.pause() heartbeats', async () => {
  const { SpeechSynthesisService } = await import('../src/services/speechSynthesisService');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  class MockUtterance {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    onstart: (() => void) | null = null;
    onboundary: ((ev: { charIndex: number; charLength?: number }) => void) | null = null;
    onpause: (() => void) | null = null;
    onresume: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error?: string }) => void) | null = null;
    constructor(text = '') {
      this.text = text;
    }
  }

  const mockVoices = [
    {
      voiceURI: 'locked-en-voice',
      name: 'Jenny Natural',
      lang: 'en-US',
      localService: false,
      default: true,
    },
    {
      voiceURI: 'other-hi-voice',
      name: 'Swara Natural',
      lang: 'hi-IN',
      localService: false,
      default: false,
    },
  ] as unknown as SpeechSynthesisVoice[];

  const spoken: MockUtterance[] = [];
  let unexpectedPauseCalls = 0;

  const mockSynth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => mockVoices,
    speak(utt: MockUtterance) {
      spoken.push(utt);
      mockSynth.speaking = true;
      mockSynth.paused = false;
      globalThis.setTimeout(() => {
        utt.onstart?.();
        globalThis.setTimeout(() => {
          mockSynth.speaking = false;
          utt.onend?.();
        }, 5);
      }, 2);
    },
    pause() {
      unexpectedPauseCalls++;
      mockSynth.paused = true;
    },
    resume() {
      mockSynth.paused = false;
    },
    cancel() {
      mockSynth.speaking = false;
      mockSynth.paused = false;
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'Mozilla/5.0' },
  });
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = MockUtterance;
  (globalThis as { window?: unknown }).window = {
    speechSynthesis: mockSynth,
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setTimeout(fn, Math.min(ms ?? 0, 5)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setInterval(fn, Math.max(20, ms ?? 50)),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
  };

  const service = new SpeechSynthesisService({
    lang: 'en-US',
    voiceURI: 'locked-en-voice',
    rate: 1.0,
    pitch: 1.0,
    autoTone: true,
  });

  try {
    const ok = await service.speak([
      'First sentence in English.',
      'यह हिंदी वाक्य है, पर आवाज़ नहीं बदलनी चाहिए!',
      'Question sentence remains uniform?',
    ]);
    assert.equal(ok, true);
    assert.equal(spoken.length, 3);
    assert.equal(unexpectedPauseCalls, 0);

    for (const utt of spoken) {
      assert.equal(utt.voice?.voiceURI, 'locked-en-voice');
      assert.equal(utt.lang, 'en-US');
      assert.equal(utt.pitch, 1.0);
    }
  } finally {
    service.destroy();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('single-voice continuity: server.ts locks explicit Gemini voice, disables language auto-detection & fallback voice swapping', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const source = fs.readFileSync(serverPath, 'utf8');

  assert.match(source, /const resolveFixedServerTtsLang = \(rawTl: string\): string =>/);
  assert.match(source, /const tl = resolveFixedServerTtsLang\(rawTl\);/);
  assert.doesNotMatch(source, /const tl = detectServerTtsLang\(q, rawTl\);/);
  assert.match(
    source,
    /if \(canonicalExplicit\)\s*\{\s*return \{ primary: canonicalExplicit, fallback: canonicalExplicit \};\s*\}/
  );
  assert.match(source, /const autoToneEnabled = false;\s*const cue = 'statement';/);
  assert.match(source, /X-TTS-Voice-Locked/);
  assert.doesNotMatch(source, /synthesizeGeminiSpeech\(voiceTarget\.fallback\)/);
});
