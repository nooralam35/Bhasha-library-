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
import { resolveNaturalVoicePitchRatio } from '../src/services/pitchShiftProcessor';
import { listBrowserVoices } from '../src/services/speechSynthesisService';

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
        'Content-Type': 'audio/mpeg',
        'X-TTS-Engine': 'fallback',
      },
    });
  }) as typeof fetch;

  (globalThis as { window?: unknown }).window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setTimeout(fn, (ms ?? 0) >= 1000 ? ms : Math.min(ms ?? 0, 5)),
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

    for (let i = 0; i < requestedUrls.length; i++) {
      const parsed = new URL(requestedUrls[i], 'http://localhost');
      assert.equal(parsed.searchParams.get('voice'), 'Orus');
      assert.equal(parsed.searchParams.get('tl'), 'hi');
      assert.equal(parsed.searchParams.get('autoTone'), '0');
      assert.equal(parsed.searchParams.get('cue'), 'statement');
      assert.equal(
        parsed.searchParams.get('engineLock'),
        'fallback',
        `Expected request #${i} to lock strictly to Natural cloud engineLock=fallback (no AI voice)`
      );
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

test('single-voice continuity: server.ts defaults to pure Natural voice without AI mixing & disables fallback swapping', () => {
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
  assert.match(source, /const rawEngineLock = \(opts\?\.engineLock \|\| 'fallback'\)/);
  assert.match(source, /engineLock === 'gemini' &&/);
  assert.match(source, /if \(!finalBuf && engineLock !== 'gemini'\)/);
  assert.match(source, /X-TTS-Voice-Locked/);
  assert.match(source, /X-TTS-Engine-Lock/);
  assert.match(source, /enqueueGeminiTtsCall/);
  assert.match(source, /geminiTtsCooldownUntil = Date\.now\(\) \+ 300_000/);
  assert.doesNotMatch(source, /synthesizeGeminiSpeech\(voiceTarget\.fallback\)/);
});

test('natural voice differentiation & filtering: acoustic register shifts Male vs Female and excludes robotic eSpeak voices', () => {
  const femalePitch = resolveNaturalVoicePitchRatio({
    pitch: 1.0,
    gender: 'female',
    engine: 'fallback',
    isCloudNaturalVoice: true,
  });
  const malePitch = resolveNaturalVoicePitchRatio({
    pitch: 0.94,
    gender: 'male',
    engine: 'fallback',
    isCloudNaturalVoice: true,
  });
  assert.equal(femalePitch, 1.0);
  assert.ok(malePitch < 0.85, `Expected distinct natural male register shift, got ${malePitch}`);

  const origWindow = (globalThis as { window?: unknown }).window;
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = class {};
  (globalThis as { window?: unknown }).window = {
    speechSynthesis: {
      getVoices: () => [
        { voiceURI: 'espeak-hi', name: 'eSpeak Hindi', lang: 'hi-IN', localService: true },
        { voiceURI: 'ms-swara', name: 'Microsoft Swara Online (Natural) - Hindi', lang: 'hi-IN', localService: false },
      ],
    },
  };
  try {
    const voices = listBrowserVoices('hi-IN', 'neural');
    assert.equal(voices.length, 1);
    assert.equal(voices[0].voiceURI, 'ms-swara');
    assert.ok(voices[0].displayLabel.includes('Natural'));
    assert.ok(!voices[0].displayLabel.includes('Neural'));
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
  }
});

test('strict voice profile binding: Teacher, Balanced, and Narrator bind dedicated pauses, modulation, and preferred voices', () => {
  const meera = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera')!;
  const kore = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'kore')!;
  const charon = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'charon')!;

  const teacherBind = resolveVoiceProfileBinding(meera);
  assert.equal(teacherBind.roleProfile, 'teacher');
  assert.equal(teacherBind.voiceName, 'Meera');
  assert.equal(teacherBind.gender, 'female');
  assert.equal(teacherBind.neuralVoiceName, 'Kore');
  assert.ok(teacherBind.interSentencePauseMs >= 160);
  assert.ok(teacherBind.pitchModulationAmount > 0);
  assert.ok(teacherBind.preferredSystemVoiceNames.includes('Meera'));

  const balancedBind = resolveVoiceProfileBinding(kore);
  assert.equal(balancedBind.roleProfile, 'balanced');
  assert.equal(balancedBind.pitchModulationAmount, 0);
  assert.ok(balancedBind.interSentencePauseMs < teacherBind.interSentencePauseMs);

  const narratorBind = resolveVoiceProfileBinding(charon);
  assert.equal(narratorBind.roleProfile, 'narrator');
  assert.equal(narratorBind.gender, 'male');
  assert.equal(narratorBind.neuralVoiceName, 'Charon');
  assert.ok(narratorBind.pitchModulationAmount < 0);
  assert.ok(narratorBind.interSentencePauseMs > teacherBind.interSentencePauseMs);
});

