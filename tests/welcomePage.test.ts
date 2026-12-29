import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SESSION_PREFERENCES,
  loadSessionPrefs,
  saveSessionPrefs,
} from '../src/services/sessionStateStore.ts';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('sessionStateStore defaults first-time visitors to welcome and persists tab transitions cleanly', () => {
  assert.equal(DEFAULT_SESSION_PREFERENCES.activeTab, 'welcome');

  const storage = createMemoryStorage();
  const initial = loadSessionPrefs(storage);
  assert.equal(initial.activeTab, 'welcome');

  const savedReader = saveSessionPrefs({ activeTab: 'reader' }, storage);
  assert.equal(savedReader.activeTab, 'reader');

  const reloaded = loadSessionPrefs(storage);
  assert.equal(reloaded.activeTab, 'reader');

  const savedStore = saveSessionPrefs({ activeTab: 'store' }, storage);
  assert.equal(savedStore.activeTab, 'store');
  assert.equal(loadSessionPrefs(storage).activeTab, 'store');
});

test('WelcomeView clearly states purpose, showcases Book Reader and Audiobooks, and wires Login/Sign-Up auth handlers', () => {
  const welcomeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/WelcomeView.tsx'),
    'utf8'
  );

  // Purpose and key feature sections
  assert.ok(welcomeSrc.includes('Read any book. Understand every language. Listen anywhere.'));
  assert.ok(welcomeSrc.includes('01. Multilingual Book &amp; PDF Reader'));
  assert.ok(welcomeSrc.includes('02. Synchronized Audiobooks'));
  assert.ok(welcomeSrc.includes('03. Global Books Discovery'));
  assert.ok(welcomeSrc.includes('04. 30-Para Quran Mushaf'));

  // Functional Firebase Auth wiring via AuthContext
  assert.ok(welcomeSrc.includes("from '../contexts/AuthContext'"));
  assert.ok(welcomeSrc.includes("openAuthModal('signup')"));
  assert.ok(welcomeSrc.includes("openAuthModal('signin')"));
  assert.ok(welcomeSrc.includes('signInWithGooglePopup'));
  assert.ok(welcomeSrc.includes('logoutUser'));

  // Interactive Book Reader & Audiobook previews wired with real handlers
  assert.ok(welcomeSrc.includes('READER_MODES'));
  assert.ok(welcomeSrc.includes('handleToggleDemoAudio'));
  assert.ok(welcomeSrc.includes("onNavigateTab('reader')"));
  assert.ok(welcomeSrc.includes("onNavigateTab('world')"));
  assert.ok(welcomeSrc.includes("onNavigateTab('quran')"));
  assert.ok(welcomeSrc.includes("onNavigateTab('library')"));
  assert.ok(welcomeSrc.includes('onTriggerUpload'));

  // Anti-slop & Zero-Broken-Image compliance
  assert.equal(welcomeSrc.includes('border-l-4'), false);
  assert.equal(welcomeSrc.includes('animate-pulse'), false);
  assert.ok(welcomeSrc.includes('referrerPolicy="no-referrer"'));
  assert.ok(welcomeSrc.includes('onError={() => setHeroImgError(true)}'));
  assert.ok(welcomeSrc.includes('onError={() => setAudioImgError(true)}'));

  // Referenced generated assets exist on disk
  assert.equal(
    fs.existsSync(
      path.join(process.cwd(), 'src/assets/images/welcome_hero_library_1798262306113.jpg')
    ),
    true
  );
  assert.equal(
    fs.existsSync(
      path.join(process.cwd(), 'src/assets/images/welcome_audiobook_study_1798262307635.jpg')
    ),
    true
  );
});

test('TopNav and App shell wire the welcome view route while preserving all existing workspaces', () => {
  const topNavSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/TopNav.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');

  assert.ok(topNavSrc.includes("{ id: 'welcome', label: 'Home' }"));
  assert.ok(topNavSrc.includes("onSelectTab('welcome')"));

  assert.ok(appSrc.includes("import { WelcomeView } from './components/WelcomeView';"));
  assert.ok(appSrc.includes("activeTab === 'welcome'"));
  assert.ok(appSrc.includes('<WelcomeView'));
});
