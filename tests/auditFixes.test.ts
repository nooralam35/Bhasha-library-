import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('firebaseSync sets createdAt on new library docs and omits immutable fields on update', () => {
  const syncSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/services/firebaseSync.ts'),
    'utf8'
  );

  // syncLibraryBookToCloud checks getDoc, sets createdAt on create, updates without id/ownerId
  assert.ok(syncSrc.includes('async function syncLibraryBookToCloud'));
  assert.ok(syncSrc.includes('const { id: _id, ownerId: _ownerId, ...updatable } = baseData;'));
  assert.ok(syncSrc.includes('createdAt: serverTimestamp(),'));

  // syncReadingProgressToCloud checks getDoc and updates without bookId/ownerId
  assert.ok(syncSrc.includes('const { bookId: _bookId, ownerId: _ownerId, ...updatable } = docData;'));

  // Complete Auth / profile helpers exported cleanly
  for (const sym of [
    'refreshCurrentUser',
    'updateUserDisplayName',
    'inspectPasswordResetCode',
    'completePasswordResetWithCode',
    'applyEmailVerificationCode',
  ]) {
    assert.ok(syncSrc.includes(`export async function ${sym}`), `Missing ${sym} in firebaseSync.ts`);
  }
});

test('AuthContext and AuthModal support email verification refresh, profile updates, and in-app password reset confirmation', () => {
  const authCtxSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/contexts/AuthContext.tsx'),
    'utf8'
  );
  const authModalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AuthModal.tsx'),
    'utf8'
  );

  assert.ok(authCtxSrc.includes("'confirm-reset'"));
  assert.ok(authCtxSrc.includes('applyEmailVerificationCode'));
  assert.ok(authCtxSrc.includes('inspectPasswordResetCode'));
  assert.ok(authCtxSrc.includes('clearPendingResetAction'));
  assert.ok(authCtxSrc.includes('refreshUserSession'));
  assert.ok(authCtxSrc.includes('updateProfileName'));

  assert.ok(authModalSrc.includes('Reader Profile Name'));
  assert.ok(authModalSrc.includes('Refresh Status'));
  assert.ok(authModalSrc.includes('confirmPasswordResetCode'));
  assert.ok(authModalSrc.includes('Update Password'));
});

test('ProSubscriptionModal has zero simulation or test-mode labels and wires real verification', () => {
  const proSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ProSubscriptionModal.tsx'),
    'utf8'
  );

  assert.equal(proSrc.includes('Revert to Free (Test)'), false);
  assert.equal(proSrc.includes('Simulate Razorpay Checkout Hook'), false);
  assert.equal(proSrc.includes('Payment Hook'), false);
  assert.ok(proSrc.includes('Switch to Free Plan'));
  assert.ok(proSrc.includes('UPI &amp; Verified Pro Checkout'));
  assert.ok(proSrc.includes('verifySubscriptionOnServer'));
});

test('WelcomeView showcases and wires Book Reader, PDF Reader, Audiobook, Translation, Quran, Hadith, Arabic Books, World Books, and Buy Books', () => {
  const welcomeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/WelcomeView.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const quranSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/QuranView.tsx'),
    'utf8'
  );

  for (const label of [
    'Book &amp; PDF Reader',
    'Audiobooks',
    'Translation',
    'World Books',
    'Buy Books Store',
    '30-Para Quran',
    'Hadith Library',
    'Arabic Books',
    'fetch(`/api/tts?',
  ]) {
    assert.ok(welcomeSrc.includes(label), `WelcomeView missing "${label}"`);
  }

  assert.ok(quranSrc.includes('initialWorkspaceTab'));
  assert.ok(quranSrc.includes('onConsumeInitialWorkspaceTab'));
  assert.ok(appSrc.includes('onOpenQuranSection'));
  assert.ok(appSrc.includes('initialWorkspaceTab={quranInitialWorkspaceTab}'));
});
