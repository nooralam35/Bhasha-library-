import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateWorldBookSearch } from '../src/services/libraryAdapters/aggregator';
import { gutendexAdapter } from '../src/services/libraryAdapters/gutendexAdapter';
import { openLibraryAdapter } from '../src/services/libraryAdapters/openLibraryAdapter';
import { internetArchiveAdapter } from '../src/services/libraryAdapters/internetArchiveAdapter';
import type { DigitalLibraryAdapter, LibraryQueryContext } from '../src/services/libraryAdapters/types';
import {
  buildUnicodeCanvasFont,
  ensureUnicodePdfFontsReady,
  hasDevanagariScript,
  hasRtlScript,
} from '../src/services/pdfExporter';
import {
  resolveResumeBookTarget,
  sanitizeSessionPreferences,
} from '../src/services/sessionStateStore';
import type { BookRecord, ReadingProgress } from '../src/types';

test('aggregateWorldBookSearch forwards clamped page parameter and handles partial adapter failures', async () => {
  const seenContexts: LibraryQueryContext[] = [];

  const healthyAdapter: DigitalLibraryAdapter = {
    id: 'gutendex',
    sourceName: 'Gutendex',
    supportsEmptyBrowse: true,
    async search(ctx) {
      seenContexts.push(ctx);
      return [
        {
          id: `gutendex-p${ctx.page}-1`,
          title: 'Siddhartha',
          author: 'Hermann Hesse',
          subjects: ['Philosophy', 'Fiction'],
          sources: ['Gutendex'],
          formats: { txt: 'https://www.gutenberg.org/ebooks/2500.txt.utf-8' },
          language: 'en',
          downloadCount: 1200,
        },
      ];
    },
  };

  const failingAdapter: DigitalLibraryAdapter = {
    id: 'internetArchive',
    sourceName: 'Internet Archive',
    supportsEmptyBrowse: true,
    async search(ctx) {
      seenContexts.push(ctx);
      throw new Error('Upstream timeout');
    },
  };

  const resPage3 = await aggregateWorldBookSearch(
    'Siddhartha',
    'Philosophy',
    undefined,
    [healthyAdapter, failingAdapter],
    3
  );

  assert.equal(seenContexts.length, 2);
  assert.equal(seenContexts[0].page, 3);
  assert.equal(seenContexts[1].page, 3);
  assert.equal(resPage3.results.length, 1);
  assert.equal(resPage3.results[0].id, 'gutendex-p3-1');
  assert.equal(resPage3.sourceStatus.gutendex, 'ok');
  assert.equal(resPage3.sourceStatus.internetArchive, 'error');

  // Page values < 1 clamp cleanly to 1
  await aggregateWorldBookSearch('Siddhartha', 'All Books', undefined, [healthyAdapter], 0);
  assert.equal(seenContexts[2].page, 1);
});