test('graceful fallback: pickBestSpeechVoice excludes robotic voices, matches gender/language deterministically, and never returns null when human voices exist', async () => {
  const { pickBestSpeechVoice } = await import('../src/services/speechSynthesisService');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = class {};

  const mockVoices = [
    { voiceURI: 'espeak-hi', name: 'eSpeak Hindi', lang: 'hi-IN', localService: true, default: true },
    { voiceURI: 'espeak-en', name: 'eSpeak English', lang: 'en-US', localService: true, default: false },
    { voiceURI: 'ms-prabhat', name: 'Microsoft Prabhat Online (Natural) - English (India)', lang: 'en-IN', localService: false, default: false },
    { voiceURI: 'ms-neerja', name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false, default: false },
    { voiceURI: 'ms-daniel', name: 'Microsoft Daniel - English (UK)', lang: 'en-GB', localService: true, default: false },
  ] as unknown as SpeechSynthesisVoice[];

  (globalThis as { window?: unknown }).window = {
    speechSynthesis: {
      getVoices: () => mockVoices,
    },
  };

  try {
    const meera = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera')!;
    const charon = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'charon')!;

    // Even when exact neural/Hindi voice is missing and only eSpeak Hindi exists, NEVER pick robotic eSpeak Hindi;
    // pick deterministic Indian English female voice (Neerja) for Female Teacher Meera, and Prabhat/Daniel for Male Narrator Charon.
    const teacherPicked = pickBestSpeechVoice('hi-IN', 'neural', null, meera, 'teacher', 'teacher');
    assert.ok(teacherPicked);
    assert.equal(teacherPicked.voiceURI, 'ms-neerja');

    const narratorPicked = pickBestSpeechVoice('hi-IN', 'neural', null, charon, 'narrator', 'calm');
    assert.ok(narratorPicked);
    assert.equal(narratorPicked.voiceURI, 'ms-prabhat');

    // Repeated calls must return the exact same deterministic voice (never random)
    for (let i = 0; i < 5; i++) {
      assert.equal(
        pickBestSpeechVoice('gu-IN', 'system', null, meera, 'teacher', 'teacher')?.voiceURI,
        'ms-neerja'
      );
    }
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
  }
});

