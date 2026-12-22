import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeBookTitle } from '../src/utils/bookTitle';

const readComponent = (name: string) =>
  fs.readFileSync(path.resolve(process.cwd(), 'src/components', name), 'utf8');

test('TopNav separates brand/Sign In/Go Pro onto primary row and moves navigation links + Upload PDF onto dedicated second Flexbox row', () => {
  const topNav = readComponent('TopNav.tsx');

  for (const label of ['World Books', 'Reader', 'Library', 'Buy Books', 'Export PDF', 'Quran', 'Upload PDF']) {
    assert.ok(topNav.includes(label), `TopNav must include ${label}`);
  }

  assert.ok(topNav.includes('flex flex-col'), 'TopNav header must stack two Flexbox rows');
  const primaryIdx = topNav.indexOf('data-testid="topnav-primary-row"');
  const secondaryIdx = topNav.indexOf('data-testid="topnav-secondary-row"');
  assert.ok(primaryIdx !== -1 && secondaryIdx > primaryIdx, 'TopNav must define primary row above secondary row');

  const primaryRowSlice = topNav.slice(primaryIdx, secondaryIdx);
  assert.ok(primaryRowSlice.includes('Bhasha Library'), 'Primary row must contain brand logo');
  assert.ok(primaryRowSlice.includes('Sign In'), 'Primary row must contain Sign In button');
  assert.ok(primaryRowSlice.includes('Go Pro'), 'Primary row must contain Go Pro button');
  assert.ok(!primaryRowSlice.includes('Upload PDF'), 'Upload PDF must be moved off primary row');
  assert.ok(!primaryRowSlice.includes('<nav'), 'Navigation links must be moved off primary row');

  const secondaryRowSlice = topNav.slice(secondaryIdx);
  assert.ok(secondaryRowSlice.includes('<nav'), 'Secondary row must contain navigation links');
  assert.ok(secondaryRowSlice.includes('Upload PDF'), 'Secondary row must contain Upload PDF button');
  assert.ok(secondaryRowSlice.includes('justify-center'), 'Secondary row must center navigation items');
  assert.ok(secondaryRowSlice.includes('flex-wrap'), 'Secondary row must wrap inline naturally');

  // Ensures Upload PDF uses synchronous action lock against double clicks
  assert.ok(topNav.includes("useAsyncActionLock()"), 'TopNav should use useAsyncActionLock');
  assert.ok(topNav.includes("runLocked(\n                'upload-files'") || topNav.includes("'upload-files'"), 'Upload action should be locked');
});

test('ReaderView groups view controls and Dual Pane at top, centers tertiary row inline, collapses secondary tools, and keeps Edit Text & Re-center non-blocking', () => {
  const reader = readComponent('ReaderView.tsx');

  // Tertiary row centered & inline
  const tertiaryIdx = reader.indexOf('data-testid="reader-tertiary-row"');
  assert.ok(tertiaryIdx !== -1, 'ReaderView must expose reader-tertiary-row');
  const tertiaryRowSlice = reader.slice(tertiaryIdx, tertiaryIdx + 240);
  assert.ok(tertiaryRowSlice.includes('justify-center'), 'Tertiary row must center all controls');
  assert.ok(tertiaryRowSlice.includes('flex-wrap'), 'Tertiary row must flow inline without forced breaks');

  // View controls grouped together with Dual Pane
  const viewGroupStart = reader.indexOf('aria-label="Reader view modes"');
  const dualPaneIndex = reader.indexOf('Dual Pane', viewGroupStart);
  assert.ok(viewGroupStart !== -1, 'ReaderView must expose Reader view modes group');
  assert.ok(dualPaneIndex > viewGroupStart, 'Dual Pane toggle must be grouped right alongside view controls');
  assert.ok(reader.includes('Original PDF'), 'Original PDF view mode must exist');
  assert.ok(reader.includes('Reader'), 'Target Reader view mode must exist');
  assert.ok(reader.includes('Chapters'), 'Chapters view mode must exist');
  assert.ok(reader.includes('Text Converter'), 'Text Converter view mode must exist');

  // Collapsible tools panel
  assert.ok(reader.includes('aria-controls="reader-collapsible-tools"'), 'Tools toggle must control #reader-collapsible-tools');
  assert.ok(reader.includes('id="reader-collapsible-tools"'), 'Collapsible reader tools drawer must exist');

  // Subtle non-blocking visual hierarchy: no sticky floating overlay blocking Re-center speaking sentence
  const recenterIdx = reader.indexOf('Re-center speaking sentence');
  assert.ok(recenterIdx !== -1, 'Re-center speaking sentence action must exist');
  const precedingWindow = reader.slice(Math.max(0, recenterIdx - 900), recenterIdx);
  assert.ok(
    !precedingWindow.includes('sticky bottom-'),
    'Re-center speaking sentence must not render as a sticky floating overlay over main reading text'
  );
  assert.ok(reader.includes('Edit Text'), 'Subtle inline Edit Text markers must remain available');
});

