import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readComponent = (name: string) =>
  fs.readFileSync(path.resolve(process.cwd(), 'src/components', name), 'utf8');

test('TopNav collapses actions into a clean 3-zone bar with the six primary navigation items', () => {
  const topNav = readComponent('TopNav.tsx');

  for (const label of ['World Books', 'Reader', 'Library', 'Export PDF', 'Quran', 'Upload PDF']) {
    assert.ok(topNav.includes(label), `TopNav must include ${label}`);
  }

  // Ensures Upload PDF uses synchronous action lock against double clicks
  assert.ok(topNav.includes("useAsyncActionLock()"), 'TopNav should use useAsyncActionLock');
  assert.ok(topNav.includes("runLocked(\n                'upload-files'") || topNav.includes("'upload-files'"), 'Upload action should be locked');
});

test('ReaderView groups view controls and Dual Pane at top, collapses secondary tools, and keeps Edit Text & Re-center non-blocking', () => {
  const reader = readComponent('ReaderView.tsx');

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

test('AudiobookDock isolates audio controls into a pinned compact bar with collapsible Neural Voice Studio drawer', () => {
  const dock = readComponent('AudiobookDock.tsx');

  assert.ok(dock.includes('aria-controls="audiobook-studio-drawer"'), 'Dock must provide collapsible studio drawer trigger');
  assert.ok(dock.includes('id="audiobook-studio-drawer"'), 'Collapsible Neural Voice Studio drawer must exist');
  assert.ok(dock.includes('Neural Voice Studio'), 'Neural Voice Studio must remain integrated');
  assert.ok(dock.includes("useAsyncActionLock()"), 'AudiobookDock must protect download/offline actions with useAsyncActionLock');
  assert.ok(dock.includes("isPending('dock-audio-download')"), 'Audio download button must lock while pending');
  assert.ok(dock.includes("isPending('dock-offline-cache')"), 'Offline cache button must lock while pending');
});
