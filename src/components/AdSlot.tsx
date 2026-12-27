import React, { useEffect, useRef, useState } from 'react';
import { BookMarked, Crown, ExternalLink, Sparkles, X } from 'lucide-react';
import {
  buildAffiliatePlatformLinks,
  FEATURED_STUDY_PICKS,
  getAffiliateConfig,
  resolveNumericAdSenseSlot,
  trackRevenueEvent,
} from '../services/monetization';
import type { FeaturedStudyPick } from '../types';

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

export type AdSlotPlacement =
  | 'world_grid_bottom'
  | 'store_grid_bottom'
  | 'modal_footer'
  | 'bottom_dock_banner';

interface AdSlotProps {
  isProUser: boolean;
  placement: AdSlotPlacement;
  slotId?: string;
  onUpgradeClick?: () => void;
  className?: string;
}

const injectedAdSenseClients = new Set<string>();

function ensureAdSenseHeadScript(clientId: string): void {
  if (typeof document === 'undefined' || !/^ca-pub-\d{10,20}$/.test(clientId)) return;
  if (injectedAdSenseClients.has(clientId)) return;

  const existing = document.querySelector<HTMLScriptElement>(
    `script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]`
  );
  if (existing) {
    injectedAdSenseClients.add(clientId);
    return;
  }

  try {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
      clientId
    )}`;
    script.crossOrigin = 'anonymous';
    document.head.appendChild(script);
    injectedAdSenseClients.add(clientId);
  } catch {
    // Ignore script injection failures in restricted environments
  }
}

/**
 * Live Google AdSense responsive display slot.
 * Renders a real `<ins class="adsbygoogle">` tag and triggers `(window.adsbygoogle || []).push({})`
 * whenever a valid publisher client ID and numeric Ad Unit Slot ID are configured.
 * Automatically unmounts when `isProUser === true`.
 */
export const AdSlot: React.FC<AdSlotProps> = ({
  isProUser,
  placement,
  slotId = 'auto-responsive',
  onUpgradeClick,
  className = '',
}) => {
  const loggedRef = useRef<string | null>(null);
  const pushedSlotKeyRef = useRef<string | null>(null);
  const insRef = useRef<HTMLModElement | null>(null);
  const [adFilled, setAdFilled] = useState(false);

  const cfg = getAffiliateConfig();
  const cleanClient = cfg.adSenseClientId.trim();
  const numericAdSlot = resolveNumericAdSenseSlot(slotId, cfg.adSenseSlotId);
  const hasValidClient = /^ca-pub-\d{10,20}$/.test(cleanClient);
  const canRenderLiveUnit = hasValidClient && Boolean(numericAdSlot);

  useEffect(() => {
    if (isProUser) return;
    if (loggedRef.current !== `${placement}:${slotId}`) {
      loggedRef.current = `${placement}:${slotId}`;
      trackRevenueEvent({
        type: 'ad_impression',
        source: placement,
      });
    }
  }, [isProUser, placement, slotId]);

  useEffect(() => {
    if (isProUser || !hasValidClient) return;
    ensureAdSenseHeadScript(cleanClient);
  }, [isProUser, hasValidClient, cleanClient]);

  useEffect(() => {
    if (isProUser || !canRenderLiveUnit || !numericAdSlot) return;
    const el = insRef.current;
    if (!el || typeof window === 'undefined') return;

    const pushKey = `${placement}:${cleanClient}:${numericAdSlot}`;
    if (pushedSlotKeyRef.current !== pushKey) {
      pushedSlotKeyRef.current = pushKey;
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // Ignore AdSense push errors when blocked or running in restricted preview origins
      }
    }

    const syncFilledState = () => {
      const status = el.getAttribute('data-ad-status');
      const hasIframe = el.querySelector('iframe') !== null;
      setAdFilled(status === 'filled' || hasIframe);
    };
    syncFilledState();

    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(syncFilledState);
    observer.observe(el, {
      attributes: true,
      attributeFilter: ['data-ad-status'],
      childList: true,
    });
    return () => observer.disconnect();
  }, [isProUser, canRenderLiveUnit, cleanClient, numericAdSlot, placement]);

  if (isProUser) return null;

  const isCompact = placement === 'modal_footer';

  return (
    <aside
      aria-label="Sponsored partner slot"
      data-adsense-client={cleanClient}
      data-adsense-slot={numericAdSlot || slotId}
      className={`rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#1B1815] ${
        isCompact ? 'px-3 py-2' : 'px-4 py-3'
      } space-y-2 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-[0.14em] font-semibold text-[#78716C] dark:text-[#A8A095] shrink-0">
            Sponsored
          </span>
          {!adFilled && (
            <>
              <span aria-hidden="true" className="text-[#D6CEBE] dark:text-[#3A342E]">
                ·
              </span>
              <p className="text-[11.5px] text-[#57534E] dark:text-[#B8B0A4] truncate">
                {canRenderLiveUnit
                  ? `Google AdSense (${cleanClient}) · Ads appear on approved live domains`
                  : `AdSense Auto Ads (${cleanClient}) · Set numeric Display Slot ID in Store Admin → Config for manual banners`}
              </p>
            </>
          )}
        </div>

        {onUpgradeClick && (
          <button
            type="button"
            onClick={() => {
              trackRevenueEvent({ type: 'upgrade_click', source: `ad_slot_${placement}` });
              onUpgradeClick();
            }}
            className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Crown className="w-3 h-3" />
            Remove Ads (₹49/mo)
          </button>
        )}
      </div>

      {canRenderLiveUnit && numericAdSlot && (
        <ins
          ref={insRef}
          className="adsbygoogle block w-full overflow-hidden"
          style={{
            display: 'block',
            minHeight: adFilled ? (isCompact ? '60px' : '90px') : '0px',
          }}
          data-ad-client={cleanClient}
          data-ad-slot={numericAdSlot}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      )}
    </aside>
  );
};