test('AudiobookDock isolates audio controls into a pinned compact bar with collapsible Natural Voice Studio drawer', () => {
  const dock = readComponent('AudiobookDock.tsx');

  assert.ok(dock.includes('aria-controls="audiobook-studio-drawer"'), 'Dock must provide collapsible studio drawer trigger');
  assert.ok(dock.includes('id="audiobook-studio-drawer"'), 'Collapsible Natural Voice Studio drawer must exist');
  assert.ok(dock.includes('Natural Voice Studio'), 'Natural Voice Studio must remain integrated');
  assert.ok(dock.includes("useAsyncActionLock()"), 'AudiobookDock must protect download/offline actions with useAsyncActionLock');
  assert.ok(dock.includes("isPending('dock-audio-download')"), 'Audio download button must lock while pending');
  assert.ok(dock.includes("isPending('dock-offline-cache')"), 'Offline cache button must lock while pending');
});

test('ToastViewport uses clean uniform borders without clipped corner border-l accents and book titles strip aggregator junk', () => {
  const toastSrc = readComponent('ToastViewport.tsx');
  assert.ok(!/border-l-\[?\d/.test(toastSrc), 'ToastViewport must not mix thick border-l widths with rounded corners');
  assert.ok(toastSrc.includes('overflow-hidden'), 'Toast cards must clip corners cleanly');
  assert.ok(toastSrc.includes('break-words'), 'Toast messages must wrap long titles safely');

  assert.equal(sanitizeBookTitle('_OceanofPDF.com_The_Alchemist.pdf'), 'The Alchemist');
  assert.equal(sanitizeBookTitle('Oceanof PDF.com The Alchemist'), 'The Alchemist');
  assert.equal(sanitizeBookTitle('[PDFDrive] श्रीमद्भगवद्गीता - Hindi.pdf'), 'श्रीमद्भगवद्गीता - Hindi');
  assert.equal(sanitizeBookTitle('مختلف باغوں (z-lib.org).pdf'), 'مختلف باغوں');
});

test('Natural Voice Studio and Speed stay wired across modal and dock with Pitch normalized and hidden', async () => {
  const modalSrc = readComponent('NeuralVoiceStudioModal.tsx');
  const dockSrc = readComponent('AudiobookDock.tsx');
  const customizeSrc = readComponent('CustomizeManagerModal.tsx');
  const engineSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/audiobookEngine.ts'),
    'utf8'
  );
  const { resolveNaturalVoicePitchRatio } = await import('../src/services/pitchShiftProcessor');

  assert.ok(modalSrc.includes('aria-label="Studio speech speed"'), 'Voice Studio modal must expose Speed slider');
  assert.ok(!modalSrc.includes('aria-label="Studio voice pitch"'), 'Voice Studio modal must NOT expose Pitch slider');
  assert.ok(!dockSrc.includes('ariaLabel="Voice pitch"'), 'AudiobookDock must NOT expose Pitch slider');
  assert.ok(!customizeSrc.includes('Pitch Offset:'), 'CustomizeManagerModal must NOT expose Pitch Offset input');
  assert.ok(dockSrc.includes('aria-label="Select Natural Voice profile"'), 'Dock must select Natural Voice personas in Natural mode');
  assert.ok(!dockSrc.includes('onChangePersona: _onChangePersona'), 'Dock must wire onChangePersona');
  assert.ok(engineSrc.includes('applyAudioSpeedAndPitchLock'), 'Audio engine must lock defaultPlaybackRate & preservesPitch across src swaps');
  assert.ok(engineSrc.includes('audio.defaultPlaybackRate = safeRate'), 'Audio engine must preserve playback speed before loadedmetadata');

  const maleDeep = resolveNaturalVoicePitchRatio({
    pitch: 0.75,
    gender: 'male',
    engine: 'fallback',
    isCloudNaturalVoice: true,
  });
  const maleNormal = resolveNaturalVoicePitchRatio({
    pitch: 1.0,
    gender: 'male',
    engine: 'fallback',
    isCloudNaturalVoice: true,
  });
  assert.equal(maleDeep, 1.0);
  assert.equal(maleNormal, 1.0);
});

test('Voice Studio preview, Text Converter, mobile unlock, and Listen-with-Persona pipeline are properly wired', () => {
  const modalSrc = readComponent('NeuralVoiceStudioModal.tsx');
  const engineSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/audiobookEngine.ts'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');

  assert.ok(engineSrc.includes('sharedPhraseAudio'), 'Audio engine must reuse a pre-unlocked HTMLAudioElement for Voice Studio tests');
  assert.ok(engineSrc.includes('suppressAutoRestart'), 'Audio engine must prevent duplicate play() restarts on Voice Studio apply');
  assert.ok(modalSrc.includes('loadingTestPersonaId'), 'Voice Studio Test button must display loading state before audio starts');
  assert.ok(modalSrc.includes('setStudioError'), 'Voice Studio must surface audio preview errors cleanly');
  assert.ok(modalSrc.includes('setConvError'), 'Voice Studio Text Converter must surface translation/speech errors cleanly');
  assert.ok(modalSrc.includes('Listen Output'), 'Voice Studio Text Converter must replay converted output cleanly');
  assert.ok(modalSrc.includes("normalizedLang === 'auto'"), 'Hindi studio test phrases must still speak Hindi when book metadata is auto');
  assert.ok(appSrc.includes('extractPdfSinglePageParagraphs(activeBook.rawPdfBlob, pdfPage)'), 'Listen with Persona must recover text on PDF pages');
  assert.ok(cssSrc.includes('width: 0;\n  height: 0;'), 'Filter chip strip must suppress visible horizontal scrollbars on mobile');
});

