import crypto from 'crypto';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface CloudflareWorkflowEnvConfig {
  accountId: string;
  apiToken: string;
  workflowName: string;
  webhookSecret: string;
}

/**
 * Resolves Cloudflare Workflows & Webhook environment configuration.
 * Prefers configured names (`ACCOUNT_ID`, `API_TOKEN`, `WORKFLOW_NAME`, `WORKFLOW_WEBHOOK_SECRET`)
 * while retaining compatibility with `CLOUDFLARE_*` aliases.
 */
export function resolveCloudflareWorkflowConfig(
  env: Record<string, string | undefined> = process.env
): CloudflareWorkflowEnvConfig {
  const accountId = (env.ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (env.API_TOKEN || env.CLOUDFLARE_API_TOKEN || '').trim();
  const workflowName = (
    env.WORKFLOW_NAME ||
    env.CLOUDFLARE_WORKFLOW_NAME ||
    'book-publishing-workflow'
  ).trim();
  const webhookSecret = (env.WORKFLOW_WEBHOOK_SECRET || '').trim();

  return {
    accountId,
    apiToken,
    workflowName,
    webhookSecret,
  };
}

export interface VerifyWorkflowHmacInput {
  rawBody: Buffer | string;
  signatureHeader?: string;
  timestampHeader?: string;
  secret: string;
  nowMs?: number;
  maxSkewMs?: number;
}

export type VerifyWorkflowHmacResult =
  | { valid: true }
  | { valid: false; status: 401 | 403 | 503; error: string };

/**
 * Verifies an incoming webhook's HMAC-SHA256 signature in constant time.
 * Supports headers formatted as `sha256=<64-hex>` or `<64-hex>`.
 * When `x-workflow-timestamp` (epoch seconds or ms) is supplied, enforces a 5-minute replay window.
 */
export function verifyWorkflowHmacSignature(
  input: VerifyWorkflowHmacInput
): VerifyWorkflowHmacResult {
  const secret = (input.secret || '').trim();
  if (!secret) {
    return {
      valid: false,
      status: 503,
      error: 'WORKFLOW_WEBHOOK_SECRET is not configured on the server.',
    };
  }

  const rawSig = typeof input.signatureHeader === 'string' ? input.signatureHeader.trim() : '';
  if (!rawSig) {
    return {
      valid: false,
      status: 401,
      error: 'Missing x-workflow-signature header.',
    };
  }

  const normalizedHex = rawSig.replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedHex)) {
    return {
      valid: false,
      status: 403,
      error: 'Malformed x-workflow-signature format.',
    };
  }

  const rawBodyBuf = Buffer.isBuffer(input.rawBody)
    ? input.rawBody
    : Buffer.from(String(input.rawBody ?? ''), 'utf8');

  let signedPayload: Buffer = rawBodyBuf;
  const tsHeader = typeof input.timestampHeader === 'string' ? input.timestampHeader.trim() : '';
  if (tsHeader) {
    const parsedNum = Number(tsHeader);
    if (!Number.isFinite(parsedNum) || parsedNum <= 0) {
      return {
        valid: false,
        status: 403,
        error: 'Invalid x-workflow-timestamp header.',
      };
    }
    const tsMs = parsedNum < 1_000_000_000_000 ? parsedNum * 1000 : parsedNum;
    const nowMs = input.nowMs ?? Date.now();
    const maxSkewMs = input.maxSkewMs ?? 5 * 60 * 1000;
    if (Math.abs(nowMs - tsMs) > maxSkewMs) {
      return {
        valid: false,
        status: 403,
        error: 'Expired workflow webhook timestamp.',
      };
    }
    signedPayload = Buffer.concat([
      Buffer.from(`${tsHeader}.`, 'utf8'),
      rawBodyBuf,
    ]);
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(signedPayload)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(normalizedHex, 'hex');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return {
      valid: false,
      status: 403,
      error: 'Invalid workflow webhook HMAC signature.',
    };
  }

  return { valid: true };
}

export function isValidSafeIdentifier(value: string): boolean {
  return SAFE_ID_RE.test(value);
}