interface ProAdBannerProps {
  isProUser: boolean;
  dismissed: boolean;
  onDismiss: () => void;
  onUpgradeClick: () => void;
  onOpenStore: () => void;
}

/**
 * Slim dismissible promo bar above the Audiobook Dock (hidden on Pro accounts and on narrow heights).
 */
export const ProAdBanner: React.FC<ProAdBannerProps> = ({
  isProUser,
  dismissed,
  onDismiss,
  onUpgradeClick,
  onOpenStore,
}) => {
  if (isProUser || dismissed) return null;

  return (
    <div className="hidden sm:flex items-center justify-between gap-3 px-4 py-1.5 border-t border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#1B1815] text-xs shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <Sparkles className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
        <span className="text-[#1C1917] dark:text-[#F5F2EB] font-medium truncate">
          Go Ad-Free with Bhasha Pro (₹49/mo) for unlimited Neural Voices, OCR &amp; Offline Books
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenStore}
          className="h-[24px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] whitespace-nowrap cursor-pointer"
        >
          Buy Print Books
        </button>
        <button
          type="button"
          onClick={() => {
            trackRevenueEvent({ type: 'upgrade_click', source: 'bottom_banner' });
            onUpgradeClick();
          }}
          className="h-[24px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
        >
          <Crown className="w-3 h-3" />
          Go Pro
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss promotion banner"
          className="w-5 h-5 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#2E2924] flex items-center justify-center text-[#78716C] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

interface FeaturedStudyPicksStripProps {
  onSearchPick?: (pick: FeaturedStudyPick) => void;
  onOpenStore?: (query?: string) => void;
  picks?: FeaturedStudyPick[];
}

/**
 * Configurable Featured / Sponsored Study Picks strip for World Books discovery.
 * Keeps editorial restraint and links both to World search & verified partner print options.
 */
export const FeaturedStudyPicksStrip: React.FC<FeaturedStudyPicksStripProps> = ({
  onSearchPick,
  onOpenStore,
  picks = FEATURED_STUDY_PICKS,
}) => {
  if (!picks || picks.length === 0) return null;

  return (
    <section
      aria-label="Featured Study Picks"
      className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/65 dark:bg-[#201D1A] p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookMarked className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C] shrink-0" />
          <span className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#9A3412] dark:text-[#FDBA74]">
            Featured Study Picks
          </span>
          <span className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
            · Curated Print &amp; Exam Companion Books
          </span>
        </div>
        {onOpenStore && (
          <button
            type="button"
            onClick={() => onOpenStore()}
            className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline whitespace-nowrap cursor-pointer"
          >
            Browse Full Store →
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {picks.map((pick) => {
          const amazonLink = buildAffiliatePlatformLinks({
            title: pick.affiliateQuery,
            author: pick.author,
          })[0];
          return (
            <div
              key={pick.id}
              className="p-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex flex-col justify-between gap-2"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#78716C] dark:text-[#A8A095]">
                  <span className="truncate font-medium text-[#9A3412] dark:text-[#FDBA74]">
                    {pick.badgeText || pick.category}
                  </span>
                  {pick.sponsored && <span className="shrink-0">Sponsored</span>}
                </div>
                <h3 className="font-serif text-sm font-bold text-[#1C1917] dark:text-[#F5F2EB] line-clamp-1">
                  {pick.title}
                </h3>
                <p className="text-[11.5px] text-[#57534E] dark:text-[#B8B0A4] line-clamp-2">
                  {pick.subtitle}
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EBE6DF] dark:border-[#2E2924]">
                <span className="text-xs font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                  {pick.priceLabel}
                </span>
                <div className="flex items-center gap-1.5">
                  {onSearchPick && (
                    <button
                      type="button"
                      onClick={() => onSearchPick(pick)}
                      className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] whitespace-nowrap cursor-pointer"
                    >
                      Open Free
                    </button>
                  )}
                  <a
                    href={amazonLink.url}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    onClick={() =>
                      trackRevenueEvent({
                        type: 'affiliate_click',
                        platform: 'amazon',
                        bookId: pick.id,
                        bookTitle: pick.title,
                        source: 'featured_study_picks',
                      })
                    }
                    className="h-[26px] px-2 rounded bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] text-[#FBF9F5] dark:text-[#161412] text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    Buy Print
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
