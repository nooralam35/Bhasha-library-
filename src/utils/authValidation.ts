import { safeStorage, type StorageBackendLike } from '../services/safeStorage';

export const AUTH_SESSION_META_KEY = 'bhasha_auth_session_meta_v1';

// Legacy/accidental token storage keys we explicitly purge on session sync/logout
const FORBIDDEN_TOKEN_KEYS = [
  'bhasha_auth_token',
  'bhasha_id_token',
  'authToken',
  'idToken',
  'accessToken',
  'refreshToken',
  'firebase_id_token',
] as const;

export interface EmailValidationResult {
  valid: boolean;
  normalized: string;
  error: string | null;
}

export interface PasswordStrengthResult {
  valid: boolean;
  hasMinLength: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
  passedCount: number;
  strengthLabel: 'Empty' | 'Weak' | 'Fair' | 'Strong';
  error: string | null;
}

export interface NonTokenAuthSessionMeta {
  uid: string | null;
  emailVerified: boolean;
  isGuest: boolean;
  lastAuthenticatedAt: number | null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmailSyntax(rawEmail: string): EmailValidationResult {
  const normalized = String(rawEmail || '').trim();
  if (!normalized) {
    return { valid: false, normalized: '', error: 'Email address is required.' };
  }
  if (normalized.length > 254 || /[\u0000-\u001f\u007f]/.test(normalized)) {
    return { valid: false, normalized, error: 'Please enter a valid email address.' };
  }
  if (!EMAIL_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Enter a valid email format (e.g. name@example.com).',
    };
  }
  return { valid: true, normalized, error: null };
}

export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const value = typeof password === 'string' ? password : '';
  const hasMinLength = value.length >= 8;
  const hasNumber = /\d/.test(value);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(value);
  const passedCount = [hasMinLength, hasNumber, hasSymbol].filter(Boolean).length;
  const valid = hasMinLength && hasNumber && hasSymbol;

  let strengthLabel: PasswordStrengthResult['strengthLabel'] = 'Empty';
  if (value.length > 0) {
    strengthLabel = passedCount === 3 ? 'Strong' : passedCount === 2 ? 'Fair' : 'Weak';
  }

  let error: string | null = null;
  if (!value) {
    error = 'Password is required.';
  } else if (!hasMinLength) {
    error = 'Password must be at least 8 characters long.';
  } else if (!hasNumber) {
    error = 'Password must include at least one number.';
  } else if (!hasSymbol) {
    error = 'Password must include at least one symbol (e.g. @, #, !, $).';
  }

  return {
    valid,
    hasMinLength,
    hasNumber,
    hasSymbol,
    passedCount,
    strengthLabel,
    error,
  };
}

export function mapFirebaseAuthError(err: unknown): string {
  const rawCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const combined = `${rawCode} ${rawMessage}`.toLowerCase();

  if (combined.includes('auth/invalid-credential') || combined.includes('auth/wrong-password')) {
    return 'Incorrect email or password. Try again or reset your password.';
  }
  if (combined.includes('auth/user-not-found')) {
    return 'No account found for this email address.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Use at least 8 characters including a number and a symbol.';
  }
  if (combined.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (combined.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a minute before trying again.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Network error while reaching authentication. Check your connection, open in a browser tab, or use Email & Password sign-in.';
  }
  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in popup was closed before finishing.';
  }
  if (combined.includes('auth/popup-blocked')) {
    return 'Popup was blocked by your browser. Allow popups or use Email sign-in.';
  }
  if (combined.includes('origin_mismatch')) {
    return 'Google OAuth origin mismatch (Error 400): register this app origin and Firebase authDomain in Google Cloud Console OAuth 2.0 Client settings.';
  }
  if (combined.includes('auth/unauthorized-domain')) {
    return 'This domain is not authorized in Firebase Authentication settings.';
  }
  if (combined.includes('auth/operation-not-allowed')) {
    return 'This sign-in method is not enabled in Firebase Authentication settings.';
  }
  if (combined.includes('auth/user-disabled')) {
    return 'This account has been disabled. Contact support if this is unexpected.';
  }
  if (combined.includes('auth/requires-recent-login')) {
    return 'Please sign in again to complete this security action.';
  }

  const sanitized = rawMessage
    .replace(/^Firebase:\s*/i, '')
    .replace(/\(auth\/[^)]+\)\.?/gi, '')
    .trim();

  return sanitized || 'Authentication could not be completed. Please try again.';
}

export function purgeForbiddenAuthTokenKeys(
  storage: Pick<StorageBackendLike, 'removeItem'> = safeStorage
): void {
  for (const key of FORBIDDEN_TOKEN_KEYS) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore storage restrictions
    }
  }
}

export function saveAuthSessionMeta(
  meta: NonTokenAuthSessionMeta,
  storage: Pick<StorageBackendLike, 'setItem' | 'removeItem'> = safeStorage
): NonTokenAuthSessionMeta {
  // Strictly allowlist non-secret fields — never persist tokens or credentials
  const clean: NonTokenAuthSessionMeta = {
    uid: typeof meta.uid === 'string' && meta.uid.trim() ? meta.uid.trim() : null,
    emailVerified: Boolean(meta.emailVerified),
    isGuest: Boolean(meta.isGuest),
    lastAuthenticatedAt:
      typeof meta.lastAuthenticatedAt === 'number' && Number.isFinite(meta.lastAuthenticatedAt)
        ? meta.lastAuthenticatedAt
        : null,
  };
  purgeForbiddenAuthTokenKeys(storage);
  try {
    storage.setItem(AUTH_SESSION_META_KEY, JSON.stringify(clean));
  } catch {
    // non-fatal
  }
  return clean;
}

export function loadAuthSessionMeta(
  storage: Pick<StorageBackendLike, 'getItem'> = safeStorage
): NonTokenAuthSessionMeta {
  const fallback: NonTokenAuthSessionMeta = {
    uid: null,
    emailVerified: false,
    isGuest: true,
    lastAuthenticatedAt: null,
  };
  try {
    const raw = storage.getItem(AUTH_SESSION_META_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NonTokenAuthSessionMeta>;
    return {
      uid: typeof parsed.uid === 'string' && parsed.uid.trim() ? parsed.uid.trim() : null,
      emailVerified: Boolean(parsed.emailVerified),
      isGuest: typeof parsed.isGuest === 'boolean' ? parsed.isGuest : !parsed.uid,
      lastAuthenticatedAt:
        typeof parsed.lastAuthenticatedAt === 'number' && Number.isFinite(parsed.lastAuthenticatedAt)
          ? parsed.lastAuthenticatedAt
          : null,
    };
  } catch {
    return fallback;
  }
}

export function clearAuthSessionMeta(
  storage: Pick<StorageBackendLike, 'removeItem'> = safeStorage
): void {
  purgeForbiddenAuthTokenKeys(storage);
  try {
    storage.removeItem(AUTH_SESSION_META_KEY);
  } catch {
    // ignore storage restrictions
  }
}