export function buildCloudflareWorkflowSendEventUrl(params: {
  accountId: string;
  workflowName: string;
  instanceId: string;
  eventType: string;
}): string {
  const accountId = (params.accountId || '').trim();
  const workflowName = (params.workflowName || '').trim();
  const instanceId = (params.instanceId || '').trim();
  const eventType = (params.eventType || '').trim();

  if (
    !SAFE_ID_RE.test(accountId) ||
    !SAFE_ID_RE.test(workflowName) ||
    !SAFE_ID_RE.test(instanceId) ||
    !SAFE_ID_RE.test(eventType)
  ) {
    throw new Error('Invalid Cloudflare workflow identifier parameter.');
  }

  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workflows/${encodeURIComponent(workflowName)}/instances/${encodeURIComponent(instanceId)}/events/${encodeURIComponent(eventType)}`;
}

function sanitizeHttpUrl(raw: unknown, maxLen = 1000): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString().slice(0, maxLen);
  } catch {
    return undefined;
  }
}

export interface NormalizedStoreBookWebhookRecord {
  id: string;
  title: string;
  author: string;
  isbn?: string;
  category: string;
  coverUrl?: string;
  sourceUrl?: string;
  mrp: number;
  price: number;
  badgeText?: string;
  description: string;
  inStock: boolean;
  language?: string;
  rating?: number;
  pages?: number;
  edition?: string;
  isBestSeller?: boolean;
  workflowInstanceId?: string;
  receivedAt: number;
}

export function validateAndNormalizeStoreBookWebhookPayload(
  rawBody: unknown
):
  | { ok: true; book: NormalizedStoreBookWebhookRecord }
  | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Webhook payload must be a JSON object.' };
  }
  const body = rawBody as Record<string, unknown>;

  const rawId = typeof body.id === 'string' ? body.id.trim() : '';
  const sanitizedId = rawId
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  if (!sanitizedId) {
    return { ok: false, error: 'Valid book id is required.' };
  }

  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 240) : '';
  const author = typeof body.author === 'string' ? body.author.trim().slice(0, 180) : '';
  const category =
    typeof body.category === 'string' && body.category.trim()
      ? body.category.trim().slice(0, 80)
      : 'Literature & Classics';

  if (!title || !author) {
    return { ok: false, error: 'Book title and author are required strings.' };
  }

  const mrpNum = Number(body.mrp);
  const priceNum = Number(body.price);
  const safeMrp =
    Number.isFinite(mrpNum) && mrpNum >= 1 ? Math.min(100000, Math.round(mrpNum)) : 299;
  const safePrice =
    Number.isFinite(priceNum) && priceNum >= 1
      ? Math.min(safeMrp, Math.round(priceNum))
      : Math.min(safeMrp, 199);

  const coverUrl = sanitizeHttpUrl(body.coverUrl, 1000);
  if (body.coverUrl !== undefined && body.coverUrl !== null && body.coverUrl !== '' && !coverUrl) {
    return { ok: false, error: 'coverUrl must be a valid http/https URL.' };
  }
  const sourceUrl = sanitizeHttpUrl(body.sourceUrl, 1000);
  if (
    body.sourceUrl !== undefined &&
    body.sourceUrl !== null &&
    body.sourceUrl !== '' &&
    !sourceUrl
  ) {
    return { ok: false, error: 'sourceUrl must be a valid http/https URL.' };
  }

  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '';

  return {
    ok: true,
    book: {
      id: sanitizedId,
      title,
      author,
      isbn: typeof body.isbn === 'string' && body.isbn.trim() ? body.isbn.trim().slice(0, 32) : undefined,
      category,
      coverUrl,
      sourceUrl,
      mrp: safeMrp,
      price: safePrice,
      badgeText:
        typeof body.badgeText === 'string' && body.badgeText.trim()
          ? body.badgeText.trim().slice(0, 40)
          : undefined,
      description,
      inStock: body.inStock !== false,
      language:
        typeof body.language === 'string' && body.language.trim()
          ? body.language.trim().slice(0, 64)
          : 'English',
      rating:
        typeof body.rating === 'number' && Number.isFinite(body.rating)
          ? Math.max(0, Math.min(5, body.rating))
          : 4.8,
      pages:
        typeof body.pages === 'number' && Number.isFinite(body.pages)
          ? Math.max(0, Math.min(20000, Math.round(body.pages)))
          : undefined,
      edition:
        typeof body.edition === 'string' && body.edition.trim()
          ? body.edition.trim().slice(0, 100)
          : undefined,
      isBestSeller: Boolean(body.isBestSeller),
      workflowInstanceId:
        typeof body.workflowInstanceId === 'string' && SAFE_ID_RE.test(body.workflowInstanceId.trim())
          ? body.workflowInstanceId.trim()
          : undefined,
      receivedAt: Date.now(),
    },
  };
}