test('fixed voice lock across page turns & role pitch modulation in AudiobookEngine', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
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

  let deviceVoices = [
    { voiceURI: 'ms-neerja-en', name: 'Microsoft Neerja Natural', lang: 'en-IN', localService: false, default: false },
    { voiceURI: 'ms-prabhat-en', name: 'Microsoft Prabhat Natural', lang: 'en-IN', localService: false, default: false },
  ] as unknown as SpeechSynthesisVoice[];

  const spokenUtterances: MockUtterance[] = [];
  const mockSynth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => deviceVoices,
    speak(utt: MockUtterance) {
      spokenUtterances.push(utt);
      mockSynth.speaking = true;
      globalThis.setTimeout(() => {
        utt.onstart?.();
        globalThis.setTimeout(() => {
          mockSynth.speaking = false;
          utt.onend?.();
        }, 3);
      }, 2);
    },
    pause() {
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
    value: { onLine: true, userAgent: 'node-test' },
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

  try {
    let pageDone = 0;
    const engine = new AudiobookEngine({
      onSentenceChange: () => {},
      onWordChange: () => {},
      onPlayStateChange: () => {},
      onChapterComplete: () => {
        pageDone++;
      },
    });

    const meera = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera')!;
    engine.setSettings({
      speechLang: 'en-IN',
      voiceMode: 'system',
      persona: meera,
      studioCategory: 'teacher',
      studioTone: 'teacher',
      pitch: 1.0,
    });

    engine.setQueue(['Welcome to chapter one.', 'Why does this matter?'], 'en-IN', 0);
    engine.play(0);

    let deadline = Date.now() + 800;
    while (pageDone < 1 && Date.now() < deadline) {
      await new Promise((r) => globalThis.setTimeout(r, 10));
    }
    assert.equal(pageDone, 1);

    // Even if another voice with matching name appears in browser getVoices() on a page turn,
    // Fixed Voice Lock keeps the exact locked voiceURI across the page turn!
    deviceVoices = [
      { voiceURI: 'ms-swara-new', name: 'Microsoft Swara Natural', lang: 'en-IN', localService: false, default: true },
      ...deviceVoices,
    ] as unknown as SpeechSynthesisVoice[];

    engine.setQueue(['Page two begins here.'], 'en-IN', 0);
    engine.play(0);

    deadline = Date.now() + 800;
    while (pageDone < 2 && Date.now() < deadline) {
      await new Promise((r) => globalThis.setTimeout(r, 10));
    }
    assert.equal(pageDone, 2);
    assert.equal(spokenUtterances.length, 3);
    assert.equal(spokenUtterances[0].voice?.voiceURI, 'ms-neerja-en');
    assert.equal(spokenUtterances[1].voice?.voiceURI, 'ms-neerja-en');
    assert.equal(spokenUtterances[2].voice?.voiceURI, 'ms-neerja-en');
    // Teacher question sentence has slightly expressive pitch lift above neutral 1.0
    assert.ok(spokenUtterances[1].pitch > 1.0);
    assert.equal(engine.getLockedVoiceProfileState().lockedSpeechVoiceURI, 'ms-neerja-en');

    // UI verification: NeuralVoiceStudioModal includes Balanced tab & proper per-card Test resolution
    const modalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/NeuralVoiceStudioModal.tsx'),
      'utf8'
    );
    assert.ok(modalSrc.includes("id: 'balanced', label: 'Balanced'"));
    assert.ok(modalSrc.includes('computeRoleCalibratedPitch'));
    assert.ok(modalSrc.includes('isCurrentDraft\n      ? resolveVoiceProfileBinding(persona, draftCategory, draftTone)\n      : resolveVoiceProfileBinding(persona)'));

    engine.destroy();
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('real-time pitch pipeline: SSML prosody helpers, server headers, and [0.5, 2.0] normalized scale', async () => {
  const {
    buildSsmlProsodyXml,
    clampPitchRatio,
    formatPitchDisplay,
    formatSsmlPitchAttribute,
  } = await import('../src/services/pitchShiftProcessor');

  assert.equal(clampPitchRatio(0.2), 0.5);
  assert.equal(clampPitchRatio(2.8), 2.0);
  assert.equal(formatPitchDisplay(1.02), '+0.3 st');
  assert.equal(formatSsmlPitchAttribute(1.02), '+0.3st');
  assert.equal(formatSsmlPitchAttribute(1.0), '0st');
  assert.equal(
    buildSsmlProsodyXml('Hello & welcome <reader>', 1.02),
    '<prosody pitch="+0.3st">Hello &amp; welcome &lt;reader&gt;</prosody>'
  );

  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /buildServerSsmlProsody/);
  assert.match(serverSrc, /X-TTS-Pitch-St/);
  assert.match(serverSrc, /X-TTS-Ssml-Prosody/);
  assert.match(serverSrc, /<prosody pitch="/);
});

test('real-time pitch pipeline: live pitch slider drag restarts cleanly from spoken word boundary without resetting reading index, speed, or locked voice', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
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
    { voiceURI: 'ms-neerja-en', name: 'Microsoft Neerja Natural', lang: 'en-IN', localService: false, default: false },
  ] as unknown as SpeechSynthesisVoice[];

  const spoken: MockUtterance[] = [];
  let activeUtt: MockUtterance | null = null;
  const mockSynth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => mockVoices,
    speak(utt: MockUtterance) {
      spoken.push(utt);
      activeUtt = utt;
      mockSynth.speaking = true;
      globalThis.setTimeout(() => {
        if (activeUtt !== utt) return;
        utt.onstart?.();
        // Emit word boundary partway through first utterance so char offset is recorded
        if (spoken.length === 1) {
          utt.onboundary?.({ charIndex: 14, charLength: 6 });
        } else {
          globalThis.setTimeout(() => {
            if (activeUtt !== utt) return;
            mockSynth.speaking = false;
            utt.onend?.();
          }, 8);
        }
      }, 4);
    },
    pause() {
      mockSynth.paused = true;
    },
    resume() {
      mockSynth.paused = false;
    },
    cancel() {
      mockSynth.speaking = false;
      mockSynth.paused = false;
      const canceled = activeUtt;
      activeUtt = null;
      canceled?.onerror?.({ error: 'canceled' });
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'node-test' },
  });
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = MockUtterance;
  (globalThis as { window?: unknown }).window = {
    speechSynthesis: mockSynth,
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setTimeout(fn, ms && ms >= 1000 ? ms : Math.min(ms ?? 0, 15)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (fn: (...args: unknown[]) => void, ms?: number) =>
      globalThis.setInterval(fn, Math.max(20, ms ?? 50)),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
  };

  try {
    const sentenceChanges: number[] = [];
    const engine = new AudiobookEngine({
      onSentenceChange: (idx) => sentenceChanges.push(idx),
      onWordChange: () => {},
      onPlayStateChange: () => {},
      onChapterComplete: () => {},
    });

    const kore = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'kore')!;
    engine.setSettings({
      speechLang: 'en-IN',
      voiceMode: 'system',
      persona: kore,
      studioCategory: 'narrator',
      studioTone: 'balanced',
      rate: 1.15,
      pitch: 1.0,
    });

    engine.setQueue(
      ['Sentence zero skipped.', 'Real time pitch adjustment keeps steady speed and position across sentences.'],
      'en-IN',
      1
    );
    engine.play(1);

    await new Promise((r) => globalThis.setTimeout(r, 25));
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].pitch, 1.0);

    // Drag pitch slider live during active playback
    engine.setSettings({ pitch: 1.18 });
    await new Promise((r) => globalThis.setTimeout(r, 60));

    assert.ok(spoken.length >= 2, 'Expected debounced restart utterance with updated pitch');
    const updatedUtt = spoken[spoken.length - 1];
    assert.equal(updatedUtt.pitch, 1.18);
    assert.equal(updatedUtt.voice?.voiceURI, 'ms-neerja-en');
    // Resumed cleanly from spoken boundary rather than repeating from character 0
    assert.ok(
      !updatedUtt.text.startsWith('Real time'),
      `Expected utterance to resume from spoken boundary, got: ${updatedUtt.text}`
    );
    assert.ok(engine.getLockedVoiceProfileState().pitch === 1.18);
    assert.ok(!sentenceChanges.includes(0), 'Must never reset reading sentenceIndex back to 0');

    engine.destroy();
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('persistent voice profile state: SafeStorage & IndexedDB helpers store and restore Voice Profile Name and exact Pitch', async () => {
  const { loadSessionPrefs, saveSessionPrefs } = await import('../src/services/sessionStateStore');
  const { loadPersistedVoiceProfilePrefs, savePersistedVoiceProfilePrefs } = await import(
    '../src/services/db'
  );

  const backing = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return backing.size;
    },
    clear: () => backing.clear(),
    key: (i: number) => Array.from(backing.keys())[i] ?? null,
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backing.set(k, v);
    },
    removeItem: (k: string) => {
      backing.delete(k);
    },
  };

  saveSessionPrefs(
    {
      personaId: 'charon',
      personaName: 'Charon',
      pitch: 1.72,
      studioCategory: 'narrator',
      studioTone: 'calm',
    },
    mockStorage
  );
  const restoredSession = loadSessionPrefs(mockStorage);
  assert.equal(restoredSession.personaId, 'charon');
  assert.equal(restoredSession.personaName, 'Charon');
  assert.equal(restoredSession.pitch, 1.72);

  await savePersistedVoiceProfilePrefs({
    personaId: 'kore',
    personaName: 'Kore',
    pitch: 0.62,
    rate: 1.1,
    volume: 0.95,
    studioCategory: 'narrator',
    studioTone: 'balanced',
    voiceMode: 'neural',
    selectedVoiceURI: '',
  });
  const restoredDb = await loadPersistedVoiceProfilePrefs();
  assert.ok(restoredDb);
  assert.equal(restoredDb.personaId, 'kore');
  assert.equal(restoredDb.personaName, 'Kore');
  assert.equal(restoredDb.pitch, 0.62);
});

