import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth } from '../firebase';
import { clearAllProgress } from '../services/db';
import {
  applyEmailVerificationCode,
  completePasswordResetWithCode,
  initAuthPersistence,
  inspectPasswordResetCode,
  isUserVerifiedForCloudSync,
  refreshCurrentUser,
  registerWithEmailPassword,
  resendVerificationForCurrentUser,
  sendPasswordResetEmailForUser,
  signInWithEmailPassword,
  signInWithGoogle,
  signInWithGoogleCredential,
  signOutAccount,
  updateUserDisplayName,
} from '../services/firebaseSync';
import { resetProPlanToFree } from '../services/monetization';
import { safeStorage } from '../services/safeStorage';
import { PROGRESS_SNAPSHOT_STORAGE_KEY } from '../services/sessionStateStore';
import {
  clearAuthSessionMeta,
  loadAuthSessionMeta,
  mapFirebaseAuthError,
  purgeForbiddenAuthTokenKeys,
  saveAuthSessionMeta,
  validateEmailSyntax,
  validatePasswordStrength,
} from '../utils/authValidation';

export type AuthModalTab = 'signin' | 'signup' | 'reset' | 'confirm-reset';

interface GoogleAccountsIdApi {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: { isNotDisplayed?: () => void; isSkippedMoment?: () => void }) => void) => void;
  cancel?: () => void;
  disableAutoSelect?: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsIdApi;
      };
    };
  }
}

const GUEST_PROMPT_DISMISSED_KEY = 'bhasha_guest_prompt_dismissed_v1';

export interface PerformLogoutResetDeps {
  signOutFirebase?: () => Promise<void>;
  clearProgressDb?: () => Promise<void>;
  resetPro?: () => void;
  onResetAppState?: () => void;
}

/**
 * Pure, testable logout cleanup routine:
 * 1. Disables Google One-Tap auto-select
 * 2. Signs out of Firebase Auth
 * 3. Clears non-token auth session metadata & purges any legacy token keys
 * 4. Resets Pro subscription (`isProUser: false`, `plan: 'free'`)
 * 5. Clears reading progress snapshot & IndexedDB progress store
 * 6. Invokes optional React state reset callback (returning user cleanly to Guest state)
 */
export async function executeCleanLogout(deps: PerformLogoutResetDeps = {}): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.google?.accounts?.id?.disableAutoSelect?.();
      window.google?.accounts?.id?.cancel?.();
    } catch {
      // ignore GSI unavailability
    }
  }

  const doSignOut = deps.signOutFirebase ?? signOutAccount;
  const doClearProgress = deps.clearProgressDb ?? clearAllProgress;
  const doResetPro = deps.resetPro ?? (() => {
    resetProPlanToFree();
  });

  try {
    await doSignOut();
  } catch {
    // Proceed with local state cleanup even if offline
  }

  clearAuthSessionMeta();
  try {
    safeStorage.removeItem(PROGRESS_SNAPSHOT_STORAGE_KEY);
    safeStorage.removeItem(GUEST_PROMPT_DISMISSED_KEY);
  } catch {
    // ignore storage errors
  }

  doResetPro();

  try {
    await doClearProgress();
  } catch {
    // ignore IndexedDB errors in restricted contexts
  }

  deps.onResetAppState?.();
}

export interface AuthContextValue {
  user: User | null;
  profileRevision: number;
  authReady: boolean;
  isAuthenticated: boolean;
  isVerified: boolean;
  isGuest: boolean;
  authModalOpen: boolean;
  authModalInitialTab: AuthModalTab;
  guestPromptDismissed: boolean;
  oneTapReady: boolean;
  pendingResetAction: { oobCode: string; email: string } | null;
  pendingActionNotice: string | null;
  clearPendingActionNotice: () => void;
  clearPendingResetAction: () => void;
  openAuthModal: (initialTab?: AuthModalTab) => void;
  closeAuthModal: () => void;
  dismissGuestPrompt: () => void;
  triggerOneTapPrompt: () => void;
  registerLogoutResetHandler: (handler: (() => void) | null) => void;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<User>;
  signInWithGooglePopup: () => Promise<User>;
  signInWithOneTapToken: (credential: string) => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  confirmPasswordResetCode: (newPassword: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshUserSession: () => Promise<User | null>;
  updateProfileName: (displayName: string) => Promise<string>;
  logoutUser: (options?: { openLoginModal?: boolean; onAfterReset?: () => void }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

let gsiLoadPromise: Promise<boolean> | null = null;

function ensureGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(true);
  }
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise<boolean>((resolve) => {
    try {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]'
      );
      if (existing) {
        existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)), {
          once: true,
        });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(Boolean(window.google?.accounts?.id));
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    } catch {
      resolve(false);
    }
  });
  return gsiLoadPromise;
}

