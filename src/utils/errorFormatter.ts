export type ApiErrorContext =
  | 'ocr'
  | 'translate'
  | 'literary'
  | 'transcribe'
  | 'tts'
  | 'general';

function tryParseJsonPayload(input: string): unknown {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // fall through to substring scan
    }
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }
  return null;
}

interface ExtractedErrorDetails {
  code?: number;
  status?: string;
  message: string;
}

export function extractErrorDetails(errOrMsg: unknown): ExtractedErrorDetails {
  let code: number | undefined;
  let status: string | undefined;
  let rawMessage = '';

  if (typeof errOrMsg === 'string') {
    rawMessage = errOrMsg;
  } else if (errOrMsg && typeof errOrMsg === 'object') {
    const obj = errOrMsg as {
      message?: unknown;
      error?: unknown;
      status?: unknown;
      code?: unknown;
      statusCode?: unknown;
    };
    if (typeof obj.code === 'number') code = obj.code;
    if (typeof obj.statusCode === 'number' && !code) code = obj.statusCode;
    if (typeof obj.status === 'number' && !code) code = obj.status;
    if (typeof obj.status === 'string') status = obj.status;

    if (typeof obj.message === 'string' && obj.message.trim()) {
      rawMessage = obj.message;
    } else if (typeof obj.error === 'string' && obj.error.trim()) {
      rawMessage = obj.error;
    } else if (obj.error && typeof obj.error === 'object') {
      const inner = extractErrorDetails(obj.error);
      return {
        code: inner.code ?? code,
        status: inner.status ?? status,
        message: inner.message,
      };
    } else if (errOrMsg instanceof Error) {
      rawMessage = errOrMsg.message || '';
    } else {
      try {
        rawMessage = JSON.stringify(errOrMsg);
      } catch {
        rawMessage = String(errOrMsg);
      }
    }
  } else if (errOrMsg != null) {
    rawMessage = String(errOrMsg);
  }

  let currentMsg = (rawMessage || '').trim();
  for (let depth = 0; depth < 3; depth++) {
    const parsed = tryParseJsonPayload(currentMsg);
    if (!parsed || typeof parsed !== 'object') break;
    const rec = parsed as {
      error?: unknown;
      message?: unknown;
      code?: unknown;
      status?: unknown;
    };
    if (typeof rec.code === 'number' && !code) code = rec.code;
    if (typeof rec.status === 'string' && !status) status = rec.status;
    if (rec.error && typeof rec.error === 'object') {
      const errObj = rec.error as { code?: unknown; status?: unknown; message?: unknown };
      if (typeof errObj.code === 'number' && !code) code = errObj.code;
      if (typeof errObj.status === 'string' && !status) status = errObj.status;
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        currentMsg = errObj.message.trim();
        continue;
      }
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      currentMsg = rec.error.trim();
      continue;
    }
    if (typeof rec.message === 'string' && rec.message.trim()) {
      currentMsg = rec.message.trim();
      continue;
    }
    break;
  }

  if (!code) {
    const httpMatch = currentMsg.match(/\b(?:HTTP|status|code)\s*[:=]?\s*(4\d\d|5\d\d)\b/i);
    if (httpMatch) {
      code = Number(httpMatch[1]);
    }
  }

  return {
    code,
    status,
    message: currentMsg,
  };
}

export function isTransientAiError(errOrMsg: unknown): boolean {
  const details = extractErrorDetails(errOrMsg);
  if (details.code && [408, 425, 429, 500, 502, 503, 504].includes(details.code)) {
    return true;
  }
  const combined = `${details.status || ''} ${details.message || ''}`.toLowerCase();
  if (!combined.trim()) return false;
  return (
    combined.includes('unavailable') ||
    combined.includes('resource_exhausted') ||
    combined.includes('high demand') ||
    combined.includes('spikes in demand') ||
    combined.includes('temporarily unavailable') ||
    combined.includes('temporarily busy') ||
    combined.includes('overloaded') ||
    combined.includes('try again later') ||
    combined.includes('rate limit') ||
    combined.includes('quota') ||
    combined.includes('timed out') ||
    combined.includes('timeout') ||
    combined.includes('econnreset') ||
    combined.includes('etimedout') ||
    combined.includes('503') ||
    combined.includes('429')
  );
}

const CONTEXT_BUSY_MESSAGES: Record<ApiErrorContext, string> = {
  ocr: 'AI page vision is temporarily busy due to high demand. Showing the crisp original scan — it will retry automatically, or click Retry OCR.',
  translate:
    'Translation service is temporarily busy due to high demand. Please retry in a moment.',
  literary:
    'Literary style engine is temporarily busy due to high demand. Please retry in a moment.',
  transcribe:
    'Speech transcription is temporarily busy due to high demand. Please try again in a few seconds.',
  tts: 'Neural voice service is temporarily busy — switching cleanly to backup voice.',
  general: 'Service is temporarily busy due to high demand. Please try again shortly.',
};

const CONTEXT_DEFAULT_MESSAGES: Record<ApiErrorContext, string> = {
  ocr: 'OCR could not read text cleanly on this page. Original scan remains visible — tap Retry OCR or open Text View.',
  translate: 'Unable to complete translation right now. Please try again.',
  literary: 'Unable to rewrite literary style right now. Please try again.',
  transcribe: 'Unable to transcribe spoken audio cleanly. Please try again.',
  tts: 'Unable to generate speech audio right now.',
  general: 'Something went wrong. Please try again.',
};

export function formatCleanApiError(
  errOrMsg: unknown,
  context: ApiErrorContext = 'general'
): string {
  const details = extractErrorDetails(errOrMsg);
  if (isTransientAiError(details)) {
    return CONTEXT_BUSY_MESSAGES[context];
  }

  let msg = (details.message || '').trim();
  if (!msg) return CONTEXT_DEFAULT_MESSAGES[context];

  const lower = msg.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('err_internet_disconnected') ||
    lower.includes('offline mode')
  ) {
    return 'Network connection interrupted. Cached pages and offline reading remain available.';
  }

  // Strip any leftover inline JSON blobs or debug scaffolding
  msg = msg
    .replace(/\{[\s\S]*"error"[\s\S]*\}/g, '')
    .replace(/^(?:Error|TypeError|ApiError|GoogleGenAIError)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!msg || /^HTTP\s*\d{3}$/i.test(msg) || /^OCR service HTTP \d+/i.test(msg)) {
    return CONTEXT_DEFAULT_MESSAGES[context];
  }

  if (msg.length > 210) {
    msg = `${msg.slice(0, 207).trimEnd()}…`;
  }

  return msg;
}
