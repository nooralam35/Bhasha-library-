import React, { useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Loader2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  buildUpiDeepLink,
  getAffiliateConfig,
  trackRevenueEvent,
  verifySubscriptionOnServer,
} from '../services/monetization';
import { isTimeoutError } from '../services/firebaseService';
import type { ProPlanTier, ProSubscriptionState } from '../types';

interface ProSubscriptionModalProps {
  open: boolean;
  proState: ProSubscriptionState;
  onClose: () => void;
  onActivatePlan: (
    plan: Exclude<ProPlanTier, 'free'>,
    paymentRef?: string,
    proofToken?: string
  ) => void;
  onSwitchToFree: () => void;
  onNotify?: (
    msg: string,
    tone?: 'info' | 'success' | 'error',
    options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
  ) => void;
}

const PLAN_DETAILS = {
  free: {
    name: 'Free Reader',
    price: '₹0',
    period: 'forever',
    summary: 'Complete open-access library & core bilingual reading.',
    features: [
      'Full World Books multi-library search & 1-click PDF',
      'Bilingual side-by-side reading & 115+ language support',
      'Standard device & Meera Teacher TTS playback',
      'Supported by light, non-intrusive study ads',
    ],
  },
  monthly: {
    name: 'Bhasha Pro Monthly',
    price: '₹49',
    period: '/month',
    summary: 'Ad-free deep study with neural audio & unlimited OCR.',
    features: [
      '100% Ad-Free workspace across Reader, World & Store',
      'Unlimited OCR page scanning & offline PDF translation exports',
      'Priority Neural Voice Studio profiles & offline audio caching',
      'Instant cancellation anytime — zero lock-in',
    ],
  },
  yearly: {
    name: 'Bhasha Pro Yearly',
    price: '₹499',
    period: '/year',
    badge: 'Save ~15%',
    summary: 'Best value for students, UPSC/NEET aspirants & researchers.',
    features: [
      'Everything in Monthly Pro for 12 full months (Save ₹89)',
      'Priority multi-chapter Fast PDF translation batch queue',
      'Offline library & store catalog JSON backup tools',
      'Early access to regional Indian language neural voices',
    ],
  },
};

