import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth, type AuthModalTab } from '../contexts/AuthContext';
import type { ProSubscriptionState } from '../types';
import {
  validateEmailSyntax,
  validatePasswordStrength,
} from '../utils/authValidation';

interface AuthModalProps {
  open: boolean;
  user?: User | null;
  proState: ProSubscriptionState;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  onClose: () => void;
  onSyncNow: () => Promise<void>;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  user: propUser,
  proState,
  isSyncing,
  lastSyncedAt,
  onClose,
  onSyncNow,
  onNotify,
}) => {
  const {
    user: ctxUser,
    authModalInitialTab,
    pendingResetAction,
    pendingActionNotice,
    clearPendingActionNotice,
    clearPendingResetAction,
    signInWithEmail,
    signUpWithEmail,
    signInWithGooglePopup,
    sendPasswordReset,
    confirmPasswordResetCode,
    resendVerification,
    refreshUserSession,
    updateProfileName,
    logoutUser,
    triggerOneTapPrompt,
  } = useAuth();

  const user = propUser !== undefined ? propUser : ctxUser;

  const [tab, setTab] = useState<AuthModalTab>(authModalInitialTab || 'signin');
  const [email, setEmail] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [busyAction, setBusyAction] = useState<
    null | 'google' | 'email' | 'reset' | 'confirm-reset' | 'resend' | 'refresh' | 'profile' | 'logout'
  >(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(pendingResetAction ? 'confirm-reset' : authModalInitialTab || 'signin');
    setErrorMsg(null);
    setInfoMsg(pendingActionNotice || null);
    setResetSentTo(null);
    setProfileNameDraft(user?.displayName || '');
    if (!user) {
      triggerOneTapPrompt();
    }
  }, [open, authModalInitialTab, user, triggerOneTapPrompt, pendingResetAction, pendingActionNotice]);

  const emailValidation = useMemo(() => validateEmailSyntax(email), [email]);
  const resetEmailValidation = useMemo(
    () => validateEmailSyntax(resetEmail),
    [resetEmail]
  );
  const passwordStrength = useMemo(
    () => validatePasswordStrength(password),
    [password]
  );

  if (!open) return null;

  const isBusy = busyAction !== null;

  const switchTab = (nextTab: AuthModalTab) => {
    if (isBusy) return;
    setTab(nextTab);
    setErrorMsg(null);
    if (nextTab === 'reset') {
      setResetEmail((prev) => prev || email.trim());
      setResetSentTo(null);
    }
  };

  const handleGoogleSignIn = async () => {
    if (isBusy) return;
    setBusyAction('google');
    setErrorMsg(null);
    try {
      const signedIn = await signInWithGooglePopup();
      onNotify?.(
        `Signed in as ${signedIn.email || signedIn.displayName || 'Reader'}.`,
        'success'
      );
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google sign-in could not complete.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    setEmailTouched(true);
    setPasswordTouched(true);

    if (!emailValidation.valid) {
      setErrorMsg(emailValidation.error || 'Please enter a valid email address.');
      return;
    }

    if (tab === 'signup') {
      if (!passwordStrength.valid) {
        setErrorMsg(
          passwordStrength.error ||
            'Password must be at least 8 characters with a number and symbol.'
        );
        return;
      }
    } else if (!password) {
      setErrorMsg('Please enter your password.');
      return;
    }

    setBusyAction('email');
    setErrorMsg(null);
    try {
      if (tab === 'signup') {
        await signUpWithEmail(emailValidation.normalized, password, displayName);
        onNotify?.(
          'Account created! Check your inbox for the verification link to unlock Cloud Sync.',
          'info'
        );
      } else {
        const signedIn = await signInWithEmail(emailValidation.normalized, password);
        if (signedIn.emailVerified) {
          onNotify?.(`Signed in as ${signedIn.email}. Cloud Sync active.`, 'success');
          onClose();
        } else {
          onNotify?.(
            'Signed in. Please verify your email to enable Firestore Cloud Sync.',
            'info'
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    if (!resetEmailValidation.valid) {
      setErrorMsg(
        resetEmailValidation.error || 'Enter a valid email address for password reset.'
      );
      return;
    }
    setBusyAction('reset');
    setErrorMsg(null);
    try {
      await sendPasswordReset(resetEmailValidation.normalized);
      setResetSentTo(resetEmailValidation.normalized);
      onNotify?.(
        `Password reset link sent to ${resetEmailValidation.normalized}.`,
        'success'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not send password reset link. Please try again.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleResendVerification = async () => {
    if (isBusy) return;
    setBusyAction('resend');
    setErrorMsg(null);
    try {
      await resendVerification();
      setInfoMsg('Verification email sent. Check your inbox and click Refresh Status.');
      onNotify?.('Verification email sent. Check your inbox.', 'success');
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : 'Wait a minute before requesting another email.',
        'info'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshVerification = async () => {
    if (isBusy) return;
    setBusyAction('refresh');
    setErrorMsg(null);
    try {
      const updated = await refreshUserSession();
      if (updated?.emailVerified) {
        setInfoMsg('Email verified! Cloud Sync is now active.');
        onNotify?.('Email verified! Cloud Sync is now active.', 'success');
        await onSyncNow();
      } else {
        setInfoMsg('Verification link not clicked yet. Please check your inbox or spam folder.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh account status.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveProfileName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const clean = profileNameDraft.trim();
    if (!clean) {
      setErrorMsg('Display name cannot be empty.');
      return;
    }
    setBusyAction('profile');
    setErrorMsg(null);
    try {
      const saved = await updateProfileName(clean);
      setProfileNameDraft(saved);
      setInfoMsg('Profile name updated.');
      onNotify?.('Profile name updated.', 'success');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update profile name.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendResetForCurrentUser = async () => {
    if (isBusy || !user?.email) return;
    setBusyAction('reset');
    setErrorMsg(null);
    try {
      await sendPasswordReset(user.email);
      setInfoMsg(`Password reset email sent to ${user.email}.`);
      onNotify?.(`Password reset link sent to ${user.email}.`, 'success');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send password reset email.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmPasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      setErrorMsg(strength.error || 'Password must be at least 8 characters with a number and symbol.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusyAction('confirm-reset');
    setErrorMsg(null);
    try {
      const targetEmail = pendingResetAction?.email || '';
      await confirmPasswordResetCode(newPassword);
      clearPendingActionNotice();
      setNewPassword('');
      setConfirmNewPassword('');
      if (targetEmail) setEmail(targetEmail);
      setTab('signin');
      setInfoMsg('Password updated! You can now log in with your new password.');
      onNotify?.('Password updated successfully. Please sign in.', 'success');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reset link expired or invalid.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogout = async () => {
    if (isBusy) return;
    setBusyAction('logout');
    try {
      await logoutUser();
      setEmail('');
      setPassword('');
      setDisplayName('');
      setProfileNameDraft('');
      setEmailTouched(false);
      setPasswordTouched(false);
      setInfoMsg(null);
      onNotify?.(
        'Signed out. Switched to Guest mode and reset local Pro/progress state.',
        'info'
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-50 bg-[#1C1917]/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {tab === 'reset' && !user ? (
              <KeyRound className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
            ) : (
              <Cloud className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
            )}
            <h2 id="auth-modal-title" className="font-serif text-lg font-bold truncate">
              {user
                ? 'Cloud Account & Profile'
                : tab === 'confirm-reset'
                ? 'Choose a New Password'
                : tab === 'reset'
                ? 'Reset Your Password'
                : 'Sign In to Sync Across Devices'}
            </h2>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              clearPendingActionNotice();
              clearPendingResetAction();
              onClose();
            }}
            aria-label="Close account modal"
            className="w-7 h-7 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {infoMsg && (
            <div className="p-2.5 rounded border border-[#15803D]/35 bg-[#15803D]/10 text-[#15803D] dark:text-[#86EFAC] text-[11px] flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {user ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif text-base font-bold truncate">
                    {user.displayName || user.email}
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-[#9A3412] dark:text-[#FDBA74] whitespace-nowrap">
                    {proState.isProUser ? `PRO (${proState.plan})` : 'FREE'}
                  </span>
                </div>
                <p className="text-[#57534E] dark:text-[#B8B0A4] truncate">{user.email}</p>
                <div className="flex items-center gap-1.5 pt-1 text-[11px]">
                  {user.emailVerified ? (
                    <span className="inline-flex items-center gap-1 text-[#15803D] dark:text-[#86EFAC] font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      Verified · Syncing Library, Progress, Voice &amp; Translations
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[#9A3412] dark:text-[#FDBA74] font-medium">
                      <Mail className="w-3.5 h-3.5 shrink-0" />
                      Email verification pending for Cloud Firestore sync
                    </span>
                  )}
                </div>
              </div>

              {!user.emailVerified && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleResendVerification()}
                    className="h-[34px] px-3 rounded-md border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === 'resend' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    Resend Email
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRefreshVerification()}
                    className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === 'refresh' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    Refresh Status
                  </button>
                </div>
              )}

              {/* Edit Profile Display Name */}
              <form onSubmit={handleSaveProfileName} className="space-y-1.5">
                <label
                  htmlFor="auth-profile-display-name"
                  className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                >
                  Reader Profile Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="auth-profile-display-name"
                    type="text"
                    disabled={isBusy}
                    value={profileNameDraft}
                    onChange={(e) => setProfileNameDraft(e.target.value)}
                    placeholder="Enter your name"
                    className="flex-1 min-w-0 h-[34px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none focus:border-[#9A3412]"
                  />
                  <button
                    type="submit"
                    disabled={isBusy || !profileNameDraft.trim() || profileNameDraft.trim() === (user.displayName || '').trim()}
                    className="h-[34px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {busyAction === 'profile' && <Loader2 className="w-3 h-3 animate-spin" />}
                    Save Name
                  </button>
                </div>
              </form>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-1.5 text-[11px] text-[#B91C1C] dark:text-[#FCA5A5]"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {lastSyncedAt && (
                <p className="text-[11px] text-[#78716C] font-mono tabular-nums">
                  Last cloud sync: {new Date(lastSyncedAt).toLocaleTimeString()}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSyncing || !user.emailVerified || isBusy}
                  onClick={() => void onSyncNow()}
                  className="h-[38px] flex-1 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  {isSyncing ? 'Syncing…' : 'Sync Cloud Now'}
                </button>
                {user.email && user.providerData.some((p) => p.providerId === 'password') && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleSendResetForCurrentUser()}
                    className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    Reset Password
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleLogout()}
                  className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 whitespace-nowrap"
                >
                  {busyAction === 'logout' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  Sign Out
                </button>
              </div>
            </div>
          ) : tab === 'confirm-reset' ? (
            <form onSubmit={handleConfirmPasswordResetSubmit} className="space-y-3">
              {pendingResetAction?.email && (
                <p className="text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                  Updating password for{' '}
                  <span className="font-mono font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                    {pendingResetAction.email}
                  </span>
                </p>
              )}
              <div className="space-y-1">
                <label
                  htmlFor="auth-confirm-new-password"
                  className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                >
                  New Password
                </label>
                <input
                  id="auth-confirm-new-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  disabled={isBusy}
                  placeholder="Min 8 chars, number & symbol"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    setErrorMsg(null);
                  }}
                  className="w-full h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none focus:border-[#9A3412]"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="auth-confirm-repeat-password"
                  className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                >
                  Confirm New Password
                </label>
                <input
                  id="auth-confirm-repeat-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  disabled={isBusy}
                  placeholder="Re-enter new password"
                  value={confirmNewPassword}
                  onChange={(e) => {
                    setConfirmNewPassword(e.target.value);
                    setErrorMsg(null);
                  }}
                  className="w-full h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none focus:border-[#9A3412]"
                />
              </div>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-1.5 text-[11px] text-[#B91C1C] dark:text-[#FCA5A5]"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
              <button
                type="submit"
                disabled={isBusy || !newPassword || !confirmNewPassword}
                className="h-[38px] w-full rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {busyAction === 'confirm-reset' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Update Password
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  clearPendingResetAction();
                  switchTab('signin');
                }}
                className="inline-flex items-center gap-1.5 text-[#9A3412] dark:text-[#FDBA74] font-medium hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </form>
          ) : tab === 'reset' ? (
            <div className="space-y-4">
              {resetSentTo ? (
                <div className="p-4 rounded-lg border border-[#15803D]/30 bg-[#15803D]/10 space-y-2">
                  <div className="flex items-center gap-2 text-[#15803D] dark:text-[#86EFAC] font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Password Reset Email Sent</span>
                  </div>
                  <p className="text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                    We sent a password recovery link to{' '}
                    <span className="font-mono font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                      {resetSentTo}
                    </span>
                    . Open the email to choose a new password, then return here to sign in.
                  </p>
                </div>
              ) : (
                <form onSubmit={handlePasswordResetSubmit} className="space-y-3">
                  <p className="text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                    Enter your account email and we will send you a secure Firebase password reset
                    link.
                  </p>
                  <div className="space-y-1">
                    <label
                      htmlFor="auth-reset-email"
                      className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                    >
                      Account Email
                    </label>
                    <input
                      id="auth-reset-email"
                      type="email"
                      required
                      autoComplete="email"
                      disabled={isBusy}
                      placeholder="name@example.com"
                      value={resetEmail}
                      onChange={(e) => {
                        setResetEmail(e.target.value);
                        setErrorMsg(null);
                      }}
                      className="w-full h-[38px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none focus:border-[#9A3412]"
                    />
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="flex items-start gap-1.5 text-[11px] text-[#B91C1C] dark:text-[#FCA5A5]"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isBusy || !resetEmailValidation.valid}
                    className="h-[38px] w-full rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {busyAction === 'reset' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    {busyAction === 'reset' ? 'Sending Reset Link…' : 'Send Reset Link'}
                  </button>
                </form>
              )}

              <div className="pt-1 flex items-center justify-between border-t border-[#D6CEBE]/70 dark:border-[#3A342E]">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => switchTab('signin')}
                  className="inline-flex items-center gap-1.5 text-[#9A3412] dark:text-[#FDBA74] font-medium hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onClose}
                  className="text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
                >
                  Continue as Guest
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-[#57534E] dark:text-[#B8B0A4] leading-relaxed">
                Keep your Library books, reading page, bookmarks, Natural Voice preferences,
                Hindi/Urdu translation cache, and Pro plan synced across devices.
              </p>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleGoogleSignIn()}
                className="h-[40px] w-full rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] text-[#FBF9F5] dark:text-[#161412] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {busyAction === 'google' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-[#EA580C]" />
                )}
                {busyAction === 'google'
                  ? 'Connecting with Google…'
                  : 'Continue with Google'}
              </button>

              <div className="flex items-center gap-2 text-[11px] text-[#78716C]">
                <span className="h-px flex-1 bg-[#D6CEBE] dark:bg-[#3A342E]" />
                <span>or use Email</span>
                <span className="h-px flex-1 bg-[#D6CEBE] dark:bg-[#3A342E]" />
              </div>

              <div
                role="tablist"
                aria-label="Authentication mode"
                className="flex rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'signin'}
                  disabled={isBusy}
                  onClick={() => switchTab('signin')}
                  className={`flex-1 h-[30px] rounded text-xs font-medium cursor-pointer transition-colors ${
                    tab === 'signin'
                      ? 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                      : 'text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'signup'}
                  disabled={isBusy}
                  onClick={() => switchTab('signup')}
                  className={`flex-1 h-[30px] rounded text-xs font-medium cursor-pointer transition-colors ${
                    tab === 'signup'
                      ? 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                      : 'text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Sign Up
                </button>
              </div>

              <form onSubmit={handleEmailSubmit} noValidate className="space-y-3">
                {tab === 'signup' && (
                  <div className="space-y-1">
                    <label
                      htmlFor="auth-display-name"
                      className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                    >
                      Display Name (optional)
                    </label>
                    <input
                      id="auth-display-name"
                      type="text"
                      autoComplete="name"
                      disabled={isBusy}
                      placeholder="Your name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full h-[36px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none focus:border-[#9A3412]"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label
                    htmlFor="auth-email"
                    className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                  >
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    disabled={isBusy}
                    placeholder="name@example.com"
                    value={email}
                    onBlur={() => setEmailTouched(true)}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setErrorMsg(null);
                    }}
                    aria-invalid={emailTouched && !emailValidation.valid}
                    className={`w-full h-[36px] px-3 rounded border bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none ${
                      emailTouched && !emailValidation.valid
                        ? 'border-[#B91C1C] dark:border-[#FCA5A5]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] focus:border-[#9A3412]'
                    }`}
                  />
                  {emailTouched && email.trim().length > 0 && !emailValidation.valid && (
                    <p className="text-[11px] text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{emailValidation.error}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="auth-password"
                      className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                    >
                      Password
                    </label>
                    {tab === 'signin' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => switchTab('reset')}
                        className="text-[11px] text-[#9A3412] dark:text-[#FDBA74] font-medium hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>

                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
                      disabled={isBusy}
                      placeholder={
                        tab === 'signup'
                          ? 'Min 8 chars, number & symbol'
                          : 'Enter your password'
                      }
                      value={password}
                      onBlur={() => setPasswordTouched(true)}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setErrorMsg(null);
                      }}
                      className="w-full h-[36px] pl-3 pr-9 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] focus:outline-none focus:border-[#9A3412]"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {tab === 'signup' && (passwordTouched || password.length > 0) && (
                    <div
                      aria-live="polite"
                      className="mt-1.5 p-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A] space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#57534E] dark:text-[#B8B0A4]">
                          Password strength
                        </span>
                        <span
                          className={`font-semibold ${
                            passwordStrength.valid
                              ? 'text-[#15803D] dark:text-[#86EFAC]'
                              : passwordStrength.passedCount === 2
                              ? 'text-[#B45309] dark:text-[#FCD34D]'
                              : 'text-[#B91C1C] dark:text-[#FCA5A5]'
                          }`}
                        >
                          {passwordStrength.strengthLabel}
                        </span>
                      </div>
                      <ul className="grid grid-cols-1 gap-1 text-[11px]">
                        <li
                          className={`flex items-center gap-1.5 ${
                            passwordStrength.hasMinLength
                              ? 'text-[#15803D] dark:text-[#86EFAC]'
                              : 'text-[#57534E] dark:text-[#B8B0A4]'
                          }`}
                        >
                          {passwordStrength.hasMinLength ? (
                            <Check className="w-3 h-3 shrink-0" />
                          ) : (
                            <Circle className="w-3 h-3 shrink-0" />
                          )}
                          <span>At least 8 characters</span>
                        </li>
                        <li
                          className={`flex items-center gap-1.5 ${
                            passwordStrength.hasNumber
                              ? 'text-[#15803D] dark:text-[#86EFAC]'
                              : 'text-[#57534E] dark:text-[#B8B0A4]'
                          }`}
                        >
                          {passwordStrength.hasNumber ? (
                            <Check className="w-3 h-3 shrink-0" />
                          ) : (
                            <Circle className="w-3 h-3 shrink-0" />
                          )}
                          <span>Contains at least 1 number</span>
                        </li>
                        <li
                          className={`flex items-center gap-1.5 ${
                            passwordStrength.hasSymbol
                              ? 'text-[#15803D] dark:text-[#86EFAC]'
                              : 'text-[#57534E] dark:text-[#B8B0A4]'
                          }`}
                        >
                          {passwordStrength.hasSymbol ? (
                            <Check className="w-3 h-3 shrink-0" />
                          ) : (
                            <Circle className="w-3 h-3 shrink-0" />
                          )}
                          <span>Contains at least 1 symbol (@, #, $, !)</span>
                        </li>
                      </ul>
                    </div>
                  )}
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-1.5 p-2 rounded border border-[#B91C1C]/30 bg-[#B91C1C]/10 text-[11px] text-[#B91C1C] dark:text-[#FCA5A5]"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    isBusy ||
                    (tab === 'signup'
                      ? !emailValidation.valid || !passwordStrength.valid
                      : !emailValidation.valid || !password)
                  }
                  className="h-[38px] w-full rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {busyAction === 'email' && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {busyAction === 'email'
                    ? 'Please wait…'
                    : tab === 'signup'
                    ? 'Create Account & Send Verification'
                    : 'Sign In with Email'}
                </button>
              </form>

              <div className="pt-2 border-t border-[#D6CEBE]/70 dark:border-[#3A342E] flex items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                <span>Want to browse first?</span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onClose}
                  className="font-semibold text-[#1C1917] dark:text-[#F5F2EB] hover:underline cursor-pointer"
                >
                  Continue as Guest
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
