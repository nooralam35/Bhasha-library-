import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPdfPageCountFromBytes,
  reconcilePageCountMonotonic,
  getSinglePageViewportPages,
  isBookMetadataIncomplete,
  normalizeChaptersWithPageRanges,
  extractAndReconcileBookMetadata,
  extractWorldResultMetadata,
  isDirectPrintPlaceholderBook,
} from '../src/services/documentMetadata';
import {
  transliterateUrduToDevanagari,
  detectArabicOrUrduLang,
  hasArabicOrUrduScript,
} from '../src/services/transliterator';
import { resolveVerifiedFormatsDetailed } from '../src/services/formatResolution';
import {
  detectPartialVolumeMarker,
  isPartialVolumeBook,
  scorePdfEditionQuality,
} from '../src/services/searchRelevance';
import { deduplicateAndRank } from '../src/services/worldBooks';
import { buildPdfDocumentParams, resolvePdfJsAssetUrl } from '../src/services/pdfConfig';
import {
  computeEffectiveSpeechRate,
  detectAutoToneCue,
  prepareTextForTts,
  splitProsodySegments,
  TEACHER_VOICE_STYLE_INSTRUCTION,
} from '../src/services/audiobookEngine';
import {
  buildVerbatimTtsStyleInstruction,
  MAX_EFFECTIVE_SPEECH_RATE,
  MAX_SPEECH_RATE,
  MIN_EFFECTIVE_SPEECH_RATE,
  MIN_SPEECH_RATE,
} from '../src/services/speechProsody';
import {
  computeMediaPositionMetrics,
  computeSeekTargetIndex,
  findSentenceIndexAtTime,
  registerMediaSessionHandlers,
  syncMediaSessionMetadata,
  syncMediaSessionPlaybackState,
  syncMediaSessionPosition,
} from '../src/services/mediaSessionManager';
import {
  buildTranslationCacheKey,
  computeReaderFontSizePx,
  DEFAULT_SESSION_PREFERENCES,
  extractBookIdFromTranslationCacheKey,
  loadSessionPrefs,
  MAX_FONT_SCALE_PERCENT,
  MIN_FONT_SCALE_PERCENT,
  resolveResumeBookTarget,
  sanitizeSessionPreferences,
  saveSessionPrefs,
  textScaleFromFontScalePercent,
} from '../src/services/sessionStateStore';
import {
  analyzeAndRewriteLiteraryStyle,
  translateParagraphsAligned,
} from '../src/services/translator';
import type { BookRecord, ReadingProgress, WorldBookResult } from '../src/types';

