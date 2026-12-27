import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AUTH_SESSION_META_KEY,
  clearAuthSessionMeta,
  loadAuthSessionMeta,
  mapFirebaseAuthError,
  purgeForbiddenAuthTokenKeys,
  saveAuthSessionMeta,
  validateEmailSyntax,
  validatePasswordStrength,
} from '../src/utils/authValidation.ts';
import { executeCleanLogout, isOneTapPromptSupported } from '../src/contexts/AuthContext.tsx';
import { SafeStorage, safeStorage } from '../src/services/safeStorage.ts';
import { PROGRESS_SNAPSHOT_STORAGE_KEY } from '../src/services/sessionStateStore.ts';

function createMockBackend() {
  const store = new Map<string, string>();
  return {
    store,
    backend: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
}

test('validateEmailSyntax accepts valid emails and rejects invalid syntax cleanly', () => {
  const ok = validateEmailSyntax('  Student.Reader@Example.ORG ');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, 'Student.Reader@Example.ORG');
  assert.equal(ok.error, null);

  assert.equal(validateEmailSyntax('').valid, false);
  assert.equal(validateEmailSyntax('missing-at-domain.com').valid, false);
  assert.equal(validateEmailSyntax('user@localhost').valid, false);
  assert.equal(validateEmailSyntax('user\n@example.com').valid, false);
});

test('validatePasswordStrength enforces minimum 8 characters, at least 1 number, and at least 1 symbol', () => {
  const shortPw = validatePasswordStrength('Ab1!');
  assert.equal(shortPw.valid, false);
  assert.equal(shortPw.hasMinLength, false);
  assert.equal(shortPw.hasNumber, true);
  assert.equal(shortPw.hasSymbol, true);

  const noNumber = validatePasswordStrength('StrongPass!');
  assert.equal(noNumber.valid, false);
  assert.equal(noNumber.hasMinLength, true);
  assert.equal(noNumber.hasNumber, false);
  assert.equal(noNumber.hasSymbol, true);

  const noSymbol = validatePasswordStrength('StrongPass12');
  assert.equal(noSymbol.valid, false);
  assert.equal(noSymbol.hasMinLength, true);
  assert.equal(noSymbol.hasNumber, true);
  assert.equal(noSymbol.hasSymbol, false);
  assert.equal(noSymbol.strengthLabel, 'Fair');

  const strong = validatePasswordStrength('Bhasha@2026!');
  assert.equal(strong.valid, true);
  assert.equal(strong.hasMinLength, true);
  assert.equal(strong.hasNumber, true);
  assert.equal(strong.hasSymbol, true);
  assert.equal(strong.strengthLabel, 'Strong');
  assert.equal(strong.error, null);
});

test('mapFirebaseAuthError strips internal Firebase prefixes and auth error codes', () => {
  const wrongCred = mapFirebaseAuthError({
    code: 'auth/invalid-credential',
    message: 'Firebase: Error (auth/invalid-credential).',
  });
  assert.equal(wrongCred.includes('Firebase:'), false);
  assert.equal(wrongCred.includes('auth/'), false);
  assert.match(wrongCred, /Incorrect email or password/i);

  const inUse = mapFirebaseAuthError(new Error('Firebase: Error (auth/email-already-in-use).'));
  assert.equal(inUse.includes('auth/'), false);
  assert.match(inUse, /already exists/i);

  const netErr = mapFirebaseAuthError(new Error('Firebase: Error (auth/network-request-failed).'));
  assert.equal(netErr.includes('Firebase:'), false);
  assert.equal(netErr.includes('auth/'), false);
  assert.match(netErr, /Network error while reaching authentication/i);

  const unknown = mapFirebaseAuthError(new Error('Firebase: Custom failure (auth/unknown-code).'));
  assert.equal(unknown.includes('Firebase:'), false);
  assert.equal(unknown.includes('auth/unknown-code'), false);
});

test('auth session metadata never stores tokens in SafeStorage and purges forbidden token keys', () => {
  const { backend, store } = createMockBackend();
  const storage = new SafeStorage('custom', backend);
  storage.setItem('bhasha_auth_token', 'secret-jwt-should-be-removed');
  storage.setItem('idToken', 'raw-token');

  saveAuthSessionMeta(
    {
      uid: 'uid_abc123',
      emailVerified: true,
      isGuest: false,
      lastAuthenticatedAt: 1735000000000,
    },
    storage
  );

  assert.equal(storage.getItem('bhasha_auth_token'), null);
  assert.equal(storage.getItem('idToken'), null);

  const rawStored = store.get(AUTH_SESSION_META_KEY) || '';
  assert.equal(rawStored.includes('token'), false);
  assert.equal(rawStored.includes('credential'), false);

  const loaded = loadAuthSessionMeta(storage);
  assert.equal(loaded.uid, 'uid_abc123');
  assert.equal(loaded.emailVerified, true);
  assert.equal(loaded.isGuest, false);

  clearAuthSessionMeta(storage);
  purgeForbiddenAuthTokenKeys(storage);
  assert.equal(storage.getItem(AUTH_SESSION_META_KEY), null);
});

