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
  detectAutoToneCue,
  splitProsodySegments,
  TEACHER_VOICE_STYLE_INSTRUCTION,
} from '../src/services/audiobookEngine';
import {
  computeMediaPositionMetrics,
  computeSeekTargetIndex,
  findSentenceIndexAtTime,
  registerMediaSessionHandlers,
  syncMediaSessionMetadata,
  syncMediaSessionPlaybackState,
  syncMediaSessionPosition,
} from '../src/services/mediaSessionManager';
import type { BookRecord, WorldBookResult } from '../src/types';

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
  assert.match(TEACHER_VOICE_STYLE_INSTRUCTION, /0\.9x/i);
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
  assert.ok(questionSeg.pitchOffsetSemitones > commaSeg.pitchOffsetSemitones);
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

  // Verify specific Teacher, Balanced, and Calm Narrator profiles apply distinct model, pitch, tone & pace
  const antariksh = resolveVoiceProfileBinding(DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'antariksh'));
  assert.equal(antariksh.neuralVoiceName, 'Orus');
  assert.equal(antariksh.category, 'teacher');
  assert.equal(antariksh.tone, 'teacher');
  assert.equal(antariksh.pitch, 0.94);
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
  assert.equal(charon.pitch, 0.88);
  assert.equal(charon.defaultPace, 0.95);
  assert.equal(charon.expressive, false);

  // Manual tone/style override respects override while preserving persona pitch & synthesis model
  const charonAsTeacher = resolveVoiceProfileBinding(
    DEFAULT_VOICE_PERSONAS.find((p) => p.id === 'charon'),
    'teacher',
    'teacher'
  );
  assert.equal(charonAsTeacher.neuralVoiceName, 'Charon');
  assert.equal(charonAsTeacher.category, 'teacher');
  assert.equal(charonAsTeacher.tone, 'teacher');
  assert.equal(charonAsTeacher.pitch, 0.88);
  assert.equal(charonAsTeacher.defaultPace, 0.9);
  assert.equal(charonAsTeacher.expressive, true);

  // Backward compatibility: legacy custom persona from older localStorage without new fields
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
  assert.equal(legacyCustomFemale.pitch, 1.04);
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
  assert.equal(legacyCustomMaleTeacher.pitch, 0.95);
  assert.equal(legacyCustomMaleTeacher.defaultPace, 0.9);
});
