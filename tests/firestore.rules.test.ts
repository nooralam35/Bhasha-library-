import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf-8');
}

// Replicate pure deterministic ID sanitization check alongside firebaseSync implementation
function checkSafeIdFormat(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

test('toSafeFirestoreDocId produces collision-resistant Firestore-safe document IDs', async () => {
  const { toSafeFirestoreDocId } = await import('../src/services/firebaseSync');

  const rawSamples = [
    'book-123',
    'gutendex-1342::page-4::hi::free::1::0',
    'https://archive.org/details/some.book/v1',
    'गोदान (Munshi Premchand) #1',
    '   ',
    'a'.repeat(240),
  ];

  const mapped = rawSamples.map((s) => toSafeFirestoreDocId(s));
  for (const docId of mapped) {
    assert.ok(checkSafeIdFormat(docId), `Invalid Firestore docId: ${docId}`);
  }

  // Distinct raw keys with punctuation should not collide
  const k1 = toSafeFirestoreDocId('book::page-1::hi');
  const k2 = toSafeFirestoreDocId('book//page-1//hi');
  assert.notEqual(k1, k2);
  assert.equal(toSafeFirestoreDocId('book::page-1::hi'), k1);
});

test('firestore.rules enforces Eight Pillars and Dirty Dozen invariants', () => {
  const rules = readProjectFile('firestore.rules');

  // Catch-all default deny
  assert.ok(rules.includes('match /{document=**}'));
  assert.ok(rules.includes('allow read, write: if false;'));

  // Zero wildcard/permissive allows
  assert.equal(/allow\s+(?:read|write|create|update|delete)\s*:\s*if\s+true\s*;/.test(rules), false);

  // Verified email + owner + role + ID hygiene primitives
  assert.ok(rules.includes('request.auth.token.email_verified == true'));
  assert.ok(rules.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
  assert.ok(rules.includes('nooralam35@gmail.com'));

  // Expected collections covered
  for (const col of [
    'match /books_catalog/{bookId}',
    'match /users/{userId}',
    'match /progress/{bookId}',
    'match /library/{bookId}',
    'match /translations/{translationId}',
    'match /analytics_events/{eventId}',
  ]) {
    assert.ok(rules.includes(col), `Missing rule block for ${col}`);
  }

  // Pro plan escalation protection (users cannot self-set isProUser=true on create or without proof)
  assert.ok(rules.includes('incoming().isProUser == false'));
  assert.ok(rules.includes('proProofToken'));
  assert.ok(rules.includes('affectedKeys().hasOnly('));
});

test('firebase-blueprint.json & server.ts avoid Starter-Tier IAM Admin Firestore writes', () => {
  const blueprint = JSON.parse(readProjectFile('firebase-blueprint.json')) as {
    entities?: Record<string, unknown>;
    firestore?: Record<string, unknown>;
  };
  assert.ok(blueprint.entities?.StoreBookListing);
  assert.ok(blueprint.entities?.UserProfile);
  assert.ok(blueprint.entities?.UserReadingProgress);
  assert.ok(blueprint.entities?.UserLibraryBook);
  assert.ok(blueprint.entities?.UserTranslationCache);
  assert.ok(blueprint.entities?.AnalyticsEvent);

  const serverSrc = readProjectFile('server.ts');
  assert.equal(serverSrc.includes('firebase-admin/firestore'), false);
  assert.ok(serverSrc.includes('firebase-admin/auth'));
  assert.ok(serverSrc.includes('verifyIdToken'));
  assert.ok(serverSrc.includes('/api/searchBooksProxy'));
  assert.ok(serverSrc.includes('/api/fetchBookFile'));
  assert.ok(serverSrc.includes('/api/verifySubscription'));
  assert.ok(serverSrc.includes('/api/logRevenueEvent'));
  assert.ok(serverSrc.includes('RAZORPAY_KEY_SECRET'));
});

test('firebaseService enforces URL/query/JSON validation, rate limits, 6s timeouts, and sync status labels', async () => {
  const {
    validateHttpUrl,
    validateSearchQuery,
    validateJsonPayload,
    ClientRateLimiter,
    withTimeout,
    isTimeoutError,
    deriveFirebaseSyncStatus,
    getConnectionStatusLabel,
  } = await import('../src/services/firebaseService');

  assert.equal(validateHttpUrl('https://archive.org/download/demo/demo.pdf'), 'https://archive.org/download/demo/demo.pdf');
  assert.throws(() => validateHttpUrl('javascript:alert(1)'));
  assert.throws(() => validateHttpUrl('http://localhost:3000/secret'));
  assert.throws(() => validateHttpUrl('http://169.254.169.254/latest/meta-data'));
  assert.throws(() => validateHttpUrl('http://192.168.1.10/book.pdf'));

  assert.equal(validateSearchQuery('  Class 10\tScience  '), 'Class 10 Science');
  assert.throws(() => validateSearchQuery('   '));
  assert.throws(() => validateSearchQuery('x'.repeat(245)));

  assert.deepEqual(validateJsonPayload({ plan: 'monthly', method: 'upi' }), {
    plan: 'monthly',
    method: 'upi',
  });
  assert.throws(() => validateJsonPayload({ $gt: '' }));
  assert.throws(() => validateJsonPayload({ nested: { $where: '1==1' } }));
  assert.throws(() => validateJsonPayload({ big: 'a'.repeat(70_000) }, 65_536));

  const limiter = new ClientRateLimiter();
  limiter.consume('search', { minIntervalMs: 0, maxPerWindow: 2, windowMs: 10_000 });
  limiter.consume('search', { minIntervalMs: 0, maxPerWindow: 2, windowMs: 10_000 });
  assert.throws(() => limiter.consume('search', { minIntervalMs: 0, maxPerWindow: 2, windowMs: 10_000 }));

  await assert.rejects(
    async () =>
      withTimeout(
        new Promise((resolve) => setTimeout(resolve, 150)),
        20,
        'Timed out cleanly'
      ),
    (err: unknown) => isTimeoutError(err)
  );

  assert.equal(
    getConnectionStatusLabel(
      deriveFirebaseSyncStatus({
        authUser: null,
        authReady: true,
        isOnline: true,
        isSyncing: false,
      })
    ),
    'Offline Local Mode'
  );
  assert.equal(
    getConnectionStatusLabel(
      deriveFirebaseSyncStatus({
        authUser: null,
        authReady: true,
        isOnline: true,
        isSyncing: true,
      })
    ),
    'Syncing...'
  );
  assert.equal(
    getConnectionStatusLabel(
      deriveFirebaseSyncStatus({
        authUser: { uid: 'u1', emailVerified: true } as never,
        authReady: true,
        isOnline: true,
        isSyncing: false,
        lastSyncError: null,
      })
    ),
    'Synced'
  );
});

test('deployable Cloud Functions deliverables exist and enforce security invariants', () => {
  const pkg = JSON.parse(readProjectFile('functions/package.json')) as {
    main?: string;
    type?: string;
    engines?: { node?: string };
    dependencies?: Record<string, string>;
  };
  assert.equal(pkg.main, 'index.js');
  assert.equal(pkg.type, 'commonjs');
  assert.equal(pkg.engines?.node, '20');
  assert.ok(pkg.dependencies?.['firebase-admin']);
  assert.ok(pkg.dependencies?.['firebase-functions']);
  assert.ok(pkg.dependencies?.cors);

  const fnSrc = readProjectFile('functions/index.js');
  assert.ok(fnSrc.includes('exports.searchBooksProxy'));
  assert.ok(fnSrc.includes('exports.fetchBookFile'));
  assert.ok(fnSrc.includes('exports.verifySubscription'));
  assert.ok(fnSrc.includes('exports.logRevenueEvent'));
  assert.ok(fnSrc.includes('UPSTREAM_TIMEOUT_MS = 6000'));
  assert.ok(fnSrc.includes('assertSafePublicUrl'));
  assert.ok(fnSrc.includes('timingSafeEqual'));
  assert.ok(fnSrc.includes('RAZORPAY_KEY_SECRET'));
  assert.equal(fnSrc.includes("Access-Control-Allow-Origin', '*'"), false);
});