function encodeLatin1(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

test('extractPdfPageCountFromBytes detects Linearized /N, /Pages /Count, and leaf /Page counts', () => {
  const linearized = encodeLatin1('%PDF-1.6\n1 0 obj << /Linearized 1 /L 10240 /N 42 /T 9800 >> endobj');
  assert.equal(extractPdfPageCountFromBytes(linearized), 42);

  const pagesTree = encodeLatin1(
    '%PDF-1.4\n2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 18 >> endobj\n3 0 obj << /Type /Page >> endobj'
  );
  assert.equal(extractPdfPageCountFromBytes(pagesTree), 18);

  const reversedTree = encodeLatin1(
    '%PDF-1.5\n5 0 obj << /Count 27 /Type /Pages >> endobj'
  );
  assert.equal(extractPdfPageCountFromBytes(reversedTree), 27);

  const leafPages = encodeLatin1(
    '%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj'
  );
  assert.equal(extractPdfPageCountFromBytes(leafPages), 3);
  assert.equal(extractPdfPageCountFromBytes(leafPages, { allowLeafScan: false }), null);

  // Large multi-hundred-page /Pages dictionary (>5KB /Kids array)
  const manyKids = Array.from({ length: 670 }, (_, idx) => `${9 + idx * 2} 0 R`).join(' ');
  const largePagesTree = encodeLatin1(
    `%PDF-1.5\n2 0 obj << /Type /Pages /Kids [ ${manyKids} ] /Count 670 >> endobj`
  );
  assert.equal(extractPdfPageCountFromBytes(largePagesTree), 670);

  assert.equal(extractPdfPageCountFromBytes(new Uint8Array(0)), null);
  assert.equal(extractPdfPageCountFromBytes(encodeLatin1('not a pdf document at all')), null);
});

test('reconcilePageCountMonotonic upgrades missing or estimated counts without regressing exact counts', () => {
  // Missing current count -> upgrades
  assert.deepEqual(reconcilePageCountMonotonic(undefined, 120, 'pdfjs'), {
    pageCount: 120,
    upgraded: true,
    source: 'pdfjs',
  });

  // Exact PDF engine count supersedes estimated or inaccurate count
  assert.deepEqual(reconcilePageCountMonotonic(15, 12, 'pdfjs'), {
    pageCount: 12,
    upgraded: true,
    source: 'pdfjs',
  });

  // Larger heuristic count upgrades smaller heuristic count
  assert.deepEqual(reconcilePageCountMonotonic(10, 14, 'word-estimate'), {
    pageCount: 14,
    upgraded: true,
    source: 'word-estimate',
  });

  // Smaller heuristic count does not regress existing count
  assert.deepEqual(reconcilePageCountMonotonic(25, 10, 'word-estimate'), {
    pageCount: 25,
    upgraded: false,
    source: 'word-estimate',
  });

  // Both missing -> undefined
  assert.deepEqual(reconcilePageCountMonotonic(undefined, 0, 'unknown'), {
    pageCount: undefined,
    upgraded: false,
    source: 'unknown',
  });
});

test('getSinglePageViewportPages enforces true single-page independent rendering', () => {
  assert.deepEqual(getSinglePageViewportPages(1, 50), [1]);
  assert.deepEqual(getSinglePageViewportPages(14, 50), [14]);
  // Clamps out-of-range inputs while preserving single-page array length 1
  assert.deepEqual(getSinglePageViewportPages(0, 50), [1]);
  assert.deepEqual(getSinglePageViewportPages(999, 50), [50]);
  assert.deepEqual(getSinglePageViewportPages(3, 0), [1]);
});

test('isBookMetadataIncomplete, normalizeChaptersWithPageRanges, and extractAndReconcileBookMetadata stay consistent', async () => {
  const incompleteBook: BookRecord = {
    id: 'test-book-1',
    title: 'Sample Book',
    author: 'Tester',
    language: 'ur',
    category: 'Literature',
    format: 'txt',
    totalWords: 550,
    createdAt: Date.now(),
    metadataStatus: 'missing',
    chapters: [
      { index: 0, title: 'Chapter 1', paragraphs: ['one two'], wordCount: 275 },
      { index: 1, title: 'Chapter 2', paragraphs: ['three four'], wordCount: 275 },
    ],
    pageParagraphs: [
      ['Page 1 text'],
      ['Page 2 text'],
      ['Page 3 text'],
      ['Page 4 text'],
    ],
  };

  assert.equal(isBookMetadataIncomplete(incompleteBook), true);

  const normalized = normalizeChaptersWithPageRanges(incompleteBook.chapters, 4);
  assert.equal(normalized[0].startPage, 1);
  assert.equal(normalized[0].endPage, 2);
  assert.equal(normalized[1].startPage, 3);
  assert.equal(normalized[1].endPage, 4);

  const reconciled = await extractAndReconcileBookMetadata(incompleteBook);
  assert.equal(reconciled.changed, true);
  assert.equal(reconciled.book.totalPages, 4);
  assert.equal(reconciled.book.metadataStatus, 'complete');
  assert.equal(reconciled.book.pageCountSource, 'page-paragraphs');
  assert.equal(isBookMetadataIncomplete(reconciled.book), false);
});

test('transliterateUrduToDevanagari preserves transliteration and script detection behavior', () => {
  assert.equal(hasArabicOrUrduScript('السلام علیکم دوست'), true);
  assert.equal(hasArabicOrUrduScript('Hello world'), false);
  assert.equal(detectArabicOrUrduLang('یہ کتاب بہت اچھی ہے۔'), 'ur');

  const out = transliterateUrduToDevanagari('السلام علیکم دوست، کتاب [[TT0]]');
  assert.ok(out.includes('अस्सलाम'));
  assert.ok(out.includes('अलैकुम'));
  assert.ok(out.includes('दोस्त'));
  assert.ok(out.includes('किताब'));
  assert.ok(out.includes('[[TT0]]'));
});

test('resolveVerifiedFormatsDetailed short-circuits fast paths and coalesces concurrent fetches', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        pdf: 'https://archive.org/download/test_ia/test_ia.pdf',
        epub: 'https://archive.org/download/test_ia/test_ia.epub',
        iaIdentifier: 'test_ia',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const directEpubBook: WorldBookResult = {
      id: 'gutenberg-fast-1',
      title: 'Fast Gutenberg',
      author: 'Author',
      subjects: [],
      sources: ['Gutendex'],
      formats: {
        epub: 'https://www.gutenberg.org/ebooks/1.epub3.images',
        txt: 'https://www.gutenberg.org/ebooks/1.txt.utf-8',
      },
      language: 'en',
      downloadCount: 100,
    };

    // Fast mode skips /api/resolve-book-formats when open EPUB/TXT URL is already present
    const fastDirect = await resolveVerifiedFormatsDetailed(directEpubBook, undefined, true);
    assert.equal(fastDirect.epub, directEpubBook.formats.epub);
    assert.equal(fetchCalls, 0);

    // Parallel requests for same IA book coalesce into 1 network call and hit cache thereafter
    const iaBook: WorldBookResult = {
      id: 'ia-test-coalesce',
      title: 'Archive Test Book',
      author: 'Archivist',
      subjects: [],
      sources: ['Internet Archive'],
      formats: {},
      iaIdentifier: 'test_ia',
      language: 'ur',
      downloadCount: 50,
    };

    const [a, b] = await Promise.all([
      resolveVerifiedFormatsDetailed(iaBook, undefined, true),
      resolveVerifiedFormatsDetailed(iaBook, undefined, true),
    ]);
    assert.equal(fetchCalls, 1);
    assert.equal(a.pdf, 'https://archive.org/download/test_ia/test_ia.pdf');
    assert.equal(b.pdf, 'https://archive.org/download/test_ia/test_ia.pdf');

    const cachedHit = await resolveVerifiedFormatsDetailed(iaBook, undefined, true);
    assert.equal(fetchCalls, 1);
    assert.equal(cachedHit.epub, 'https://archive.org/download/test_ia/test_ia.epub');

    // Full lookup mode resolves Archive Original PDF and complete untruncated scanPageUrls even if EPUB exists
    const fullScanUrls = Array.from({ length: 140 }, (_, i) => `https://archive.org/download/full_scan/page_${i + 1}.jpg`);
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          pdf: 'https://archive.org/download/full_scan/full_scan.pdf',
          scanPageUrls: fullScanUrls,
          iaIdentifier: 'full_scan',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const fullResolved = await resolveVerifiedFormatsDetailed(directEpubBook, undefined, false);
    assert.equal(fullResolved.pdf, 'https://archive.org/download/full_scan/full_scan.pdf');
    assert.equal(fullResolved.scanPageUrls?.length, 140);
    assert.equal(fullResolved.epub, directEpubBook.formats.epub);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('extractWorldResultMetadata refines catalog-estimate page counts against PDF header metadata', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ pageCount: 670, source: 'pdf-header' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const estimatedResult: WorldBookResult = {
      id: 'ol-/works/OL20867W',
      title: 'Middlemarch',
      author: 'George Eliot',
      subjects: [],
      sources: ['Open Library'],
      formats: { pdf: 'https://archive.org/download/bwb_O8-CRM-770/bwb_O8-CRM-770.pdf' },
      iaIdentifier: 'bwb_O8-CRM-770',
      pageCount: 783,
      pageCountSource: 'catalog-estimate',
      language: 'en',
      downloadCount: 5000,
    };

    const refined = await extractWorldResultMetadata(estimatedResult);
    assert.deepEqual(refined, { pageCount: 670, source: 'pdf-header' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('detectPartialVolumeMarker and scorePdfEditionQuality prioritize complete single-volume editions', () => {
  assert.deepEqual(
    detectPartialVolumeMarker('Middlemarch, a study of provincial life', '2', 'middlemarchstudy02elio', 'Middlemarch'),
    { isPartial: true, volumeLabel: '2' }
  );
  assert.equal(
    detectPartialVolumeMarker('Middlemarch: A Study of Provincial Life (Vol. I)', undefined, undefined, 'Middlemarch').isPartial,
    true
  );
  assert.equal(
    detectPartialVolumeMarker('Middlemarch (Complete in One Volume)', 'All 4 volumes', 'middlemarchastu00unkngoog', 'Middlemarch').isPartial,
    false
  );
  // Explicit volume search does not penalize matching volume queries
  assert.equal(
    detectPartialVolumeMarker('Middlemarch', '2', 'middlemarchstudy02elio', 'Middlemarch Vol 2').isPartial,
    false
  );

  const bwbVol1: WorldBookResult = {
    id: 'ol-1',
    title: 'Middlemarch',
    author: 'George Eliot',
    subjects: [],
    sources: ['Open Library'],
    formats: { pdf: 'https://archive.org/download/bwb_O8-CRM-770/bwb_O8-CRM-770.pdf' },
    iaIdentifier: 'bwb_O8-CRM-770',
    pageCount: 783,
    pageCountSource: 'catalog-estimate',
    language: 'en',
    downloadCount: 5000,
  };

  const iaVol2: WorldBookResult = {
    id: 'ia-vol2',
    title: 'Middlemarch, a study of provincial life',
    author: 'George Eliot',
    subjects: [],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/middlemarchstudy02elio/middlemarchstudy02elio.pdf' },
    iaIdentifier: 'middlemarchstudy02elio',
    volumeInfo: '2',
    isPartialVolume: true,
    pageCount: 458,
    pageCountSource: 'ia-imagecount',
    language: 'en',
    downloadCount: 2000,
  };

  const completeEdition: WorldBookResult = {
    id: 'ia-complete',
    title: 'Middlemarch: A Study of Provincial Life',
    author: 'George Eliot',
    subjects: [],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/middlemarchastu00unkngoog/middlemarchastu00unkngoog.pdf' },
    iaIdentifier: 'middlemarchastu00unkngoog',
    pageCount: 780,
    pageCountSource: 'ia-imagecount',
    language: 'en',
    downloadCount: 1500,
  };

  assert.equal(isPartialVolumeBook(iaVol2, 'Middlemarch'), true);
  assert.equal(isPartialVolumeBook(completeEdition, 'Middlemarch'), false);
  assert.ok(scorePdfEditionQuality(completeEdition, 'Middlemarch') > scorePdfEditionQuality(bwbVol1, 'Middlemarch'));
  assert.ok(scorePdfEditionQuality(bwbVol1, 'Middlemarch') > scorePdfEditionQuality(iaVol2, 'Middlemarch'));
});

test('deduplicateAndRank upgrades partial/bwb PDF editions with complete single-volume scan while keeping EPUB/TXT', () => {
  const gutendex: WorldBookResult = {
    id: 'gutendex-145',
    title: 'Middlemarch',
    author: 'Eliot, George',
    subjects: ['Fiction'],
    sources: ['Gutendex'],
    formats: {
      epub: 'https://www.gutenberg.org/ebooks/145.epub3.images',
      txt: 'https://www.gutenberg.org/ebooks/145.txt.utf-8',
    },
    language: 'en',
    downloadCount: 8000,
  };

  const partialVol2: WorldBookResult = {
    id: 'ia-middlemarchstudy02elio',
    title: 'Middlemarch',
    author: 'George Eliot',
    subjects: ['Fiction'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/middlemarchstudy02elio/middlemarchstudy02elio.pdf' },
    iaIdentifier: 'middlemarchstudy02elio',
    volumeInfo: '2',
    isPartialVolume: true,
    pageCount: 458,
    pageCountSource: 'ia-imagecount',
    language: 'en',
    downloadCount: 1200,
  };

  const olBwb: WorldBookResult = {
    id: 'ol-/works/OL20867W',
    title: 'Middlemarch',
    author: 'George Eliot',
    subjects: ['Fiction'],
    sources: ['Open Library'],
    formats: { pdf: 'https://archive.org/download/bwb_O8-CRM-770/bwb_O8-CRM-770.pdf' },
    iaIdentifier: 'bwb_O8-CRM-770',
    pageCount: 783,
    pageCountSource: 'catalog-estimate',
    language: 'en',
    downloadCount: 3000,
  };

  const completeScan: WorldBookResult = {
    id: 'ia-middlemarchastu00unkngoog',
    title: 'Middlemarch',
    author: 'George Eliot',
    subjects: ['Fiction'],
    sources: ['Internet Archive'],
    formats: { pdf: 'https://archive.org/download/middlemarchastu00unkngoog/middlemarchastu00unkngoog.pdf' },
    iaIdentifier: 'middlemarchastu00unkngoog',
    pageCount: 780,
    pageCountSource: 'ia-imagecount',
    language: 'en',
    downloadCount: 2500,
  };

  const ranked = deduplicateAndRank([gutendex, partialVol2, olBwb, completeScan], 'Middlemarch', 'All Books');
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].iaIdentifier, 'middlemarchastu00unkngoog');
  assert.equal(
    ranked[0].formats.pdf,
    'https://archive.org/download/middlemarchastu00unkngoog/middlemarchastu00unkngoog.pdf'
  );
  assert.equal(ranked[0].formats.epub, 'https://www.gutenberg.org/ebooks/145.epub3.images');
  assert.equal(ranked[0].formats.txt, 'https://www.gutenberg.org/ebooks/145.txt.utf-8');
  assert.equal(ranked[0].pageCount, 780);
  assert.equal(ranked[0].pageCountSource, 'ia-imagecount');
  assert.equal(Boolean(ranked[0].isPartialVolume), false);
});

test('isDirectPrintPlaceholderBook identifies direct-print placeholder stubs without flagging real books', () => {
  const placeholderBook: BookRecord = {
    id: 'stub-1',
    title: 'Middlemarch',
    author: 'George Eliot',
    language: 'en',
    category: 'Fiction',
    format: 'pdf',
    totalWords: 10,
    createdAt: Date.now(),
    directPrintNoOcr: true,
    chapters: [
      {
        index: 0,
        title: 'Pages 1–100',
        paragraphs: ['Original Print PDF pages 1 to 100 loaded directly without OCR.'],
        wordCount: 10,
      },
    ],
  };
  assert.equal(isDirectPrintPlaceholderBook(placeholderBook), true);

  const realBook: BookRecord = {
    ...placeholderBook,
    id: 'real-1',
    chapters: [
      {
        index: 0,
        title: 'Prelude',
        paragraphs: ['Who that cares much to know the history of man, and how the mysterious mixture behaves under the varying experiments of Time...'],
        wordCount: 22,
      },
    ],
  };
  assert.equal(isDirectPrintPlaceholderBook(realBook), false);
});

test('resolvePdfJsAssetUrl and buildPdfDocumentParams resolve PDF.js assets cleanly in Node and browser', () => {
  assert.equal(resolvePdfJsAssetUrl('/pdfjs/pdf.worker.min.mjs'), '/pdfjs/pdf.worker.min.mjs');
  const params = buildPdfDocumentParams(new Uint8Array([1, 2, 3]));
  assert.equal(params.wasmUrl, '/pdfjs/wasm/');
  assert.equal(params.cMapUrl, '/pdfjs/cmaps/');
  assert.equal(params.standardFontDataUrl, '/pdfjs/standard_fonts/');
  assert.equal(params.iccUrl, '/pdfjs/iccs/');
  assert.equal(params.cMapPacked, true);
});

test('DEFAULT_VOICE_PERSONAS includes all 11 Natural Voice Studio voices with valid settings', async () => {
  const { DEFAULT_VOICE_PERSONAS } = await import('../src/services/customizationStore');
  const expectedIds = [
    'antariksh',
    'ashlesha',
    'ruchir',
    'tapan',
    'chitra',
    'ambar',
    'swarit',
    'aabhas',
    'archis',
    'pratyaksh',
    'dipper',
  ];

  for (const id of expectedIds) {
    const persona = DEFAULT_VOICE_PERSONAS.find((p) => p.id === id);
    assert.ok(persona, `Missing voice persona: ${id}`);
    assert.ok(persona.description && persona.description.length > 10);
    assert.ok(typeof persona.defaultPitch === 'number' && persona.defaultPitch >= 0.7 && persona.defaultPitch <= 1.3);
    assert.ok(persona.rateMultiplier >= 0.85 && persona.rateMultiplier <= 1.15);
  }
});

test('splitProsodySegments and TEACHER_VOICE_STYLE_INSTRUCTION enforce patient-teacher conversational pauses and expressive modulation', () => {
  assert.match(TEACHER_VOICE_STYLE_INSTRUCTION, /1\.0x/i);
  assert.match(TEACHER_VOICE_STYLE_INSTRUCTION, /conversational/i);
  assert.match(TEACHER_VOICE_STYLE_INSTRUCTION, /commas/i);

  const segments = splitProsodySegments(
    'Pause here briefly, what makes this idea work? Consider an aside—like a teacher; it explains "clear focus" cleanly.',
    165,
    'en',
    { finePunctuation: true, expressive: true }
  );

  const commaSeg = segments.find((s) => s.text.endsWith(','));
  const questionSeg = segments.find((s) => s.text.endsWith('?'));
  const semicolonSeg = segments.find((s) => s.text.endsWith(';'));
  const emphasisPeriodSeg = segments.find((s) => s.text.includes('"clear focus"') && s.text.endsWith('.'));

  assert.ok(commaSeg, 'Expected comma clause segment');
  assert.ok(questionSeg, 'Expected question clause segment');
  assert.ok(semicolonSeg, 'Expected semicolon/em-dash clause segment');
  assert.ok(emphasisPeriodSeg, 'Expected quoted-emphasis statement segment');

  assert.equal(commaSeg.pauseAfterMs, 240);
  assert.equal(semicolonSeg.pauseAfterMs, 360);
  assert.equal(questionSeg.pauseAfterMs, 680);
  assert.equal(emphasisPeriodSeg.pauseAfterMs, 620);

  assert.ok(questionSeg.pauseAfterMs > semicolonSeg.pauseAfterMs);
  assert.ok(semicolonSeg.pauseAfterMs > commaSeg.pauseAfterMs);
  assert.equal(questionSeg.contour, 'question');
  assert.equal(questionSeg.pitchOffsetSemitones, 0);
  assert.equal(commaSeg.pitchOffsetSemitones, 0);
  assert.equal(emphasisPeriodSeg.contour, 'emphasis');
  assert.ok(emphasisPeriodSeg.rateFactor < 1.0);
});

test('mediaSessionManager computes accurate position/seek metrics and dispatches Media Session handlers', () => {
  const sentences = [
    'This is the opening sentence of our audiobook chapter.',
    'Here is a second sentence explaining concepts patiently.',
    'Finally, we conclude the lesson with a calm closing note.',
  ];

  const metricsMid = computeMediaPositionMetrics(sentences, 1, 0.9);
  assert.ok(metricsMid.duration > 3);
  assert.ok(metricsMid.position > 0 && metricsMid.position < metricsMid.duration);
  assert.equal(metricsMid.playbackRate, 0.9);

  assert.equal(findSentenceIndexAtTime(sentences, 0), 0);
  assert.equal(findSentenceIndexAtTime(sentences, metricsMid.duration + 10), 2);

  assert.equal(computeSeekTargetIndex(sentences, 0, 10, 'forward'), 2);
  assert.equal(computeSeekTargetIndex(sentences, 2, 10, 'backward') < 2, true);
  assert.equal(computeSeekTargetIndex(sentences, 0, 10, 'backward'), 0);

  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalMediaMetadata = (globalThis as { MediaMetadata?: unknown }).MediaMetadata;
  const registeredHandlers = new Map<string, (details?: Record<string, unknown>) => void>();
  let recordedPosition: unknown = null;
  const mockMediaSession = {
    metadata: null as unknown,
    playbackState: 'none' as string,
    setPositionState(pos?: unknown) {
      recordedPosition = pos ?? null;
    },
    setActionHandler(action: string, handler: ((details?: Record<string, unknown>) => void) | null) {
      if (handler) registeredHandlers.set(action, handler);
      else registeredHandlers.delete(action);
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaSession: mockMediaSession },
  });
  (globalThis as { MediaMetadata?: unknown }).MediaMetadata = class MockMediaMetadata {
    title: string;
    artist: string;
    album: string;
    artwork: unknown[];
    constructor(init: { title: string; artist: string; album: string; artwork?: unknown[] }) {
      this.title = init.title;
      this.artist = init.artist;
      this.album = init.album;
      this.artwork = init.artwork || [];
    }
  };

  try {
    syncMediaSessionMetadata({
      title: 'Chapter 1: Prelude',
      artist: 'George Eliot · Meera',
      album: 'Middlemarch',
    });
    assert.ok(mockMediaSession.metadata);
    assert.equal((mockMediaSession.metadata as { title: string }).title, 'Chapter 1: Prelude');
    assert.equal((mockMediaSession.metadata as { album: string }).album, 'Middlemarch');

    syncMediaSessionPlaybackState('playing');
    assert.equal(mockMediaSession.playbackState, 'playing');

    syncMediaSessionPosition(sentences, 1, 0.9);
    assert.ok(recordedPosition);
    assert.equal((recordedPosition as { playbackRate: number }).playbackRate, 0.9);

    const events: string[] = [];
    const cleanup = registerMediaSessionHandlers({
      onPlay: () => events.push('play'),
      onPause: () => events.push('pause'),
      onStop: () => events.push('stop'),
      onPrevTrack: () => events.push('prev'),
      onNextTrack: () => events.push('next'),
      onSeekBackward: (sec) => events.push(`back:${sec}`),
      onSeekForward: (sec) => events.push(`fwd:${sec}`),
      onSeekTo: (sec) => events.push(`seek:${sec}`),
    });

    registeredHandlers.get('play')?.({});
    registeredHandlers.get('pause')?.({});
    registeredHandlers.get('previoustrack')?.({});
    registeredHandlers.get('nexttrack')?.({});
    registeredHandlers.get('seekbackward')?.({ seekOffset: 15 });
    registeredHandlers.get('seekforward')?.({ seekOffset: 15 });
    registeredHandlers.get('seekto')?.({ seekTime: 4.5 });
    registeredHandlers.get('stop')?.({});

    assert.deepEqual(events, ['play', 'pause', 'prev', 'next', 'back:15', 'fwd:15', 'seek:4.5', 'stop']);

    cleanup();
    assert.equal(registeredHandlers.size, 0);
  } finally {
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    }
    (globalThis as { MediaMetadata?: unknown }).MediaMetadata = originalMediaMetadata;
  }
});

test('detectAutoToneCue and splitProsodySegments adapt cadence across headings, questions, lists, and explanations', () => {
  assert.equal(detectAutoToneCue('Chapter 1: Foundations of Geometry'), 'heading');
  assert.equal(detectAutoToneCue('अध्याय 2: प्रकाश का अपवर्तन'), 'heading');
  assert.equal(detectAutoToneCue('Why does refraction bend light rays?'), 'question');
  assert.equal(detectAutoToneCue('1. Measure the angle of incidence carefully.'), 'list');
  assert.equal(detectAutoToneCue('Because light slows down in glass, its path bends toward the normal.'), 'explanation');

  const headingSegs = splitProsodySegments('Chapter 1: Foundations of Geometry', 165, 'en', {
    finePunctuation: true,
    expressive: true,
    autoTone: true,
  });
  assert.equal(headingSegs[0].contour, 'heading');
  assert.equal(headingSegs[0].pauseAfterMs, 760);
  assert.ok(headingSegs[0].rateFactor < 0.95);

  const listSegs = splitProsodySegments('1. Measure the angle of incidence carefully.', 165, 'en', {
    finePunctuation: true,
    expressive: true,
    autoTone: true,
  });
  assert.equal(listSegs[0].contour, 'list');

  const explainSegs = splitProsodySegments(
    'Because light slows down in glass, its path bends toward the normal.',
    165,
    'en',
    { finePunctuation: false, expressive: true, autoTone: true }
  );
  assert.equal(explainSegs[0].contour, 'explanation');
});

test('all 23 voice personas bind to valid Neural Voice Studio models with accurate pitch, tone, and backward compatibility', async () => {
  const {
    DEFAULT_VOICE_PERSONAS,
    resolveVoiceProfileBinding,
    VALID_NEURAL_VOICE_MODELS,
  } = await import('../src/services/customizationStore');

  assert.equal(DEFAULT_VOICE_PERSONAS.length, 23);
  const validModels = new Set<string>(VALID_NEURAL_VOICE_MODELS);
  const seenStyles = new Set<string>();
  const seenTones = new Set<string>();

  for (const persona of DEFAULT_VOICE_PERSONAS) {
    assert.ok(persona.neuralVoiceName && validModels.has(persona.neuralVoiceName), `${persona.id} missing valid neuralVoiceName`);
    assert.ok(persona.studioCategory, `${persona.id} missing studioCategory`);
    assert.ok(persona.defaultTone, `${persona.id} missing defaultTone`);
    assert.ok(persona.modulationStyle && persona.modulationStyle.length > 10, `${persona.id} missing modulationStyle`);

    const binding = resolveVoiceProfileBinding(persona);
    assert.equal(binding.personaId, persona.id);
    assert.equal(binding.neuralVoiceName, persona.neuralVoiceName);
    assert.equal(binding.category, persona.studioCategory);
    assert.equal(binding.tone, persona.defaultTone);
    assert.equal(binding.pitch, persona.defaultPitch);
    assert.equal(binding.volume, persona.defaultVolume);
    assert.equal(binding.rateMultiplier, persona.rateMultiplier);

    seenStyles.add(binding.category);
    seenTones.add(binding.tone);
  }

  assert.deepEqual(Array.from(seenStyles).sort(), ['energetic', 'narrator', 'teacher']);
  assert.deepEqual(Array.from(seenTones).sort(), ['balanced', 'calm', 'teacher']);

  // Verify all Teacher, Balanced, and Calm Narrator profiles bind to natural 1.0 pitch
  const antariksh = resolveVoiceProfileBinding(DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'antariksh'));
  assert.equal(antariksh.neuralVoiceName, 'Orus');
  assert.equal(antariksh.category, 'teacher');
  assert.equal(antariksh.tone, 'teacher');
  assert.equal(antariksh.pitch, 1.0);
  assert.equal(antariksh.defaultPace, 0.9);
  assert.equal(antariksh.expressive, true);

  const kore = resolveVoiceProfileBinding(DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'kore'));
  assert.equal(kore.neuralVoiceName, 'Kore');
  assert.equal(kore.category, 'narrator');
  assert.equal(kore.tone, 'balanced');
  assert.equal(kore.pitch, 1.0);
  assert.equal(kore.defaultPace, 1.0);
  assert.equal(kore.expressive, true);

  const charon = resolveVoiceProfileBinding(DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'charon'));
  assert.equal(charon.neuralVoiceName, 'Charon');
  assert.equal(charon.category, 'narrator');
  assert.equal(charon.tone, 'calm');
  assert.equal(charon.pitch, 1.0);
  assert.equal(charon.defaultPace, 0.95);
  assert.equal(charon.expressive, false);

  // Manual tone/style override respects override while keeping natural 1.0 pitch & synthesis model
  const charonAsTeacher = resolveVoiceProfileBinding(
    DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'charon'),
    'teacher',
    'teacher'
  );
  assert.equal(charonAsTeacher.neuralVoiceName, 'Charon');
  assert.equal(charonAsTeacher.category, 'teacher');
  assert.equal(charonAsTeacher.tone, 'teacher');
  assert.equal(charonAsTeacher.pitch, 1.0);
  assert.equal(charonAsTeacher.defaultPace, 0.9);
  assert.equal(charonAsTeacher.expressive, true);

  // Backward compatibility: legacy custom persona from older localStorage normalizes pitch to natural 1.0
  const legacyCustomFemale = resolveVoiceProfileBinding({
    id: 'custom-legacy-1',
    label: 'Ananya · Female · Calm',
    gender: 'female',
    pitchOffset: 0.04,
    rateMultiplier: 0.97,
    isCustom: true,
  });
  assert.equal(legacyCustomFemale.neuralVoiceName, 'Zephyr');
  assert.equal(legacyCustomFemale.category, 'narrator');
  assert.equal(legacyCustomFemale.tone, 'calm');
  assert.equal(legacyCustomFemale.pitch, 1.0);
  assert.equal(legacyCustomFemale.volume, 1.0);

  const legacyCustomMaleTeacher = resolveVoiceProfileBinding({
    id: 'custom-legacy-2',
    label: 'Guruji · Male · Teacher',
    gender: 'male',
    pitchOffset: -0.05,
    rateMultiplier: 0.92,
    isCustom: true,
  });
  assert.equal(legacyCustomMaleTeacher.neuralVoiceName, 'Orus');
  assert.equal(legacyCustomMaleTeacher.category, 'teacher');
  assert.equal(legacyCustomMaleTeacher.tone, 'teacher');
  assert.equal(legacyCustomMaleTeacher.pitch, 1.0);
  assert.equal(legacyCustomMaleTeacher.defaultPace, 0.9);
});

