import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildCloudflareWorkflowSendEventUrl,
  isValidSafeIdentifier,
  resolveCloudflareWorkflowConfig,
  validateAndNormalizeStoreBookWebhookPayload,
  verifyWorkflowHmacSignature,
} from '../server/workflowSecurity';

test('verifyWorkflowHmacSignature validates SHA-256 HMAC signatures with replay protection', () => {
  const secret = 'test-workflow-secret-key-2026';
  const body = JSON.stringify({ id: 'book_1', title: 'Ruh-ul-Bayan', author: 'Imam Haqqi' });

  const hexSig = crypto.createHmac('sha256', secret).update(body).digest('hex');
  assert.deepEqual(
    verifyWorkflowHmacSignature({
      rawBody: body,
      signatureHeader: `sha256=${hexSig}`,
      secret,
    }),
    { valid: true }
  );

  // Supports raw 64-hex header format as well
  assert.deepEqual(
    verifyWorkflowHmacSignature({
      rawBody: Buffer.from(body, 'utf8'),
      signatureHeader: hexSig,
      secret,
    }),
    { valid: true }
  );

  // Timestamp-prefixed signature inside replay window succeeds, stale timestamp rejects
  const nowMs = 1_766_700_000_000;
  const ts = String(Math.floor(nowMs / 1000));
  const tsSig = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${body}`)
    .digest('hex');
  assert.deepEqual(
    verifyWorkflowHmacSignature({
      rawBody: body,
      signatureHeader: `sha256=${tsSig}`,
      timestampHeader: ts,
      secret,
      nowMs,
    }),
    { valid: true }
  );

  const stale = verifyWorkflowHmacSignature({
    rawBody: body,
    signatureHeader: `sha256=${tsSig}`,
    timestampHeader: ts,
    secret,
    nowMs: nowMs + 10 * 60 * 1000,
  });
  assert.equal(stale.valid, false);
  if (!stale.valid) assert.equal(stale.status, 403);

  // Tampered body, missing signature, or unconfigured secret are strictly rejected
  const tampered = verifyWorkflowHmacSignature({
    rawBody: body.replace('book_1', 'book_2'),
    signatureHeader: `sha256=${hexSig}`,
    secret,
  });
  assert.equal(tampered.valid, false);
  if (!tampered.valid) assert.equal(tampered.status, 403);

  const missingSig = verifyWorkflowHmacSignature({ rawBody: body, secret });
  assert.equal(missingSig.valid, false);
  if (!missingSig.valid) assert.equal(missingSig.status, 401);

  const noSecret = verifyWorkflowHmacSignature({
    rawBody: body,
    signatureHeader: `sha256=${hexSig}`,
    secret: '',
  });
  assert.equal(noSecret.valid, false);
  if (!noSecret.valid) assert.equal(noSecret.status, 503);
});

test('buildCloudflareWorkflowSendEventUrl prevents identifier injection and constructs official v4 URL', () => {
  assert.equal(isValidSafeIdentifier('wf-instance_01'), true);
  assert.equal(isValidSafeIdentifier('../other'), false);

  const url = buildCloudflareWorkflowSendEventUrl({
    accountId: 'acc123',
    workflowName: 'book-publishing-workflow',
    instanceId: 'inst_987',
    eventType: 'book-approval',
  });
  assert.equal(
    url,
    'https://api.cloudflare.com/client/v4/accounts/acc123/workflows/book-publishing-workflow/instances/inst_987/events/book-approval'
  );

  assert.throws(() =>
    buildCloudflareWorkflowSendEventUrl({
      accountId: 'acc/bad',
      workflowName: 'book-publishing-workflow',
      instanceId: 'inst_987',
      eventType: 'book-approval',
    })
  );
});

test('validateAndNormalizeStoreBookWebhookPayload enforces StoreBookListing constraints and blocks unsafe URLs', () => {
  const valid = validateAndNormalizeStoreBookWebhookPayload({
    id: 'my book:001',
    title: '  Kanzul Iman Annotated  ',
    author: 'Imam Ahmad Raza Khan',
    category: 'Quran & Hadith',
    coverUrl: 'https://cdn.bhashalibrary.app/public/covers/book_1.jpg',
    mrp: 500,
    price: 750, // exceeds mrp -> should clamp to mrp
    description: 'Authentic translation and commentary.',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.book.id, 'my_book_001');
    assert.equal(valid.book.title, 'Kanzul Iman Annotated');
    assert.equal(valid.book.price, 500);
    assert.equal(valid.book.inStock, true);
  }

  const badUrl = validateAndNormalizeStoreBookWebhookPayload({
    id: 'book_bad',
    title: 'Test',
    author: 'Tester',
    coverUrl: 'javascript:alert(1)',
  });
  assert.equal(badUrl.ok, false);

  const missingTitle = validateAndNormalizeStoreBookWebhookPayload({
    id: 'book_missing',
    author: 'Author Only',
  });
  assert.equal(missingTitle.ok, false);
});

test('resolveCloudflareWorkflowConfig reads ACCOUNT_ID, API_TOKEN, WORKFLOW_NAME, and WORKFLOW_WEBHOOK_SECRET with safe fallbacks', () => {
  const direct = resolveCloudflareWorkflowConfig({
    ACCOUNT_ID: 'acc_direct',
    API_TOKEN: 'tok_direct',
    WORKFLOW_NAME: 'bhasha-book-flow',
    WORKFLOW_WEBHOOK_SECRET: 'sec_direct',
  });
  assert.deepEqual(direct, {
    accountId: 'acc_direct',
    apiToken: 'tok_direct',
    workflowName: 'bhasha-book-flow',
    webhookSecret: 'sec_direct',
  });

  const aliased = resolveCloudflareWorkflowConfig({
    CLOUDFLARE_ACCOUNT_ID: 'acc_cf',
    CLOUDFLARE_API_TOKEN: 'tok_cf',
  });
  assert.deepEqual(aliased, {
    accountId: 'acc_cf',
    apiToken: 'tok_cf',
    workflowName: 'book-publishing-workflow',
    webhookSecret: '',
  });
});

test('Server endpoints & client Firebase SDK sync preserve Starter Tier compatibility and security checks', () => {
  const serverSrc = readFileSync(join(process.cwd(), 'server.ts'), 'utf8');
  const firebaseSyncSrc = readFileSync(join(process.cwd(), 'src/services/firebaseSync.ts'), 'utf8');

  assert.match(serverSrc, /\/api\/admin\/books\/:instanceId\/approve/);
  assert.match(serverSrc, /\/api\/workflows\/publish-book/);
  assert.match(serverSrc, /resolveCloudflareWorkflowConfig/);
  assert.match(serverSrc, /verifyWorkflowHmacSignature/);
  assert.match(serverSrc, /buildCloudflareWorkflowSendEventUrl/);
  assert.match(serverSrc, /verifyFirebaseBearerToken/);
  // Starter Tier compliance: never call firebase-admin/firestore on server
  assert.doesNotMatch(serverSrc, /firebase-admin\/firestore/);

  assert.match(firebaseSyncSrc, /approveWorkflowBookInstance/);
  assert.match(firebaseSyncSrc, /syncWorkflowPendingBooksToFirestore/);
  assert.match(firebaseSyncSrc, /upsertCloudStoreBook/);
});