export function isOneTapPromptSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  // Check Permissions-Policy / Feature-Policy for 'identity-credentials-get'
  try {
    const docWithPolicy = document as Document & {
      permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
      featurePolicy?: { allowsFeature?: (feature: string) => boolean };
    };
    const policy = docWithPolicy.permissionsPolicy || docWithPolicy.featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      if (!policy.allowsFeature('identity-credentials-get')) {
        return false;
      }
    }
  } catch {
    return false;
  }

  // Inside embedded iframes without an explicit allow="identity-credentials-get",
  // FedCM rejects with NotAllowedError; fall back cleanly to explicit Google popup button.
  try {
    if (window.self !== window.top) {
      const docWithPolicy = document as Document & {
        permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
        featurePolicy?: { allowsFeature?: (feature: string) => boolean };
      };
      const policy = docWithPolicy.permissionsPolicy || docWithPolicy.featurePolicy;
      if (!policy || typeof policy.allowsFeature !== 'function') {
        return false;
      }
      return Boolean(policy.allowsFeature('identity-credentials-get'));
    }
  } catch {
    return false;
  }

  return true;
}

export function canRunOneTapOnCurrentOrigin(): boolean {
  if (typeof window === 'undefined' || !window.location?.hostname) {
    return false;
  }
  const authHost = (firebaseConfig as { authDomain?: string }).authDomain?.trim().toLowerCase();
  if (!authHost) return false;
  return window.location.hostname.toLowerCase() === authHost;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profileRevision, setProfileRevision] = useState<number>(0);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authModalInitialTab, setAuthModalInitialTab] = useState<AuthModalTab>('signin');
  const [oneTapReady, setOneTapReady] = useState<boolean>(false);
  const [pendingResetAction, setPendingResetAction] = useState<{
    oobCode: string;
    email: string;
  } | null>(null);
  const [pendingActionNotice, setPendingActionNotice] = useState<string | null>(null);
  const [guestPromptDismissed, setGuestPromptDismissed] = useState<boolean>(
    () => safeStorage.getItem(GUEST_PROMPT_DISMISSED_KEY) === '1'
  );

  const logoutResetHandlerRef = useRef<(() => void) | null>(null);
  const oneTapInitializedRef = useRef<boolean>(false);
  const oneTapPromptedThisSessionRef = useRef<boolean>(false);
  const isActionBusyRef = useRef<boolean>(false);

  const registerLogoutResetHandler = useCallback((handler: (() => void) | null) => {
    logoutResetHandlerRef.current = handler;
  }, []);

  const clearPendingActionNotice = useCallback(() => {
    setPendingActionNotice(null);
  }, []);

  const clearPendingResetAction = useCallback(() => {
    setPendingResetAction(null);
  }, []);

  useEffect(() => {
    purgeForbiddenAuthTokenKeys();
    // Touch non-token meta at boot solely for warm guest/signed-in telemetry hydration without trusting it over Firebase
    loadAuthSessionMeta();
    void initAuthPersistence();

    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        saveAuthSessionMeta({
          uid: firebaseUser.uid,
          emailVerified: Boolean(firebaseUser.emailVerified),
          isGuest: false,
          lastAuthenticatedAt: Date.now(),
        });
      } else {
        saveAuthSessionMeta({
          uid: null,
          emailVerified: false,
          isGuest: true,
          lastAuthenticatedAt: null,
        });
      }
    });

    if (typeof window !== 'undefined' && window.location.search) {
      try {
        const sp = new URLSearchParams(window.location.search);
        const mode = sp.get('mode');
        const oobCode = sp.get('oobCode');
        if (oobCode && (mode === 'resetPassword' || mode === 'verifyEmail')) {
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('mode');
          cleanUrl.searchParams.delete('oobCode');
          cleanUrl.searchParams.delete('apiKey');
          cleanUrl.searchParams.delete('continueUrl');
          cleanUrl.searchParams.delete('lang');
          window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);

          if (mode === 'verifyEmail') {
            void applyEmailVerificationCode(oobCode)
              .then(() => {
                if (auth.currentUser) {
                  setUser(auth.currentUser);
                  setProfileRevision((r) => r + 1);
                }
                setPendingActionNotice('Email verified! Cloud Sync is now unlocked.');
                setAuthModalOpen(true);
              })
              .catch((err) => {
                setPendingActionNotice(mapFirebaseAuthError(err));
                setAuthModalOpen(true);
              });
          } else if (mode === 'resetPassword') {
            void inspectPasswordResetCode(oobCode)
              .then((accountEmail) => {
                setPendingResetAction({ oobCode, email: accountEmail });
                setAuthModalInitialTab('confirm-reset');
                setAuthModalOpen(true);
              })
              .catch((err) => {
                setPendingActionNotice(mapFirebaseAuthError(err));
                setAuthModalInitialTab('reset');
                setAuthModalOpen(true);
              });
          }
        }
      } catch {
        // ignore invalid query params
      }
    }

    return () => unsub();
  }, []);

  const signInWithOneTapToken = useCallback(async (credential: string): Promise<User> => {
    if (!credential || typeof credential !== 'string') {
      throw new Error('Google sign-in credential was missing.');
    }
    try {
      const signedIn = await signInWithGoogleCredential(credential);
      setUser(signedIn);
      setProfileRevision((r) => r + 1);
      setAuthModalOpen(false);
      return signedIn;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const initGoogleOneTapIfPossible = useCallback(async (): Promise<boolean> => {
    if (!canRunOneTapOnCurrentOrigin() || !isOneTapPromptSupported()) return false;
    const clientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId?.trim();
    if (!clientId || typeof window === 'undefined') return false;
    const loaded = await ensureGoogleIdentityScript();
    if (!loaded || !window.google?.accounts?.id) return false;
    if (!oneTapInitializedRef.current) {
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response?.credential) {
              void signInWithOneTapToken(response.credential).catch(() => {});
            }
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_prompt: true,
        });
        oneTapInitializedRef.current = true;
      } catch {
        return false;
      }
    }
    setOneTapReady(true);
    return true;
  }, [signInWithOneTapToken]);

  const isEmbeddedIframe = (): boolean => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  };

  const triggerOneTapPrompt = useCallback(() => {
    if (user || isEmbeddedIframe() || !canRunOneTapOnCurrentOrigin() || !isOneTapPromptSupported()) return;
    void initGoogleOneTapIfPossible().then((ready) => {
      if (
        !ready ||
        !window.google?.accounts?.id ||
        isEmbeddedIframe() ||
        !canRunOneTapOnCurrentOrigin() ||
        !isOneTapPromptSupported()
      ) {
        return;
      }
      try {
        window.google.accounts.id.prompt();
      } catch {
        // Silently ignore if FedCM/One-Tap is suppressed in iframe or browser privacy settings
      }
    });
  }, [initGoogleOneTapIfPossible, user]);

  // Offer Google One-Tap gently once on initial top-level unauthenticated session load (non-blocking)
  useEffect(() => {
    if (!authReady || user || oneTapPromptedThisSessionRef.current) return;
    if (isEmbeddedIframe() || !canRunOneTapOnCurrentOrigin() || !isOneTapPromptSupported()) return;
    oneTapPromptedThisSessionRef.current = true;
    const timer = window.setTimeout(() => {
      triggerOneTapPrompt();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [authReady, user, triggerOneTapPrompt]);

  const openAuthModal = useCallback((initialTab: AuthModalTab = 'signin') => {
    setAuthModalInitialTab(initialTab);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const dismissGuestPrompt = useCallback(() => {
    setGuestPromptDismissed(true);
    safeStorage.setItem(GUEST_PROMPT_DISMISSED_KEY, '1');
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string): Promise<User> => {
    if (isActionBusyRef.current) {
      throw new Error('Authentication request is already in progress.');
    }
    const emailCheck = validateEmailSyntax(email);
    if (!emailCheck.valid) {
      throw new Error(emailCheck.error || 'Please enter a valid email address.');
    }
    if (!password) {
      throw new Error('Password is required.');
    }
    isActionBusyRef.current = true;
    try {
      const signedIn = await signInWithEmailPassword(emailCheck.normalized, password);
      setUser(signedIn);
      setProfileRevision((r) => r + 1);
      return signedIn;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    } finally {
      isActionBusyRef.current = false;
    }
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName?: string): Promise<User> => {
      if (isActionBusyRef.current) {
        throw new Error('Account creation is already in progress.');
      }
      const emailCheck = validateEmailSyntax(email);
      if (!emailCheck.valid) {
        throw new Error(emailCheck.error || 'Please enter a valid email address.');
      }
      const pwCheck = validatePasswordStrength(password);
      if (!pwCheck.valid) {
        throw new Error(pwCheck.error || 'Choose a stronger password.');
      }
      isActionBusyRef.current = true;
      try {
        const created = await registerWithEmailPassword(emailCheck.normalized, password, displayName);
        setUser(created);
        setProfileRevision((r) => r + 1);
        return created;
      } catch (err) {
        throw new Error(mapFirebaseAuthError(err));
      } finally {
        isActionBusyRef.current = false;
      }
    },
    []
  );

  const signInWithGooglePopup = useCallback(async (): Promise<User> => {
    if (isActionBusyRef.current) {
      throw new Error('Google sign-in is already in progress.');
    }
    isActionBusyRef.current = true;
    try {
      const signedIn = await signInWithGoogle();
      setUser(signedIn);
      setProfileRevision((r) => r + 1);
      return signedIn;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    } finally {
      isActionBusyRef.current = false;
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string): Promise<void> => {
    if (isActionBusyRef.current) {
      throw new Error('Reset request is already in progress.');
    }
    const emailCheck = validateEmailSyntax(email);
    if (!emailCheck.valid) {
      throw new Error(emailCheck.error || 'Please enter a valid email address.');
    }
    isActionBusyRef.current = true;
    try {
      await sendPasswordResetEmailForUser(emailCheck.normalized);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    } finally {
      isActionBusyRef.current = false;
    }
  }, []);

  const confirmPasswordResetCode = useCallback(
    async (newPassword: string): Promise<void> => {
      if (!pendingResetAction?.oobCode) {
        throw new Error('Password reset link is missing or expired.');
      }
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        throw new Error(pwCheck.error || 'Choose a stronger password.');
      }
      if (isActionBusyRef.current) {
        throw new Error('Reset request is already in progress.');
      }
      isActionBusyRef.current = true;
      try {
        await completePasswordResetWithCode(pendingResetAction.oobCode, newPassword);
        setPendingResetAction(null);
      } catch (err) {
        throw new Error(mapFirebaseAuthError(err));
      } finally {
        isActionBusyRef.current = false;
      }
    },
    [pendingResetAction]
  );

  const resendVerification = useCallback(async (): Promise<void> => {
    try {
      await resendVerificationForCurrentUser();
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const refreshUserSession = useCallback(async (): Promise<User | null> => {
    try {
      const updated = await refreshCurrentUser();
      if (updated) {
        saveAuthSessionMeta({
          uid: updated.uid,
          emailVerified: Boolean(updated.emailVerified),
          isGuest: false,
          lastAuthenticatedAt: Date.now(),
        });
        setUser(updated);
        setProfileRevision((r) => r + 1);
      }
      return updated;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const updateProfileName = useCallback(async (displayName: string): Promise<string> => {
    if (!auth.currentUser) {
      throw new Error('Please sign in before updating your profile.');
    }
    try {
      const clean = await updateUserDisplayName(auth.currentUser, displayName);
      setUser(auth.currentUser);
      setProfileRevision((r) => r + 1);
      return clean;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const logoutUser = useCallback(
    async (options?: { openLoginModal?: boolean; onAfterReset?: () => void }): Promise<void> => {
      await executeCleanLogout({
        onResetAppState: () => {
          setUser(null);
          setProfileRevision((r) => r + 1);
          setPendingActionNotice(null);
          setPendingResetAction(null);
          setGuestPromptDismissed(false);
          logoutResetHandlerRef.current?.();
          options?.onAfterReset?.();
        },
      });
      if (options?.openLoginModal) {
        setAuthModalInitialTab('signin');
        setAuthModalOpen(true);
      } else {
        setAuthModalOpen(false);
      }
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profileRevision,
      authReady,
      isAuthenticated: Boolean(user),
      isVerified: isUserVerifiedForCloudSync(user),
      isGuest: !user,
      authModalOpen,
      authModalInitialTab,
      guestPromptDismissed,
      oneTapReady,
      pendingResetAction,
      pendingActionNotice,
      clearPendingActionNotice,
      clearPendingResetAction,
      openAuthModal,
      closeAuthModal,
      dismissGuestPrompt,
      triggerOneTapPrompt,
      registerLogoutResetHandler,
      signInWithEmail,
      signUpWithEmail,
      signInWithGooglePopup,
      signInWithOneTapToken,
      sendPasswordReset,
      confirmPasswordResetCode,
      resendVerification,
      refreshUserSession,
      updateProfileName,
      logoutUser,
    }),
    [
      user,
      profileRevision,
      authReady,
      authModalOpen,
      authModalInitialTab,
      guestPromptDismissed,
      oneTapReady,
      pendingResetAction,
      pendingActionNotice,
      clearPendingActionNotice,
      clearPendingResetAction,
      openAuthModal,
      closeAuthModal,
      dismissGuestPrompt,
      triggerOneTapPrompt,
      registerLogoutResetHandler,
      signInWithEmail,
      signUpWithEmail,
      signInWithGooglePopup,
      signInWithOneTapToken,
      sendPasswordReset,
      confirmPasswordResetCode,
      resendVerification,
      refreshUserSession,
      updateProfileName,
      logoutUser,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