test('sessionStateStore persists language, translation mode, voice studio, and reader state across reloads', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  // Fresh storage returns valid defaults
  const initial = loadSessionPrefs(mockStorage);
  assert.equal(initial.targetLang, DEFAULT_SESSION_PREFERENCES.targetLang);
  assert.equal(initial.translationMode, 'free');

  // Partial update persists target language, voice settings, and active book/page/sentence
  saveSessionPrefs(
    {
      activeTab: 'library',
      readerSubTab: 'translated',
      lastReadingSubTab: 'translated',
      targetLang: 'ta',
      translationMode: 'tutor',
      keepTechTerms: true,
      simpleOutput: true,
      activeBookId: 'book-42',
      chapterIndex: 3,
      sentenceIndex: 14,
      pdfPage: 19,
      isDualPane: true,
      isTranslatedAudio: true,
      personaId: 'antariksh',
      studioCategory: 'teacher',
      studioTone: 'teacher',
      rate: 0.85,
      voiceTranslatorTargetLang: 'kn',
      quranSelectedSurah: 36,
    },
    mockStorage
  );

  // Subsequent incremental update must preserve previously stored keys
  saveSessionPrefs({ zoomPercent: 140 }, mockStorage);

  const reloaded = loadSessionPrefs(mockStorage);
  assert.equal(reloaded.activeTab, 'library');
  assert.equal(reloaded.readerSubTab, 'translated');
  assert.equal(reloaded.lastReadingSubTab, 'translated');
  assert.equal(reloaded.targetLang, 'ta');
  assert.equal(reloaded.translationMode, 'tutor');
  assert.equal(reloaded.keepTechTerms, true);
  assert.equal(reloaded.simpleOutput, true);
  assert.equal(reloaded.activeBookId, 'book-42');
  assert.equal(reloaded.chapterIndex, 3);
  assert.equal(reloaded.sentenceIndex, 14);
  assert.equal(reloaded.pdfPage, 19);
  assert.equal(reloaded.isDualPane, true);
  assert.equal(reloaded.isTranslatedAudio, true);
  assert.equal(reloaded.personaId, 'antariksh');
  assert.equal(reloaded.rate, 0.85);
  assert.equal(reloaded.zoomPercent, 140);
  assert.equal(reloaded.voiceTranslatorTargetLang, 'kn');
  assert.equal(reloaded.quranSelectedSurah, 36);

  // Out-of-bounds / corrupted values are sanitized safely
  const sanitized = sanitizeSessionPreferences({
    chapterIndex: -5,
    pdfPage: 0,
    zoomPercent: 999,
    quranSelectedSurah: 999,
    targetLang: '   ',
  });
  assert.equal(sanitized.chapterIndex, 0);
  assert.equal(sanitized.pdfPage, 1);
  assert.equal(sanitized.zoomPercent, 200);
  assert.equal(sanitized.quranSelectedSurah, 114);
  assert.equal(sanitized.targetLang, 'hi');

  // Dynamic fontScalePercent persistence, clamping, legacy migration & px calculation
  assert.equal(DEFAULT_SESSION_PREFERENCES.fontScalePercent, 100);
  assert.equal(sanitizeSessionPreferences({ fontScalePercent: 40 }).fontScalePercent, MIN_FONT_SCALE_PERCENT);
  assert.equal(sanitizeSessionPreferences({ fontScalePercent: 300 }).fontScalePercent, MAX_FONT_SCALE_PERCENT);
  assert.equal(sanitizeSessionPreferences({ textScale: 'large' }).fontScalePercent, 118);
  assert.equal(sanitizeSessionPreferences({ textScale: 'xlarge' }).fontScalePercent, 138);
  assert.equal(textScaleFromFontScalePercent(100), 'normal');
  assert.equal(textScaleFromFontScalePercent(120), 'large');
  assert.equal(textScaleFromFontScalePercent(145), 'xlarge');
  assert.equal(computeReaderFontSizePx(16, 115, 100), 16);
  assert.equal(computeReaderFontSizePx(16, 115, 150), 24);
  assert.equal(computeReaderFontSizePx(16, 115, 75), 12);
});