test('executeCleanLogout signs out Firebase, resets Pro, clears reading progress & auth metadata', async () => {
  saveAuthSessionMeta({
    uid: 'user-xyz',
    emailVerified: true,
    isGuest: false,
    lastAuthenticatedAt: Date.now(),
  });
  safeStorage.setItem(PROGRESS_SNAPSHOT_STORAGE_KEY, JSON.stringify({ 'book-1': { pageNumber: 12 } }));

  let signedOutCalled = false;
  let clearedProgressDbCalled = false;
  let resetProCalled = false;
  let appResetCalled = false;

  await executeCleanLogout({
    signOutFirebase: async () => {
      signedOutCalled = true;
    },
    clearProgressDb: async () => {
      clearedProgressDbCalled = true;
    },
    resetPro: () => {
      resetProCalled = true;
    },
    onResetAppState: () => {
      appResetCalled = true;
    },
  });

  assert.equal(signedOutCalled, true);
  assert.equal(clearedProgressDbCalled, true);
  assert.equal(resetProCalled, true);
  assert.equal(appResetCalled, true);
  assert.equal(safeStorage.getItem(AUTH_SESSION_META_KEY), null);
  assert.equal(safeStorage.getItem(PROGRESS_SNAPSHOT_STORAGE_KEY), null);
});

test('Auth architecture contracts: AuthProvider wraps root App and zero regressions to core pipeline files', () => {
  const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main.tsx'), 'utf8');
  assert.match(mainSrc, /<AuthProvider>/);

  const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AuthModal.tsx'), 'utf8');
  assert.match(modalSrc, /Forgot password\?/);
  assert.match(modalSrc, /Continue as Guest/);
  assert.match(modalSrc, /sendPasswordReset/);
  assert.match(modalSrc, /validatePasswordStrength/);

  const firebaseSrc = fs.readFileSync(path.join(process.cwd(), 'src/firebase.ts'), 'utf8');
  for (const sym of [
    'export const auth',
    'export const googleProvider',
    'export const signInUser',
    'export const signInWithGoogle',
    'export const signOutUser',
    'onAuthStateChanged',
    'initializeAuth',
  ]) {
    assert.ok(firebaseSrc.includes(sym), `src/firebase.ts must export/use ${sym}`);
  }
  assert.match(firebaseSrc, /signInWithPopup\(auth,\s*googleProvider,\s*browserPopupRedirectResolver\)/);
  assert.equal(firebaseSrc.includes('YOUR_API_KEY'), false);
});

test('isOneTapPromptSupported skips FedCM One-Tap when identity-credentials-get policy is disabled or non-browser', () => {
  assert.equal(isOneTapPromptSupported(), false);

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  try {
    const fakeSelf = {};
    (globalThis as { window?: unknown }).window = { self: fakeSelf, top: fakeSelf };
    (globalThis as { document?: unknown }).document = {
      permissionsPolicy: {
        allowsFeature: (feat: string) => feat !== 'identity-credentials-get',
      },
    };
    assert.equal(isOneTapPromptSupported(), false);

    (globalThis as { document?: unknown }).document = {
      permissionsPolicy: {
        allowsFeature: (feat: string) => feat === 'identity-credentials-get',
      },
    };
    assert.equal(isOneTapPromptSupported(), true);

    // Embedded iframe without feature allowed -> must return false
    (globalThis as { window?: unknown }).window = { self: fakeSelf, top: {} };
    (globalThis as { document?: unknown }).document = {};
    assert.equal(isOneTapPromptSupported(), false);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { document?: unknown }).document = prevDoc;
  }
});

test('resolveCloudEndpointUrl ignores non-URL overrides like Firebase App IDs and preserves valid https bases', async () => {
  const { resolveCloudEndpointUrl } = await import('../src/services/firebaseService.ts');
  assert.equal(
    resolveCloudEndpointUrl('logRevenueEvent', '1:4455169575:web:6020c31f2a61146b441802'),
    '/api/logRevenueEvent'
  );
  assert.equal(
    resolveCloudEndpointUrl('searchBooksProxy', 'not a url'),
    '/api/searchBooksProxy'
  );
  assert.equal(
    resolveCloudEndpointUrl('fetchBookFile', 'https://us-central1-demo.cloudfunctions.net/'),
    'https://us-central1-demo.cloudfunctions.net/fetchBookFile'
  );
});

test('AuthContext preserves Firebase User prototype via profileRevision, guards One-Tap origin, and AuthModal exposes OAuth origin recovery', async () => {
  const { canRunOneTapOnCurrentOrigin } = await import('../src/contexts/AuthContext.tsx');
  assert.equal(canRunOneTapOnCurrentOrigin(), false);

  const originErr = mapFirebaseAuthError(new Error('Error 400: origin_mismatch'));
  assert.match(originErr, /origin mismatch/i);

  const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/contexts/AuthContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('profileRevision'));
  assert.ok(ctxSrc.includes('canRunOneTapOnCurrentOrigin'));
  assert.equal(ctxSrc.includes('{ ...auth.currentUser }'), false);

  const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AuthModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('isGoogleSetupError'));
  assert.ok(modalSrc.includes('handleCopyAuthValue'));
  assert.ok(modalSrc.includes('apis/credentials'));
  assert.ok(modalSrc.includes('authentication/settings'));
});