test('Gutendex, Open Library, and Internet Archive adapters include upstream page query parameters', async () => {
  const capturedUrls: string[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(
      JSON.stringify({
        results: [],
        docs: [],
        response: { docs: [] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ctx: LibraryQueryContext = {
      query: 'history of india',
      category: 'History',
      categoryTerm: 'history',
      categoryKeywords: ['history'],
      page: 4,
    };

    await gutendexAdapter.search(ctx);
    await openLibraryAdapter.search(ctx);
    await internetArchiveAdapter.search(ctx);

    assert.ok(
      capturedUrls.some((u) => u.includes('gutendex.com/books') && u.includes('page=4')),
      `Expected Gutendex URL to include page=4, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('openlibrary.org/search.json') && u.includes('page=4')),
      `Expected Open Library URL to include page=4, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('archive.org/advancedsearch.php') && u.includes('page=4')),
      `Expected Internet Archive URL to include page=4, saw: ${capturedUrls.join(' | ')}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pdfExporter Unicode script detectors and canvas font builders select Devanagari, RTL, and Serif stacks cleanly', async () => {
  assert.equal(hasDevanagariScript('नमस्ते दुनिया — अध्याय १'), true);
  assert.equal(hasDevanagariScript('Hello World Chapter 1'), false);

  assert.equal(hasRtlScript('السلام علیکم اردو ادب'), true);
  assert.equal(hasRtlScript('שלום עולם'), true);
  assert.equal(hasRtlScript('नमस्ते'), false);

  const hiFont = buildUnicodeCanvasFont(600, 20, 'हिन्दी अनुवाद पुस्तक');
  assert.ok(hiFont.startsWith('600 20px "Noto Sans Devanagari"'));

  const urFont = buildUnicodeCanvasFont('normal', 18, 'اردو کتاب کا ترجمہ', true);
  assert.ok(urFont.startsWith('italic normal 18px "Noto Nastaliq Urdu", "Noto Naskh Arabic"'));

  const enFont = buildUnicodeCanvasFont(700, 24, 'Classic English Literature');
  assert.ok(enFont.startsWith('700 24px "Noto Sans"'));

  // Should resolve cleanly in headless/Node environments without throwing
  await ensureUnicodePdfFontsReady('नमस्ते اردو English');
});

test('resolveResumeBookTarget restores exact stopped audio book, page, chapter, and sentence on boot', () => {
  const book1: BookRecord = {
    id: 'b-1',
    title: 'First Book',
    author: 'Author 1',
    language: 'en',
    category: 'History',
    format: 'pdf',
    totalWords: 500,
    totalPages: 20,
    createdAt: 1000,
    chapters: [
      { index: 0, title: 'Ch 1', paragraphs: ['p1'], wordCount: 250, startPage: 1, endPage: 10 },
      { index: 1, title: 'Ch 2', paragraphs: ['p2'], wordCount: 250, startPage: 11, endPage: 20 },
    ],
  };
  const book2: BookRecord = {
    id: 'b-2',
    title: 'Second Book',
    author: 'Author 2',
    language: 'ur',
    category: 'Philosophy',
    format: 'pdf',
    totalWords: 600,
    totalPages: 30,
    createdAt: 2000,
    chapters: [
      { index: 0, title: 'Ch 1', paragraphs: ['p1'], wordCount: 300, startPage: 1, endPage: 15 },
      { index: 1, title: 'Ch 2', paragraphs: ['p2'], wordCount: 300, startPage: 16, endPage: 30 },
    ],
  };

  const progressMap: Record<string, ReadingProgress> = {
    'b-1': {
      bookId: 'b-1',
      chapterIndex: 0,
      sentenceIndex: 1,
      pageNumber: 3,
      percentage: 10,
      updatedAt: 5000,
    },
    'b-2': {
      bookId: 'b-2',
      chapterIndex: 0,
      sentenceIndex: 2,
      pageNumber: 4,
      percentage: 15,
      updatedAt: 7000,
    },
  };

  const prefs = sanitizeSessionPreferences({
    activeBookId: 'b-1',
    chapterIndex: 0,
    sentenceIndex: 1,
    pdfPage: 3,
    targetLang: 'hi',
    audioBookId: 'b-2',
    audioChapterIndex: 1,
    audioSentenceIndex: 9,
    audioPdfPage: 19,
    audioIsTranslated: true,
    audioTargetLang: 'hi',
    audioUpdatedAt: 9500,
  });

  const bootRes = resolveResumeBookTarget([book1, book2], progressMap, prefs, undefined, {
    initialBoot: true,
  });

  assert.equal(bootRes.book?.id, 'b-2');
  assert.equal(bootRes.chapterIndex, 1);
  assert.equal(bootRes.sentenceIndex, 9);
  assert.equal(bootRes.pdfPage, 19);
  assert.equal(bootRes.isTranslatedAudio, true);
  assert.equal(bootRes.readerSubTab, 'translated');
  assert.equal(bootRes.targetLang, 'hi');
});

test('pitchShiftProcessor shifts pitch via WSOLA without changing audio duration or playback speed', async () => {
  const {
    encodePcmToWavBytes,
    formatPitchDisplay,
    parsePcmWav,
    shiftPitchWsolaPcm,
  } = await import('../src/services/pitchShiftProcessor');

  assert.equal(formatPitchDisplay(1.0), 'Normal');
  assert.equal(formatPitchDisplay(1.01), 'Normal');
  assert.match(formatPitchDisplay(0.88), /^-\d+\.\d st$/);
  assert.match(formatPitchDisplay(1.12), /^\+\d+\.\d st$/);

  const sampleRate = 24000;
  const numSamples = 12000; // 0.5s sine wave at 220Hz
  const sine = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    sine[i] = 0.6 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  }

  const shiftedDown = shiftPitchWsolaPcm([sine], sampleRate, 0.85);
  const shiftedUp = shiftPitchWsolaPcm([sine], sampleRate, 1.18);

  // Duration / sample count must stay 100% unchanged so Speed stays completely separate
  assert.equal(shiftedDown[0].length, numSamples);
  assert.equal(shiftedUp[0].length, numSamples);

  const countZeroCrossings = (buf: Float32Array) => {
    let crossings = 0;
    for (let i = Math.floor(buf.length * 0.2); i < Math.floor(buf.length * 0.8); i++) {
      if ((buf[i - 1] < 0 && buf[i] >= 0) || (buf[i - 1] >= 0 && buf[i] < 0)) crossings++;
    }
    return crossings;
  };
  const baseCross = countZeroCrossings(sine);
  const downCross = countZeroCrossings(shiftedDown[0]);
  const upCross = countZeroCrossings(shiftedUp[0]);
  assert.ok(downCross < baseCross, `Expected lower frequency crossings (${downCross} < ${baseCross})`);
  assert.ok(upCross > baseCross, `Expected higher frequency crossings (${upCross} > ${baseCross})`);

  // Round-trip WAV encode/parse preserves sampleRate and channel length
  const wavBytes = encodePcmToWavBytes(shiftedUp, sampleRate);
  const parsed = parsePcmWav(wavBytes);
  assert.ok(parsed);
  assert.equal(parsed.sampleRate, sampleRate);
  assert.equal(parsed.channels[0].length, numSamples);
});

test('Speed and Pitch stay decoupled in defaults and SpeechSynthesis utterances', async () => {
  const { DEFAULT_SESSION_PREFERENCES } = await import('../src/services/sessionStateStore');
  const { DEFAULT_VOICE_PERSONAS } = await import('../src/services/customizationStore');
  const { createSpeechUtterance } = await import('../src/services/speechSynthesisService');

  assert.equal(DEFAULT_SESSION_PREFERENCES.rate, 1.0);
  assert.equal(DEFAULT_SESSION_PREFERENCES.pitch, 1.0);

  const origUtt = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  const origWindow = (globalThis as { window?: unknown }).window;

  class MockUtterance {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    constructor(text = '') {
      this.text = text;
    }
  }
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = MockUtterance;
  (globalThis as { window?: unknown }).window = {
    speechSynthesis: { getVoices: () => [] },
  };

  try {
    const meera = DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'meera')!;
    // Utterances stay normalized at natural 1.0 pitch regardless of custom pitch overrides
    const u1 = createSpeechUtterance('Hello world.', {
      persona: meera,
      rate: 1.0,
      pitch: 0.9,
      lang: 'en-US',
    });
    const u2 = createSpeechUtterance('Hello world.', {
      persona: meera,
      rate: 1.0,
      pitch: 1.15,
      lang: 'en-US',
    });
    assert.equal(u1.pitch, 1.0);
    assert.equal(u2.pitch, 1.0);
    assert.equal(u1.rate, u2.rate);

    // Changing Speed must NOT change Pitch
    const uFast = createSpeechUtterance('Hello world.', {
      persona: meera,
      rate: 1.25,
      pitch: 1.0,
      lang: 'en-US',
    });
    const uSlow = createSpeechUtterance('Hello world.', {
      persona: meera,
      rate: 0.8,
      pitch: 1.0,
      lang: 'en-US',
    });
    assert.equal(uFast.pitch, 1.0);
    assert.equal(uSlow.pitch, 1.0);
    assert.ok(uFast.rate > uSlow.rate);
  } finally {
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtt;
    (globalThis as { window?: unknown }).window = origWindow;
  }
});

test('multilingual search normalization, title matching, and suggestion ranking support global scripts and diacritics', async () => {
  const {
    classifyTitleMatch,
    normalizeSearchText,
  } = await import('../src/services/searchRelevance');
  const { rankSuggestionCandidates } = await import('../src/services/libraryAdapters/aggregator');

  // Latin diacritic folding + preservation of Cyrillic, Indic, Arabic, CJK, Kana, Hangul
  assert.equal(normalizeSearchText('Café Français: Édition'), 'cafe francais edition');
  assert.equal(normalizeSearchText('Война и мир'), 'война и мир');
  assert.equal(normalizeSearchText('गीतांजलि — रवींद्रनाथ'), 'गीतांजलि रवींद्रनाथ');
  assert.equal(normalizeSearchText('گیتانجلی اردو'), 'گیتانجلی اردو');
  assert.equal(normalizeSearchText('গীতাঞ্জলি বাংলা'), 'গীতাঞ্জলি বাংলা');
  assert.equal(normalizeSearchText('തിരുക്കുറൾ தமிழ்'), 'തിരുക്കുറൾ தமிழ்');
  assert.equal(normalizeSearchText('吾輩は猫である 한국어 کتاب'), '吾輩は猫である 한국어 کتاب');

  const ruMatch = classifyTitleMatch('Война и мир', 'Лев Толстой', 'война');
  assert.equal(ruMatch.matchType, 'prefix');
  assert.ok(ruMatch.score > 50_000);

  const frMatch = classifyTitleMatch('Les Misérables', 'Victor Hugo', 'miserables');
  assert.ok(frMatch.score > 10_000);

  const ranked = rankSuggestionCandidates(
    [
      {
        id: 'ws-hi-1',
        title: 'गोदान',
        author: 'प्रेमचंद',
        subjects: ['Hindi Literature'],
        source: 'Wikisource',
        popularity: 400,
      },
      {
        id: 'ws-hi-2',
        title: 'गोदान समीक्षा',
        author: 'Other',
        subjects: ['Criticism'],
        source: 'Wikisource',
        popularity: 200,
      },
    ],
    'गोदान',
    'All Books'
  );
  assert.equal(ranked[0].id, 'ws-hi-1');
  assert.equal(ranked[0].matchType, 'exact');
});

test('language normalization, script auto-detection, and offline Devanagari transliteration support all major scripts', async () => {
  const {
    detectQueryScriptLanguage,
    isRtlLanguageOrText,
    normalizeWorldLanguageCode,
  } = await import('../src/data/languages');
  const { transliterateTextLocally } = await import('../src/services/transliterator');

  assert.equal(normalizeWorldLanguageCode('urd'), 'ur');
  assert.equal(normalizeWorldLanguageCode('HIN'), 'hi');
  assert.equal(normalizeWorldLanguageCode('fre'), 'fr');
  assert.equal(normalizeWorldLanguageCode('zh-Hant'), 'zh-TW');
  assert.equal(normalizeWorldLanguageCode('Russian'), 'ru');

  assert.equal(detectQueryScriptLanguage('गोदान'), 'hi');
  assert.equal(detectQueryScriptLanguage('اردو کے افسانے'), 'ur');
  assert.equal(detectQueryScriptLanguage('বাংলা সাহিত্য'), 'bn');
  assert.equal(detectQueryScriptLanguage('ਪੰਜਾਬੀ ਕਿਤਾਬ'), 'pa');
  assert.equal(detectQueryScriptLanguage('ગુજરાતી પુસ્તક'), 'gu');
  assert.equal(detectQueryScriptLanguage('Война и мир'), 'ru');
  assert.equal(detectQueryScriptLanguage('吾輩は猫である'), 'ja');
  assert.equal(detectQueryScriptLanguage('한국어 책'), 'ko');

  assert.equal(isRtlLanguageOrText('ur'), true);
  assert.equal(isRtlLanguageOrText('auto', 'مرحبا بالعالم'), true);
  assert.equal(isRtlLanguageOrText('hi', 'नमस्ते'), false);

  const urOut = transliterateTextLocally('کتاب', 'ur', 'hi');
  assert.ok(/[\u0900-\u097F]/.test(urOut), `Expected Devanagari output for Urdu, got: ${urOut}`);

  const bnOut = transliterateTextLocally('কবিতা', 'bn', 'hi');
  assert.equal(bnOut, 'कबिता');

  const paOut = transliterateTextLocally('ਪੰਜਾਬ', 'pa', 'hi');
  assert.ok(/[\u0900-\u097F]/.test(paOut), `Expected Devanagari output for Punjabi, got: ${paOut}`);

  const ruOut = transliterateTextLocally('книга', 'ru', 'hi');
  assert.ok(/[\u0900-\u097F]/.test(ruOut), `Expected Devanagari output for Russian, got: ${ruOut}`);

  const enOut = transliterateTextLocally('namaste', 'en', 'hi');
  assert.ok(/[\u0900-\u097F]/.test(enOut), `Expected Devanagari output for English, got: ${enOut}`);
});

test('multilingual adapters forward lang filters and route Wikisource to matching language subdomain', async () => {
  const { wikisourceAdapter } = await import('../src/services/libraryAdapters/academicAndCuratedAdapters');
  const capturedUrls: string[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(
      JSON.stringify({
        results: [],
        docs: [],
        response: { docs: [] },
        query: { search: [], allpages: [] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ctxFr: LibraryQueryContext = {
      query: 'Victor Hugo',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'fr',
      page: 1,
    };
    await gutendexAdapter.search(ctxFr);
    await openLibraryAdapter.search(ctxFr);
    await internetArchiveAdapter.search(ctxFr);
    await wikisourceAdapter.search(ctxFr);

    assert.ok(
      capturedUrls.some((u) => u.includes('gutendex.com/books') && u.includes('languages=fr')),
      `Expected Gutendex French filter, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('openlibrary.org/search.json') && u.includes('language=fre')),
      `Expected Open Library French filter, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('archive.org/advancedsearch.php') && u.includes('language')),
      `Expected Archive language clause, saw: ${capturedUrls.join(' | ')}`
    );
    assert.ok(
      capturedUrls.some((u) => u.includes('https://fr.wikisource.org/w/api.php')),
      `Expected fr.wikisource.org routing, saw: ${capturedUrls.join(' | ')}`
    );

    // Auto-detect Hindi query even when explicit language filter is 'all'
    await wikisourceAdapter.search({
      query: 'गोदान',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      lang: 'all',
      page: 1,
    });
    assert.ok(
      capturedUrls.some((u) => u.includes('https://hi.wikisource.org/w/api.php')),
      `Expected auto-detected hi.wikisource.org routing, saw: ${capturedUrls.join(' | ')}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('isReadablePdfText & hasReadablePdfParagraphs filter out garbled CID/PUA mojibake while keeping global scripts intact', async () => {
  const { hasReadablePdfParagraphs, isReadablePdfText } = await import(
    '../src/services/pdfLayoutEngine'
  );

  // Genuine multilingual content passes cleanly
  assert.equal(isReadablePdfText('Chapter 1: A History of India & Philosophy.'), true);
  assert.equal(isReadablePdfText('अध्याय १ — हिन्दी साहित्य और दर्शन का परिचय।'), true);
  assert.equal(isReadablePdfText('اردو ادب کی تاریخ اور شاعری۔'), true);
  assert.equal(isReadablePdfText('Édition française — Café de Flore.'), true);
  assert.equal(isReadablePdfText('Война и мир — Лев Толстой.'), true);
  assert.equal(hasReadablePdfParagraphs(['吾輩は猫である。', '名前はまだ無い。']), true);

  // Broken ToUnicode PUA, replacement characters, and legacy mojibake are rejected so OCR runs
  assert.equal(isReadablePdfText(''), false);
  assert.equal(isReadablePdfText('\uE001\uE002\uE003 hello'), false);
  assert.equal(isReadablePdfText('broken \uFFFD\uFFFD glyphs'), false);
  assert.equal(isReadablePdfText('¡¤¦§¨© ¼½¾ ÷× text'), false);
  assert.equal(isReadablePdfText('a{b c}d e[f g~h i|j k\\l'), false);
  assert.equal(hasReadablePdfParagraphs(['\uE010\uE011\uE012', '\uFFFD\uFFFD']), false);
});

test('inferSourceLangForText and resolveEffectiveOcrLang adapt cleanly across all scripts and metadata mismatches', async () => {
  const { inferSourceLangForText } = await import('../src/services/translator');
  const { resolveEffectiveOcrLang } = await import('../src/data/languages');

  // Wrong 'en' or 'hi' book metadata overridden by actual content script
  assert.equal(inferSourceLangForText('اردو کے افسانے اور شاعری', 'en'), 'ur');
  assert.equal(inferSourceLangForText('हिन्दी साहित्य का इतिहास', 'en'), 'hi');
  assert.equal(inferSourceLangForText('বাংলা সাহিত্যের ইতিহাস', 'hi'), 'bn');
  assert.equal(inferSourceLangForText('Война и мир роман', 'hi'), 'ru');
  assert.equal(inferSourceLangForText('吾輩は猫である', 'en'), 'ja');
  assert.equal(inferSourceLangForText('This is an English paragraph.', 'hi'), 'auto');

  // Same-script family tags preserved intentionally
  assert.equal(inferSourceLangForText('मराठी साहित्य आणि इतिहास', 'mr'), 'mr');
  assert.equal(inferSourceLangForText('کتاب فارسی است در اینجا', 'fa'), 'fa');

  // Unknown source ('auto') preserves English + target script OCR pack instead of locking out English scans
  assert.equal(resolveEffectiveOcrLang('auto', 'auto', 'hin'), 'eng+hin');
  assert.equal(resolveEffectiveOcrLang('auto', 'en', 'hin'), 'eng');
  assert.equal(resolveEffectiveOcrLang('auto', 'ur', 'hin'), 'urd');
  assert.equal(resolveEffectiveOcrLang('ara', 'auto', 'hin'), 'ara');
});

test('internetArchiveAdapter joins categoryKeywords with OR instead of implicit AND', async () => {
  const capturedUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(JSON.stringify({ response: { docs: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await internetArchiveAdapter.search({
      query: '',
      category: 'School Textbooks',
      categoryTerm: 'textbook primer school reader',
      categoryKeywords: ['textbook', 'school', 'curriculum', 'lesson', 'syllabus'],
      page: 1,
    });
    const decoded = decodeURIComponent(capturedUrls[0] || '');
    assert.ok(
      decoded.includes('(textbook OR school OR curriculum OR lesson OR syllabus'),
      `Expected OR-joined category clause in Archive query, got: ${decoded}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('gutendexAdapter and oapenAdapter fall back to Internet Archive mirrors on upstream errors/403/429', async () => {
  const { oapenAdapter } = await import('../src/services/libraryAdapters/academicAndCuratedAdapters');
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('gutendex.com')) {
      return new Response('Timeout', { status: 504 });
    }
    if (url.includes('oapen.org')) {
      return new Response('Forbidden', { status: 403 });
    }
    if (url.includes('openalex.org')) {
      return new Response('Rate limited', { status: 429 });
    }
    if (url.includes('archive.org/advancedsearch.php')) {
      const decoded = decodeURIComponent(url);
      if (decoded.includes('collection:(gutenberg)')) {
        return new Response(
          JSON.stringify({
            response: {
              docs: [
                {
                  identifier: 'alicewonderland1900carr',
                  title: "Alice's Adventures in Wonderland",
                  creator: 'Lewis Carroll',
                  format: ['Text PDF', 'EPUB'],
                  downloads: 4500,
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (decoded.includes('collection:(oapen)')) {
        return new Response(
          JSON.stringify({
            response: {
              docs: [
                {
                  identifier: 'oapen_sample_monograph',
                  title: 'Open Access Foundations',
                  creator: 'Academic Author',
                  format: ['PDF'],
                  downloads: 900,
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
  }) as typeof fetch;

  try {
    const ctx: LibraryQueryContext = {
      query: 'physics',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
    };
    const gBooks = await gutendexAdapter.search(ctx);
    assert.equal(gBooks.length, 1);
    assert.equal(gBooks[0].sources[0], 'Gutendex');
    assert.ok(gBooks[0].formats.pdf?.includes('alicewonderland1900carr'));

    const oBooks = await oapenAdapter.search(ctx);
    assert.equal(oBooks.length, 1);
    assert.equal(oBooks[0].sources[0], 'OAPEN / DOAB');
    assert.ok(oBooks[0].formats.pdf?.includes('oapen_sample_monograph'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('openLibraryAdapter filters out catalog stubs without Archive identifier or fulltext', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return new Response(
      JSON.stringify({
        docs: [
          {
            key: '/works/OL1W',
            title: 'Metadata Only Stub',
            author_name: ['Author A'],
            has_fulltext: false,
          },
          {
            key: '/works/OL2W',
            title: 'Readable Open Book',
            author_name: ['Author B'],
            ia: ['readableopenbook00b'],
            has_fulltext: true,
            ebook_access: 'public',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const books = await openLibraryAdapter.search({
      query: 'readable',
      category: 'All Books',
      categoryTerm: '',
      categoryKeywords: [],
      page: 1,
    });
    assert.equal(books.length, 1);
    assert.equal(books[0].title, 'Readable Open Book');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('retryFailedWorldBookSources queries only failed sources and merges recovered results without wiping loaded books', async () => {
  const { retryFailedWorldBookSources } = await import('../src/services/worldBooks');
  const originalFetch = globalThis.fetch;
  const capturedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);
    return new Response(
      JSON.stringify({
        results: [
          {
            id: 'oapen-recovered-1',
            title: 'Recovered Open Monograph',
            author: 'Scholar X',
            subjects: ['Science'],
            sources: ['OAPEN / DOAB'],
            formats: { pdf: 'https://archive.org/download/rec1/rec1.pdf' },
            language: 'en',
            downloadCount: 400,
          },
        ],
        sourceStatus: { oapen: 'ok', gutendex: 'ok' },
        sourceCounts: { oapen: 1, gutendex: 0 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const merged = await retryFailedWorldBookSources({
      query: 'science',
      category: 'All Books',
      page: 1,
      lang: 'all',
      existingResults: [
        {
          id: 'ia-existing-1',
          title: 'Existing Book',
          author: 'Author One',
          subjects: ['History'],
          sources: ['Internet Archive'],
          formats: { pdf: 'https://archive.org/download/ex1/ex1.pdf' },
          language: 'en',
          downloadCount: 800,
        },
      ],
      existingCounts: {
        archive: 1,
        openLibrary: 0,
        gutenberg: 0,
        arxiv: 0,
        oapen: 0,
        standardEbooks: 0,
        googleBooks: 0,
        wikisource: 0,
      },
      failedSources: ['OAPEN / DOAB', 'Gutendex'],
      failedSourceIds: ['oapen', 'gutendex'],
    });

    assert.ok(
      capturedUrls[0]?.includes('sources=oapen%2Cgutendex'),
      `Expected selective sources query parameter, got: ${capturedUrls[0]}`
    );
    assert.equal(merged.results.length, 2);
    assert.equal(merged.failedSources.length, 0);
    assert.equal(merged.sourceCounts.archive, 1);
    assert.equal(merged.sourceCounts.oapen, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});