test('buildTranslationCacheKey, extractBookIdFromTranslationCacheKey, and resolveResumeBookTarget preserve language and Resume position', () => {
  const key = buildTranslationCacheKey('book-xyz', 'page-12', 'bn', 'literal', true, false);
  assert.equal(key, 'book-xyz::page-12::bn::literal::1::0');
  assert.equal(extractBookIdFromTranslationCacheKey(key), 'book-xyz');

  const bookA: BookRecord = {
    id: 'book-a',
    title: 'Book A',
    author: 'Author A',
    language: 'en',
    category: 'Fiction',
    format: 'pdf',
    totalWords: 1000,
    totalPages: 25,
    createdAt: 1000,
    chapters: [
      { index: 0, title: 'Ch 1', paragraphs: ['p1'], wordCount: 500, startPage: 1, endPage: 10 },
      { index: 1, title: 'Ch 2', paragraphs: ['p2'], wordCount: 500, startPage: 11, endPage: 25 },
    ],
  };

  const bookB: BookRecord = {
    id: 'book-b',
    title: 'Book B',
    author: 'Author B',
    language: 'ur',
    category: 'Philosophy',
    format: 'epub',
    totalWords: 800,
    totalPages: 12,
    createdAt: 2000,
    chapters: [
      { index: 0, title: 'Ch 1', paragraphs: ['p1'], wordCount: 400, startPage: 1, endPage: 6 },
      { index: 1, title: 'Ch 2', paragraphs: ['p2'], wordCount: 400, startPage: 7, endPage: 12 },
    ],
  };

  const progressMap: Record<string, ReadingProgress> = {
    'book-a': {
      bookId: 'book-a',
      chapterIndex: 1,
      sentenceIndex: 7,
      pageNumber: 14,
      percentage: 68,
      updatedAt: 5000,
      targetLang: 'hi',
      readerSubTab: 'translated',
      isDualPane: true,
      isTranslatedAudio: true,
    },
    'book-b': {
      bookId: 'book-b',
      chapterIndex: 1,
      sentenceIndex: 3,
      percentage: 55,
      updatedAt: 4000,
      // Legacy record without optional readerSubTab/pageNumber fields
    },
  };

  // User changed targetLang to Gujarati ('gu') before resuming Book A
  const prefs = sanitizeSessionPreferences({
    activeBookId: 'book-a',
    chapterIndex: 1,
    sentenceIndex: 7,
    pdfPage: 14,
    readerSubTab: 'translated',
    lastReadingSubTab: 'translated',
    isDualPane: true,
    isTranslatedAudio: true,
    targetLang: 'gu',
    translationMode: 'tutor',
    keepTechTerms: true,
    simpleOutput: false,
  });

  const resumeSameBook = resolveResumeBookTarget([bookA, bookB], progressMap, prefs, 'book-a');
  assert.equal(resumeSameBook.book?.id, 'book-a');
  assert.equal(resumeSameBook.chapterIndex, 1);
  assert.equal(resumeSameBook.sentenceIndex, 7);
  assert.equal(resumeSameBook.pdfPage, 14);
  assert.equal(resumeSameBook.readerSubTab, 'translated');
  assert.equal(resumeSameBook.isDualPane, true);
  assert.equal(resumeSameBook.isTranslatedAudio, true);
  // Preserves current targetLang ('gu') and translation config without resetting to 'hi'
  assert.equal(resumeSameBook.targetLang, 'gu');
  assert.equal(resumeSameBook.translationMode, 'tutor');
  assert.equal(resumeSameBook.keepTechTerms, true);

  // Switching via Resume to legacy Book B restores its progress + chapter startPage and still preserves targetLang ('gu')
  const resumeLegacyBook = resolveResumeBookTarget([bookA, bookB], progressMap, prefs, 'book-b');
  assert.equal(resumeLegacyBook.book?.id, 'book-b');
  assert.equal(resumeLegacyBook.chapterIndex, 1);
  assert.equal(resumeLegacyBook.sentenceIndex, 3);
  assert.equal(resumeLegacyBook.pdfPage, 7);
  assert.equal(resumeLegacyBook.readerSubTab, 'original');
  assert.equal(resumeLegacyBook.isDualPane, false);
  assert.equal(resumeLegacyBook.targetLang, 'gu');

  // Initial boot without explicit activeBookId picks most recently updated ReadingProgress
  const coldBootPrefs = sanitizeSessionPreferences({ activeBookId: null, targetLang: 'mr' });
  const coldBoot = resolveResumeBookTarget([bookB, bookA], progressMap, coldBootPrefs, undefined, {
    initialBoot: true,
  });
  assert.equal(coldBoot.book?.id, 'book-a');
  assert.equal(coldBoot.pdfPage, 14);
  assert.equal(coldBoot.readerSubTab, 'translated');
  assert.equal(coldBoot.targetLang, 'mr');
});