export const ProSubscriptionModal: React.FC<ProSubscriptionModalProps> = ({
  open,
  proState,
  onClose,
  onActivatePlan,
  onSwitchToFree,
  onNotify,
}) => {
  const [selectedCheckoutTier, setSelectedCheckoutTier] = useState<'monthly' | 'yearly'>(
    'yearly'
  );
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [upiTxnRef, setUpiTxnRef] = useState('');
  const [razorpayOrderId, setRazorpayOrderId] = useState('');
  const [razorpaySignature, setRazorpaySignature] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);

  if (!open) return null;

  const cfg = getAffiliateConfig();
  const amountInr = selectedCheckoutTier === 'yearly' ? 499 : 49;
  const upiLink = buildUpiDeepLink({
    amountInr,
    note: `Bhasha Library Pro (${selectedCheckoutTier})`,
  });

  const handleCopyUpi = async () => {
    try {
      await navigator.clipboard.writeText(cfg.upiId);
      setCopiedUpi(true);
      window.setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      onNotify?.(`UPI ID: ${cfg.upiId}`, 'info');
    }
  };

  const handleStartCheckout = (tier: 'monthly' | 'yearly') => {
    trackRevenueEvent({ type: 'upgrade_click', plan: tier, source: 'pricing_modal' });
    setSelectedCheckoutTier(tier);
    setCheckoutOpen(true);
  };

  const handleConfirmPayment = async (method: 'upi' | 'razorpay') => {
    if (verifying) return;
    const cleanRef =
      upiTxnRef.trim() ||
      (method === 'upi' ? `UPI-${Date.now().toString(36).toUpperCase()}` : '');
    if (method === 'razorpay' && (!cleanRef || !razorpayOrderId.trim() || !razorpaySignature.trim())) {
      onNotify?.(
        'Enter Razorpay Payment ID, Order ID, and HMAC Signature to verify payment.',
        'error'
      );
      return;
    }
    setVerifying(true);
    try {
      const idToken = auth.currentUser
        ? await auth.currentUser.getIdToken().catch(() => undefined)
        : undefined;
      const verification = await verifySubscriptionOnServer({
        plan: selectedCheckoutTier,
        method,
        paymentRef: cleanRef,
        razorpayOrderId: method === 'razorpay' ? razorpayOrderId.trim() : undefined,
        razorpaySignature: method === 'razorpay' ? razorpaySignature.trim() : undefined,
        idToken,
      });
      if (!verification.verified) {
        onNotify?.(verification.error || 'Payment verification failed.', 'error');
        return;
      }
      onActivatePlan(selectedCheckoutTier, verification.paymentRef, verification.proofToken);
      setCheckoutOpen(false);
      setUpiTxnRef('');
      setRazorpayOrderId('');
      setRazorpaySignature('');
      onNotify?.(
        `Welcome to Bhasha Pro (${selectedCheckoutTier === 'yearly' ? '₹499/yr' : '₹49/mo'})! Verified & active.`,
        'success'
      );
    } catch (err) {
      if (isTimeoutError(err)) {
        onNotify?.('Payment verification timed out (6s limit).', 'error', {
          actionLabel: 'Retry',
          onAction: () => {
            void handleConfirmPayment(method);
          },
          durationMs: 8000,
        });
      } else {
        onNotify?.(
          err instanceof Error ? err.message : 'Unable to verify payment right now.',
          'error'
        );
      }
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pro-modal-title"
      className="fixed inset-0 z-50 bg-[#1C1917]/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div className="w-full max-w-4xl rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] font-semibold text-[#9A3412] dark:text-[#FDBA74]">
              <Crown className="w-3.5 h-3.5" />
              <span>Bhasha Library Pro · India Student Pricing</span>
            </div>
            <h2
              id="pro-modal-title"
              className="font-serif text-xl sm:text-2xl font-bold tracking-tight"
            >
              Read Without Distractions. Unlock Every Voice &amp; Export.
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Pro pricing modal"
            className="w-8 h-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Pro Status Bar */}
        {proState.isProUser && (
          <div className="px-5 py-2.5 bg-[#9A3412]/10 border-b border-[#9A3412]/25 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-[#9A3412] dark:text-[#FDBA74]">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                Active Plan:{' '}
                <strong>
                  {proState.plan === 'yearly' ? 'Yearly Pro (₹499/yr)' : 'Monthly Pro (₹49/mo)'}
                </strong>
                {proState.paymentRef ? ` · Ref ${proState.paymentRef}` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onSwitchToFree();
                onNotify?.('Switched back to Free tier.', 'info');
              }}
              className="text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] hover:underline cursor-pointer"
            >
              Switch to Free Plan
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto">
          {!checkoutOpen ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Free Tier */}
              <div className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A095]">
                      {PLAN_DETAILS.free.name}
                    </p>
                    <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-2xl font-bold">{PLAN_DETAILS.free.price}</span>
                      <span className="text-xs text-[#78716C] dark:text-[#A8A095]">
                        {PLAN_DETAILS.free.period}
                      </span>
                    </div>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1.5">
                      {PLAN_DETAILS.free.summary}
                    </p>
                  </div>

                  <ul className="space-y-2 text-xs text-[#1C1917] dark:text-[#E5DEC9]">
                    {PLAN_DETAILS.free.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#78716C] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={!proState.isProUser}
                  onClick={() => {
                    onSwitchToFree();
                    onNotify?.('Switched to Free Reader tier.', 'info');
                  }}
                  className="h-[38px] w-full rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium disabled:opacity-60 cursor-pointer hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]"
                >
                  {!proState.isProUser ? 'Current Active Plan' : 'Switch to Free'}
                </button>
              </div>

              {/* Monthly Pro Tier */}
              <div className="p-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74]">
                      {PLAN_DETAILS.monthly.name}
                    </p>
                    <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-2xl font-bold">{PLAN_DETAILS.monthly.price}</span>
                      <span className="text-xs text-[#78716C] dark:text-[#A8A095]">
                        {PLAN_DETAILS.monthly.period}
                      </span>
                    </div>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1.5">
                      {PLAN_DETAILS.monthly.summary}
                    </p>
                  </div>

                  <ul className="space-y-2 text-xs text-[#1C1917] dark:text-[#E5DEC9]">
                    {PLAN_DETAILS.monthly.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleStartCheckout('monthly')}
                  className="h-[38px] w-full rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] text-[#FBF9F5] dark:text-[#161412] text-xs font-semibold cursor-pointer transition-colors"
                >
                  {proState.isProUser && proState.plan === 'monthly'
                    ? 'Active Monthly Plan'
                    : 'Choose Monthly (₹49)'}
                </button>
              </div>

              {/* Yearly Pro Tier */}
              <div className="p-4 rounded-lg border-2 border-[#9A3412] dark:border-[#EA580C] bg-[#F3EFE6]/60 dark:bg-[#241E19] flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74]">
                        {PLAN_DETAILS.yearly.name}
                      </p>
                      <span className="text-[11px] font-semibold text-[#9A3412] dark:text-[#FDBA74] font-mono">
                        {PLAN_DETAILS.yearly.badge}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-2xl font-bold">{PLAN_DETAILS.yearly.price}</span>
                      <span className="text-xs text-[#78716C] dark:text-[#A8A095]">
                        {PLAN_DETAILS.yearly.period}
                      </span>
                    </div>
                    <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1.5">
                      {PLAN_DETAILS.yearly.summary}
                    </p>
                  </div>

                  <ul className="space-y-2 text-xs text-[#1C1917] dark:text-[#E5DEC9]">
                    {PLAN_DETAILS.yearly.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleStartCheckout('yearly')}
                  className="h-[38px] w-full rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {proState.isProUser && proState.plan === 'yearly'
                    ? 'Active Yearly Plan'
                    : 'Choose Yearly (₹499)'}
                </button>
              </div>
            </div>
          ) : (
            /* Verified UPI & Conditional Razorpay Checkout */
            <div className="max-w-xl mx-auto rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#201D1A] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#D6CEBE] dark:border-[#3A342E] pb-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                    UPI &amp; Verified Pro Checkout
                  </p>
                  <h3 className="font-serif text-lg font-bold">
                    {selectedCheckoutTier === 'yearly'
                      ? 'Bhasha Pro Yearly — ₹499'
                      : 'Bhasha Pro Monthly — ₹49'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(false)}
                  className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:underline cursor-pointer"
                >
                  ← Back to Plans
                </button>
              </div>

              <div className="rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#57534E] dark:text-[#B8B0A4]">UPI ID:</span>
                  <div className="flex items-center gap-2 font-mono font-semibold">
                    <span>{cfg.upiId}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyUpi()}
                      className="px-2 py-1 rounded border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedUpi ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={upiLink}
                    className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-[#9A3412]" />
                    Open UPI App (GPay / PhonePe / Paytm)
                  </a>
                  <span className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                    {cfg.razorpayKeyId
                      ? `Razorpay Key Active (${cfg.razorpayKeyId.slice(0, 12)}…)`
                      : 'Instant UPI verification active (add Razorpay Key ID in Store Config for card checkout)'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pro-upi-ref"
                  className="block text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB]"
                >
                  {cfg.razorpayKeyId
                    ? 'UPI UTR Reference or Razorpay Payment ID'
                    : 'UPI UTR / Transaction Reference ID'}
                </label>
                <input
                  id="pro-upi-ref"
                  type="text"
                  value={upiTxnRef}
                  onChange={(e) => setUpiTxnRef(e.target.value)}
                  placeholder="Enter 12-digit UPI UTR / Payment reference"
                  className="w-full h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30"
                />
              </div>

              {cfg.razorpayKeyId && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="pro-rzp-order"
                      className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                    >
                      Razorpay Order ID
                    </label>
                    <input
                      id="pro-rzp-order"
                      type="text"
                      value={razorpayOrderId}
                      onChange={(e) => setRazorpayOrderId(e.target.value)}
                      placeholder="order_..."
                      className="w-full h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="pro-rzp-sig"
                      className="block text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]"
                    >
                      Razorpay Signature (HMAC-SHA256)
                    </label>
                    <input
                      id="pro-rzp-sig"
                      type="text"
                      value={razorpaySignature}
                      onChange={(e) => setRazorpaySignature(e.target.value)}
                      placeholder="Hex signature"
                      className="w-full h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs focus:outline-none focus:ring-2 focus:ring-[#9A3412]/30"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void handleConfirmPayment('upi')}
                  className="h-[38px] px-4 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-60 text-[#FBF9F5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirm UPI &amp; Activate Pro (₹{amountInr})
                </button>
                {cfg.razorpayKeyId && (
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => void handleConfirmPayment('razorpay')}
                    className="h-[38px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-xs font-medium cursor-pointer"
                  >
                    Verify Razorpay Payment
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Footer Note */}
          <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] text-center">
            Pro status saves offline inside SafeStorage so reloading preserves your ad-free workspace.
          </p>
        </div>
      </div>
    </div>
  );
};