test('sessionStateStore persists and sanitizes accurate audio resume checkpoints', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  saveSessionPrefs(
    {
      audioBookId: 'book-resume-9',
      audioChapterIndex: 4,
      audioSentenceIndex: 27,
      audioPdfPage: 42,
      audioIsTranslated: true,
      audioTargetLang: 'bn',
      audioUpdatedAt: 1700000123,
    },
    mockStorage
  );

  // Changing reader view preferences must not wipe the saved audio checkpoint
  saveSessionPrefs({ activeBookId: 'other-book', chapterIndex: 0, sentenceIndex: 0 }, mockStorage);

  const reloaded = loadSessionPrefs(mockStorage);
  assert.equal(reloaded.audioBookId, 'book-resume-9');
  assert.equal(reloaded.audioChapterIndex, 4);
  assert.equal(reloaded.audioSentenceIndex, 27);
  assert.equal(reloaded.audioPdfPage, 42);
  assert.equal(reloaded.audioIsTranslated, true);
  assert.equal(reloaded.audioTargetLang, 'bn');
  assert.equal(reloaded.audioUpdatedAt, 1700000123);

  const sanitized = sanitizeSessionPreferences({
    audioBookId: '   ',
    audioChapterIndex: -3,
    audioSentenceIndex: -10,
    audioPdfPage: 0,
    audioTargetLang: '',
    targetLang: 'ta',
    audioUpdatedAt: -100,
  });
  assert.equal(sanitized.audioBookId, null);
  assert.equal(sanitized.audioChapterIndex, 0);
  assert.equal(sanitized.audioSentenceIndex, 0);
  assert.equal(sanitized.audioPdfPage, 1);
  assert.equal(sanitized.audioTargetLang, 'ta');
  assert.equal(sanitized.audioUpdatedAt, 0);
});

test('AudiobookEngine maintains continuous playback offline until manually stopped', async () => {
  const { AudiobookEngine, isDeviceOffline } = await import('../src/services/audiobookEngine');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origAudio = (globalThis as { Audio?: unknown }).Audio;

  class MockAudio {
    src = '';
    muted = false;
    volume = 1;
    playbackRate = 1;
    duration = 1;
    currentTime = 0;
    onplay: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    setAttribute() {}
    removeAttribute() {}
    load() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false, userAgent: 'node-test' },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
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
    assert.equal(isDeviceOffline(), true);

    const playEvents: Array<{ playing: boolean; reason?: string }> = [];
    const fallbackNotices: string[] = [];
    const sentenceEvents: number[] = [];
    let chapterCompleted = 0;

    const engine = new AudiobookEngine({
      onSentenceChange: (idx) => sentenceEvents.push(idx),
      onWordChange: () => {},
      onPlayStateChange: (playing, reason) => playEvents.push({ playing, reason }),
      onFallbackNotice: (mode) => fallbackNotices.push(mode),
      onChapterComplete: () => {
        chapterCompleted++;
      },
    });

    engine.setQueue(['Hello.', 'World.'], 'en-US', 0);
    engine.play(0);

    const deadline = Date.now() + 300;
    while (chapterCompleted < 1 && Date.now() < deadline) {
      await new Promise((r) => globalThis.setTimeout(r, 15));
    }

    assert.ok(fallbackNotices.includes('offline-local'));
    assert.ok(sentenceEvents.includes(0));
    assert.ok(sentenceEvents.includes(1));
    assert.equal(chapterCompleted, 1);

    // Manual pause triggers explicit 'manual' stop reason
    engine.setQueue(['One.', 'Two.', 'Three.'], 'en-US', 0);
    engine.play(0);
    engine.pause();
    const lastStop = playEvents[playEvents.length - 1];
    assert.deepEqual(lastStop, { playing: false, reason: 'manual' });
    engine.destroy();
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('computeEffectiveSpeechRate and sanitizeSessionPreferences enforce comfortable 0.6x-1.8x reading speed bounds', () => {
  const normalEnergetic = computeEffectiveSpeechRate(1.0, 1.01, 'energetic', 'balanced');
  assert.ok(normalEnergetic >= 1.0 && normalEnergetic <= 1.06, `Expected natural ~1.01, got ${normalEnergetic}`);

  const calmTeacher = computeEffectiveSpeechRate(0.9, 0.96, 'teacher', 'teacher');
  assert.ok(calmTeacher >= 0.8 && calmTeacher <= 0.88, `Expected gentle ~0.86, got ${calmTeacher}`);

  assert.equal(computeEffectiveSpeechRate(2.4, 1.2, 'energetic', 'balanced'), MAX_EFFECTIVE_SPEECH_RATE);
  assert.equal(computeEffectiveSpeechRate(0.3, 0.8, 'narrator', 'calm'), MIN_EFFECTIVE_SPEECH_RATE);
  assert.equal(MIN_SPEECH_RATE, 0.6);
  assert.equal(MAX_SPEECH_RATE, 1.8);

  const clampedHigh = sanitizeSessionPreferences({ rate: 2.4 });
  const clampedLow = sanitizeSessionPreferences({ rate: 0.25 });
  assert.equal(clampedHigh.rate, MAX_SPEECH_RATE);
  assert.equal(clampedLow.rate, MIN_SPEECH_RATE);
});

test('AudiobookEngine handles async Promise<boolean> auto-next page continuation without premature stop', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origAudio = (globalThis as { Audio?: unknown }).Audio;

  class MockAudio {
    src = '';
    muted = false;
    volume = 1;
    playbackRate = 1;
    duration = 1;
    currentTime = 0;
    onplay: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    setAttribute() {}
    removeAttribute() {}
    load() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false, userAgent: 'node-test' },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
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
    const playEvents: Array<{ playing: boolean; reason?: string }> = [];
    let pageAdvances = 0;

    let engineRef!: InstanceType<typeof AudiobookEngine>;
    engineRef = new AudiobookEngine({
      onSentenceChange: () => {},
      onWordChange: () => {},
      onPlayStateChange: (playing, reason) => playEvents.push({ playing, reason }),
      onFallbackNotice: () => {},
      onChapterComplete: async () => {
        pageAdvances++;
        if (pageAdvances === 1) {
          await new Promise((r) => globalThis.setTimeout(r, 15));
          engineRef.setQueue(['Page two sentence.'], 'en-US', 0);
          engineRef.play(0);
          return true;
        }
        return false;
      },
    });

    engineRef.setQueue(['Page one sentence.'], 'en-US', 0);
    engineRef.play(0);

    await new Promise((r) => globalThis.setTimeout(r, 120));

    assert.equal(pageAdvances, 2);
    // Only one 'complete' stop should occur—at the very end after the second page returns false.
    const completeStops = playEvents.filter((e) => !e.playing && e.reason === 'complete');
    assert.equal(completeStops.length, 1);
    engineRef.destroy();
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('SpeechSynthesisService configures voice settings, creates SpeechSynthesisUtterance, and supports start, pause, resume, and stop', async () => {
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
      voiceURI: 'en-local-1',
      name: 'David Local',
      lang: 'en-US',
      localService: true,
      default: false,
    },
    {
      voiceURI: 'en-neural-f',
      name: 'Jenny Natural Online',
      lang: 'en-US',
      localService: false,
      default: true,
    },
    {
      voiceURI: 'hi-neural-f',
      name: 'Swara Natural',
      lang: 'hi-IN',
      localService: false,
      default: false,
    },
  ] as unknown as SpeechSynthesisVoice[];

  const spokenUtterances: MockUtterance[] = [];
  let pauseCalls = 0;
  let resumeCalls = 0;
  let cancelCalls = 0;
  const uttHolder: { current: MockUtterance | null } = { current: null };

  const mockSynth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => mockVoices,
    speak(utt: MockUtterance) {
      uttHolder.current = utt;
      spokenUtterances.push(utt);
      mockSynth.speaking = true;
      mockSynth.paused = false;
      utt.onstart?.();
      utt.onboundary?.({ charIndex: 0, charLength: 4 });
    },
    pause() {
      pauseCalls++;
      mockSynth.paused = true;
      uttHolder.current?.onpause?.();
    },
    resume() {
      resumeCalls++;
      mockSynth.paused = false;
      uttHolder.current?.onresume?.();
    },
    cancel() {
      cancelCalls++;
      mockSynth.speaking = false;
      mockSynth.paused = false;
      uttHolder.current = null;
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

  let service: InstanceType<typeof SpeechSynthesisService> | null = null;
  try {
    const events: string[] = [];
    const boundaryOffsets: number[] = [];

    service = new SpeechSynthesisService(
      {
        lang: 'en-US',
        rate: 0.95,
        pitch: 1.05,
        volume: 0.85,
        voiceMode: 'neural',
      },
      {
        onStateChange: (state, reason) => events.push(`state:${state}:${reason}`),
        onStart: () => events.push('start'),
        onPause: () => events.push('pause'),
        onResume: () => events.push('resume'),
        onEnd: () => events.push('end'),
        onChunkStart: (idx, total) => events.push(`chunk:${idx}/${total}`),
        onBoundary: (ev) => boundaryOffsets.push(ev.overallCharIndex),
      }
    );

    assert.equal(service.isSupported(), true);

    // 1. Utterance creation applies resolved language, rate, pitch, volume, and selects matching voice
    const uttEn = service.createUtterance('Hello learner, welcome back.');
    assert.equal(uttEn.text, 'Hello learner, welcome back.');
    assert.equal(uttEn.lang, 'en-US');
    assert.equal(uttEn.volume, 0.85);
    assert.ok(uttEn.rate >= 0.7 && uttEn.rate <= 1.1);
    assert.equal(uttEn.voice?.voiceURI, 'en-neural-f');

    const uttHi = service.createUtterance('नमस्ते, आज हम विज्ञान पढ़ेंगे।', {
      lang: 'hi',
      voiceMode: 'neural',
    });
    assert.equal(uttHi.lang, 'hi-IN');
    assert.equal(uttHi.voice?.voiceURI, 'hi-neural-f');

    // 2. Continuous reading lifecycle: start -> pause -> resume -> complete
    const readingPromise = service.speak([
      'First reading sentence.',
      'Second reading sentence.',
    ]);

    assert.equal(service.getState(), 'playing');
    assert.equal(spokenUtterances.length, 1);

    assert.equal(service.pause(), true);
    assert.equal(service.getState(), 'paused');
    assert.equal(pauseCalls, 1);

    assert.equal(service.resume(), true);
    assert.equal(service.getState(), 'playing');
    assert.equal(resumeCalls, 1);

    // Finish first chunk -> advances automatically to second chunk
    uttHolder.current?.onend?.();
    await new Promise((r) => globalThis.setTimeout(r, 25));
    assert.equal(spokenUtterances.length, 2);
    assert.equal(spokenUtterances[1].text, 'Second reading sentence.');

    // Finish second chunk -> completes naturally and resolves true
    mockSynth.speaking = false;
    uttHolder.current?.onend?.();
    const completed = await readingPromise;
    assert.equal(completed, true);
    assert.equal(service.getState(), 'idle');
    assert.ok(boundaryOffsets.includes(0));
    assert.ok(events.includes('start'));
    assert.ok(events.includes('pause'));
    assert.ok(events.includes('resume'));
    assert.ok(events.includes('end'));
    assert.ok(events.includes('state:idle:complete'));

    // 3. Stop cancels active utterance and resolves false
    const cancelPromise = service.speak('Third sentence interrupted.');
    assert.equal(service.getState(), 'playing');
    service.stop();
    assert.equal(service.getState(), 'idle');
    assert.ok(cancelCalls >= 1);
    const stoppedCompleted = await cancelPromise;
    assert.equal(stoppedCompleted, false);
  } finally {
    service?.destroy();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('AudiobookEngine pauses and resumes native SpeechSynthesis without restarting the current sentence', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  const origAudio = (globalThis as { Audio?: unknown }).Audio;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  class MockAudio {
    src = '';
    muted = false;
    volume = 1;
    playbackRate = 1;
    duration = 1;
    currentTime = 0;
    onplay: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    setAttribute() {}
    removeAttribute() {}
    load() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  }

  class MockUtterance {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    onstart: (() => void) | null = null;
    onboundary: ((ev: { charIndex: number }) => void) | null = null;
    onpause: (() => void) | null = null;
    onresume: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error?: string }) => void) | null = null;
    constructor(text = '') {
      this.text = text;
    }
  }

  const spoken: MockUtterance[] = [];
  let pauseCalls = 0;
  let resumeCalls = 0;
  const activeHolder: { current: MockUtterance | null } = { current: null };

  const mockSynth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => [
      {
        voiceURI: 'en-local-1',
        name: 'Local English',
        lang: 'en-US',
        localService: true,
        default: true,
      } as unknown as SpeechSynthesisVoice,
    ],
    speak(utt: MockUtterance) {
      activeHolder.current = utt;
      spoken.push(utt);
      mockSynth.speaking = true;
      mockSynth.paused = false;
      utt.onstart?.();
    },
    pause() {
      pauseCalls++;
      mockSynth.paused = true;
      activeHolder.current?.onpause?.();
    },
    resume() {
      resumeCalls++;
      mockSynth.paused = false;
      activeHolder.current?.onresume?.();
    },
    cancel() {
      mockSynth.speaking = false;
      mockSynth.paused = false;
      activeHolder.current = null;
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'node-test' },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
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

  let engine: InstanceType<typeof AudiobookEngine> | null = null;
  try {
    const sentenceEvents: number[] = [];
    const playStates: Array<{ playing: boolean; reason?: string }> = [];

    engine = new AudiobookEngine({
      onSentenceChange: (idx) => sentenceEvents.push(idx),
      onWordChange: () => {},
      onPlayStateChange: (playing, reason) => playStates.push({ playing, reason }),
      onChapterComplete: () => {},
    });

    engine.setSettings({ voiceMode: 'system', speechLang: 'en-US' });
    engine.setQueue(['Opening sentence.', 'Follow-up sentence.'], 'en-US', 0);
    engine.play(0);

    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].text, 'Opening sentence.');

    // Pause native speech mid-sentence
    engine.pause();
    assert.equal(pauseCalls, 1);
    assert.deepEqual(playStates[playStates.length - 1], { playing: false, reason: 'manual' });

    // Resume via togglePlay -> calls window.speechSynthesis.resume() without re-creating sentence 0
    engine.togglePlay();
    assert.equal(resumeCalls, 1);
    assert.equal(spoken.length, 1);
    assert.deepEqual(playStates[playStates.length - 1], { playing: true, reason: 'manual' });

    // Complete first sentence -> automatically advances to second sentence
    mockSynth.speaking = false;
    activeHolder.current?.onend?.();
    await new Promise((r) => globalThis.setTimeout(r, 25));

    assert.equal(spoken.length, 2);
    assert.equal(spoken[1].text, 'Follow-up sentence.');
    assert.ok(sentenceEvents.includes(1));
  } finally {
    engine?.destroy();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('literary mode persists in sessionStateStore and analyzeAndRewriteLiteraryStyle preserves style & propagates errors', async () => {
  const sanitized = sanitizeSessionPreferences({ translationMode: 'literary', targetLang: 'en' });
  assert.equal(sanitized.translationMode, 'literary');
  assert.equal(
    buildTranslationCacheKey('book-lit', 2, 'hi', 'literary', false, false),
    'book-lit::2::hi::literary::0::0'
  );

  const origFetch = globalThis.fetch;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'node-test' },
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    requests.push({ url, body });

    if (url === '/api/literary-rewrite') {
      if (String(body.text || '').includes('TRIGGER_ERR')) {
        return new Response(JSON.stringify({ error: 'Gemini key missing' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          analysis: {
            tone: 'Elegiac, unhurried, and quietly observant',
            sentenceStructure: 'Long, balanced periodic clauses punctuated by brief pauses',
            emotionalDepth: 'Deeply nostalgic undercurrent restrained by understated diction',
            authorVoice: 'Intimate literary realism with tactile sensory imagery',
            cadenceNotes: 'Flows naturally with measured breathing across clauses',
          },
          rewrittenText:
            'The rain lingered against the shuttered glass, carrying the quiet weight of years left unspoken.',
          sourceLang: 'en',
          targetLang: 'same',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === '/api/translate') {
      return new Response(
        JSON.stringify([
          [
            [
              'The rain lingered against the shuttered glass, carrying the quiet weight of years left unspoken.',
              body.q,
            ],
          ],
          null,
          'en',
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  try {
    const res = await analyzeAndRewriteLiteraryStyle(
      'The rain fell softly against the window, holding the memory of every unspoken year.',
      'en',
      'en'
    );
    assert.equal(requests[0].url, '/api/literary-rewrite');
    assert.equal(requests[0].body.targetLang, 'same');
    assert.equal(res.analysis.tone, 'Elegiac, unhurried, and quietly observant');
    assert.ok(res.rewrittenText.includes('shuttered glass'));

    // Literary mode in translateParagraphsAligned must NOT short-circuit when sourceLang === targetLang
    const aligned = await translateParagraphsAligned(
      ['A short literary sentence in English.'],
      'en',
      'en',
      () => {},
      undefined,
      { mode: 'literary', simple: true }
    );
    assert.equal(aligned.length, 1);
    const translateReq = requests.find((r) => r.url === '/api/translate');
    assert.ok(translateReq);
    assert.equal(translateReq.body.mode, 'literary');
    assert.equal(translateReq.body.simple, false);

    // Errors from /api/literary-rewrite must propagate cleanly (no masked fallback)
    await assert.rejects(
      () => analyzeAndRewriteLiteraryStyle('TRIGGER_ERR sample passage.', 'en', 'hi'),
      /Gemini key missing/
    );
  } finally {
    globalThis.fetch = origFetch;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});

test('prepareTextForTts heals PDF line wraps and expands abbreviations/symbols clearly in English and Hindi', () => {
  const english = prepareTextForTts(
    'Dr. Rao noted that vio- lence dropped by 25%, e.g., see Fig. 2 & Vol. II (p. 14) at 37°C during 1990–2000.',
    'en'
  );
  assert.match(english, /\bDoctor Rao\b/);
  assert.match(english, /\bviolence\b/);
  assert.match(english, /25 percent/);
  assert.match(english, /for example,/);
  assert.match(english, /Figure 2/);
  assert.match(english, /Volume II/);
  assert.match(english, /page 14/);
  assert.match(english, /37 degrees Celsius/);
  assert.match(english, /1990 to 2000/);

  const hindi = prepareTextForTts(
    'डॉ. शर्मा ने कहा कि अनि- वार्य शिक्षा पर ₹500 और 40% बजट बढ़ा; पृ. 12 व उदा. देखें (1947–1950)।',
    'hi'
  );
  assert.match(hindi, /डॉक्टर शर्मा/);
  assert.match(hindi, /अनिवार्य/);
  assert.match(hindi, /500 रुपये/);
  assert.match(hindi, /40 प्रतिशत/);
  assert.match(hindi, /पृष्ठ 12/);
  assert.match(hindi, /उदाहरण/);
  assert.match(hindi, /1947 से 1950/);
});

test('buildVerbatimTtsStyleInstruction builds beginner-friendly teacher prosody cues across Hindi, English, Urdu, and Arabic', () => {
  const hiExplain = buildVerbatimTtsStyleInstruction(
    TEACHER_VOICE_STYLE_INSTRUCTION,
    'hi',
    undefined,
    'explanation'
  );
  assert.match(hiExplain, /Hindi Devanagari/i);
  assert.match(hiExplain, /matras/i);
  assert.match(hiExplain, /patient, reassuring teacher cadence/i);
  assert.match(hiExplain, /STRICT VERBATIM READING/);

  const enQuestion = buildVerbatimTtsStyleInstruction(
    TEACHER_VOICE_STYLE_INSTRUCTION,
    'en-US',
    undefined,
    'question'
  );
  assert.match(enQuestion, /curious rising intonation/i);
  assert.match(enQuestion, /English/i);

  const urHeading = buildVerbatimTtsStyleInstruction(
    TEACHER_VOICE_STYLE_INSTRUCTION,
    'ur',
    undefined,
    'heading'
  );
  assert.match(urHeading, /Urdu/i);
  assert.match(urHeading, /welcoming introductory tone/i);

  const arStatement = buildVerbatimTtsStyleInstruction(
    TEACHER_VOICE_STYLE_INSTRUCTION,
    'ar',
    undefined,
    'statement'
  );
  assert.match(arStatement, /Arabic/i);

  assert.equal(detectAutoToneCue('Why does gravity pull objects downward?'), 'question');
  assert.equal(detectAutoToneCue('अध्याय 1: प्रकृति के नियम'), 'heading');
  assert.equal(detectAutoToneCue('1. First observe the pattern carefully.'), 'list');
  assert.equal(
    detectAutoToneCue('Energy is conserved, that is, it only transforms from one form to another.'),
    'explanation'
  );
});

test('splitProsodySegments applies natural punctuation pauses and bounded pitch deltas for Hindi & English teacher delivery', () => {
  const hiSegments = splitProsodySegments(
    'ध्यान दीजिए, क्या आप जानते हैं? क्योंकि उदाहरण के लिए, अभ्यास से सब स्पष्ट होता है।',
    165,
    'hi',
    { finePunctuation: true, expressive: true, autoTone: true }
  );
  assert.ok(hiSegments.length >= 2);
  const qSeg = hiSegments.find((s) => s.contour === 'question');
  assert.ok(qSeg, 'Expected question contour for Hindi question clause');
  assert.equal(qSeg.pitchOffsetSemitones, 0);
  assert.ok(qSeg.speechPitchDelta > 0 && qSeg.speechPitchDelta <= 0.08);
  assert.ok(qSeg.pauseAfterMs >= 600);
});

test('AudiobookEngine applies smooth reading speed range 0.6x-1.8x live without restarting paused playback', async () => {
  const { AudiobookEngine } = await import('../src/services/audiobookEngine');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  const origAudio = (globalThis as { Audio?: unknown }).Audio;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  class MockAudio {
    src = '';
    muted = false;
    volume = 1;
    playbackRate = 1;
    duration = 1;
    currentTime = 0;
    onplay: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    setAttribute() {}
    removeAttribute() {}
    load() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  }

  class MockUtterance {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    onstart: (() => void) | null = null;
    onboundary: ((ev: { charIndex: number }) => void) | null = null;
    onpause: (() => void) | null = null;
    onresume: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error?: string }) => void) | null = null;
    constructor(text = '') {
      this.text = text;
    }
  }

  const spoken: MockUtterance[] = [];
  let cancelCount = 0;
  const activeHolder: { current: MockUtterance | null } = { current: null };

  const mockSynth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => [
      {
        voiceURI: 'hi-local-1',
        name: 'Hindi Local',
        lang: 'hi-IN',
        localService: true,
        default: false,
      } as unknown as SpeechSynthesisVoice,
    ],
    speak(utt: MockUtterance) {
      activeHolder.current = utt;
      spoken.push(utt);
      mockSynth.speaking = true;
      mockSynth.paused = false;
      utt.onstart?.();
    },
    pause() {
      mockSynth.paused = true;
      activeHolder.current?.onpause?.();
    },
    resume() {
      mockSynth.paused = false;
      activeHolder.current?.onresume?.();
    },
    cancel() {
      cancelCount++;
      mockSynth.speaking = false;
      mockSynth.paused = false;
      activeHolder.current = null;
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true, userAgent: 'node-test' },
  });
  (globalThis as { Audio?: unknown }).Audio = MockAudio;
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

  let engine: InstanceType<typeof AudiobookEngine> | null = null;
  try {
    engine = new AudiobookEngine({
      onSentenceChange: () => {},
      onWordChange: () => {},
      onPlayStateChange: () => {},
      onChapterComplete: () => {},
    });

    engine.setSettings({ voiceMode: 'system', speechLang: 'hi-IN', rate: 0.6 });
    engine.setQueue(['यह पहला वाक्य है, जिसे हम धीरे-धीरे पढ़ रहे हैं।'], 'hi-IN', 0);
    engine.play(0);

    assert.equal(spoken.length, 1);
    assert.ok(spoken[0].rate >= MIN_EFFECTIVE_SPEECH_RATE && spoken[0].rate <= 0.75);
    assert.equal(spoken[0].lang, 'hi-IN');

    // Simulate user pausing, then changing speed while paused -> must NOT auto-restart playback
    engine.pause();
    const spokenBeforeRateChange = spoken.length;
    const cancelBeforeRateChange = cancelCount;
    engine.setSettings({ rate: 1.65 });
    assert.equal(spoken.length, spokenBeforeRateChange);
    assert.equal(cancelCount, cancelBeforeRateChange);

    // Resume and advance word boundary, then adjust rate live -> restarts smoothly from current offset, not char 0
    engine.togglePlay();
    activeHolder.current?.onboundary?.({ charIndex: 18 });
    engine.setSettings({ rate: 1.8 });
    assert.ok(spoken.length >= 2);
    const restartedText = spoken[spoken.length - 1].text;
    assert.ok(restartedText.length < 'यह पहला वाक्य है, जिसे हम धीरे-धीरे पढ़ रहे हैं।'.length);
    assert.ok(spoken[spoken.length - 1].rate <= MAX_EFFECTIVE_SPEECH_RATE);
  } finally {
    engine?.destroy();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
    (globalThis as { Audio?: unknown }).Audio = origAudio;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }
});





