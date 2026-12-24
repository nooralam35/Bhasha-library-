import { useEffect, useState } from 'react';
import { safeStorage } from './safeStorage';

export type PowerSaverUserMode = 'auto' | 'on' | 'off';

export type EffectiveConnectionType = 'slow-2g' | '2g' | '3g' | '4g' | 'unknown';

export interface NetworkInformationLike {
  effectiveType?: string;
  saveData?: boolean;
  downlink?: number;
  rtt?: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface BatteryManagerLike {
  level: number;
  charging: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface OptimizationStateSnapshot {
  isOnline: boolean;
  saveData: boolean;
  effectiveType: EffectiveConnectionType;
  downlinkMbps: number | null;
  batteryLevel: number | null; // 0..1 when available
  batteryCharging: boolean | null;
  batterySupported: boolean;
  userMode: PowerSaverUserMode;
  powerSaverActive: boolean;
  powerSaverReason: 'manual-on' | 'manual-off' | 'low-battery' | 'save-data' | 'slow-network' | 'normal';
  isDocumentHidden: boolean;
}

export interface OptimizationPolicy {
  powerSaverActive: boolean;
  isOffline: boolean;
  isSlowNetwork: boolean;
  isVeryLowBandwidth: boolean;
  maxPdfDpr: number;
  pdfPrefetchForward: number;
  pdfPrefetchBackward: number;
  allowOverlayPrefetch: boolean;
  deferBitmapPersistence: boolean;
  allowWakeLock: boolean;
  cloudSyncDebounceMs: number;
  activityFlushMs: number;
  wordFallbackIntervalMs: number;
  translationConcurrency: number;
  searchNetworkTimeoutMs: number;
  downloadTimeoutMs: number;
}

const POWER_MODE_KEY = 'bhashabook_power_saver_mode_v1';

function readStoredUserMode(): PowerSaverUserMode {
  try {
    const raw = safeStorage.getItem(POWER_MODE_KEY);
    if (raw === 'on' || raw === 'off' || raw === 'auto') return raw;
  } catch {
    // ignore
  }
  return 'auto';
}

function getNetworkConnection(): NetworkInformationLike | null {
  try {
    if (typeof navigator === 'undefined') return null;
    const nav = navigator as unknown as {
      connection?: NetworkInformationLike;
      mozConnection?: NetworkInformationLike;
      webkitConnection?: NetworkInformationLike;
    };
    return nav.connection || nav.mozConnection || nav.webkitConnection || null;
  } catch {
    return null;
  }
}

function normalizeEffectiveType(raw?: string): EffectiveConnectionType {
  if (raw === 'slow-2g' || raw === '2g' || raw === '3g' || raw === '4g') return raw;
  return 'unknown';
}

let userModeState: PowerSaverUserMode = readStoredUserMode();
let onlineState = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
let saveDataState = false;
let effectiveTypeState: EffectiveConnectionType = 'unknown';
let downlinkMbpsState: number | null = null;
let batteryLevelState: number | null = null;
let batteryChargingState: boolean | null = null;
let batterySupportedState = false;
let hiddenState = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;

const listeners = new Set<(snap: OptimizationStateSnapshot) => void>();
const inFlightCoalesced = new Map<string, Promise<unknown>>();
let initialized = false;

function readCurrentNetworkMetrics(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    onlineState = navigator.onLine;
  }
  const conn = getNetworkConnection();
  if (conn) {
    saveDataState = Boolean(conn.saveData);
    effectiveTypeState = normalizeEffectiveType(conn.effectiveType);
    downlinkMbpsState = typeof conn.downlink === 'number' && Number.isFinite(conn.downlink) ? conn.downlink : null;
  } else {
    saveDataState = false;
    effectiveTypeState = 'unknown';
    downlinkMbpsState = null;
  }
}

function computeSnapshot(): OptimizationStateSnapshot {
  const isSlowNet =
    saveDataState ||
    effectiveTypeState === 'slow-2g' ||
    effectiveTypeState === '2g' ||
    (downlinkMbpsState !== null && downlinkMbpsState > 0 && downlinkMbpsState < 0.7);
  const isLowBattery =
    batteryLevelState !== null &&
    batteryChargingState === false &&
    batteryLevelState <= 0.2;

  let powerSaverActive = false;
  let powerSaverReason: OptimizationStateSnapshot['powerSaverReason'] = 'normal';

  if (userModeState === 'on') {
    powerSaverActive = true;
    powerSaverReason = 'manual-on';
  } else if (userModeState === 'off') {
    powerSaverActive = false;
    powerSaverReason = 'manual-off';
  } else if (isLowBattery) {
    powerSaverActive = true;
    powerSaverReason = 'low-battery';
  } else if (saveDataState) {
    powerSaverActive = true;
    powerSaverReason = 'save-data';
  } else if (isSlowNet) {
    powerSaverActive = true;
    powerSaverReason = 'slow-network';
  }

  return {
    isOnline: onlineState,
    saveData: saveDataState,
    effectiveType: effectiveTypeState,
    downlinkMbps: downlinkMbpsState,
    batteryLevel: batteryLevelState,
    batteryCharging: batteryChargingState,
    batterySupported: batterySupportedState,
    userMode: userModeState,
    powerSaverActive,
    powerSaverReason,
    isDocumentHidden: hiddenState,
  };
}

function applyDomPowerClass(active: boolean): void {
  try {
    if (typeof document !== 'undefined' && document.documentElement?.classList) {
      document.documentElement.classList.toggle('bb-power-saver', active);
    }
  } catch {
    // ignore in non-DOM test contexts
  }
}

function notifyListeners(): void {
  const snap = computeSnapshot();
  applyDomPowerClass(snap.powerSaverActive);
  for (const listener of listeners) {
    try {
      listener(snap);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function initResourceOptimizer(): void {
  readCurrentNetworkMetrics();
  applyDomPowerClass(computeSnapshot().powerSaverActive);

  if (initialized) return;
  initialized = true;

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onNetChange = () => {
      readCurrentNetworkMetrics();
      notifyListeners();
    };
    window.addEventListener('online', onNetChange);
    window.addEventListener('offline', onNetChange);

    const conn = getNetworkConnection();
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', onNetChange);
    }
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      hiddenState = document.visibilityState === 'hidden';
      notifyListeners();
    });
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof (navigator as unknown as { getBattery?: () => Promise<BatteryManagerLike> }).getBattery === 'function'
  ) {
    void (navigator as unknown as { getBattery: () => Promise<BatteryManagerLike> })
      .getBattery()
      .then((battery) => {
        if (!battery) return;
        batterySupportedState = true;
        batteryLevelState = typeof battery.level === 'number' ? battery.level : null;
        batteryChargingState = typeof battery.charging === 'boolean' ? battery.charging : null;
        notifyListeners();

        const updateBattery = () => {
          batteryLevelState = typeof battery.level === 'number' ? battery.level : null;
          batteryChargingState = typeof battery.charging === 'boolean' ? battery.charging : null;
          notifyListeners();
        };
        battery.addEventListener?.('levelchange', updateBattery);
        battery.addEventListener?.('chargingchange', updateBattery);
      })
      .catch(() => {
        // Battery API unsupported or blocked
      });
  }
}

export function getOptimizationState(): OptimizationStateSnapshot {
  if (!initialized) {
    readCurrentNetworkMetrics();
    hiddenState = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;
  }
  return computeSnapshot();
}

export function setPowerSaverUserMode(mode: PowerSaverUserMode): void {
  userModeState = mode;
  try {
    safeStorage.setItem(POWER_MODE_KEY, mode);
  } catch {
    // ignore
  }
  notifyListeners();
}

/**
 * Test & runtime injection helper to simulate or feed updated network/battery metrics cleanly.
 */
export function updateOptimizerMetricsForTest(partial: {
  isOnline?: boolean;
  saveData?: boolean;
  effectiveType?: EffectiveConnectionType;
  downlinkMbps?: number | null;
  batteryLevel?: number | null;
  batteryCharging?: boolean | null;
  isDocumentHidden?: boolean;
  userMode?: PowerSaverUserMode;
}): void {
  initialized = true;
  if (typeof partial.isOnline === 'boolean') onlineState = partial.isOnline;
  if (typeof partial.saveData === 'boolean') saveDataState = partial.saveData;
  if (partial.effectiveType !== undefined) effectiveTypeState = partial.effectiveType;
  if (partial.downlinkMbps !== undefined) downlinkMbpsState = partial.downlinkMbps;
  if (partial.batteryLevel !== undefined) {
    batteryLevelState = partial.batteryLevel;
    batterySupportedState = partial.batteryLevel !== null;
  }
  if (partial.batteryCharging !== undefined) batteryChargingState = partial.batteryCharging;
  if (typeof partial.isDocumentHidden === 'boolean') hiddenState = partial.isDocumentHidden;
  if (partial.userMode !== undefined) {
    userModeState = partial.userMode;
    try {
      safeStorage.setItem(POWER_MODE_KEY, partial.userMode);
    } catch {
      // ignore
    }
  }
  notifyListeners();
}

export function getOptimizationPolicy(overrideSnap?: OptimizationStateSnapshot): OptimizationPolicy {
  const snap = overrideSnap || getOptimizationState();
  const isOffline = !snap.isOnline;
  const isVeryLowBandwidth =
    snap.effectiveType === 'slow-2g' ||
    snap.effectiveType === '2g' ||
    snap.saveData ||
    (snap.downlinkMbps !== null && snap.downlinkMbps > 0 && snap.downlinkMbps < 0.7);
  const isSlowNetwork = isVeryLowBandwidth || snap.effectiveType === '3g';
  const powerSaverActive = snap.powerSaverActive;

  return {
    powerSaverActive,
    isOffline,
    isSlowNetwork,
    isVeryLowBandwidth,
    maxPdfDpr: powerSaverActive ? 1.0 : 2.0,
    pdfPrefetchForward: snap.isDocumentHidden ? 0 : powerSaverActive || isVeryLowBandwidth ? 1 : isSlowNetwork ? 3 : 8,
    pdfPrefetchBackward: snap.isDocumentHidden ? 0 : powerSaverActive || isVeryLowBandwidth ? 0 : 3,
    allowOverlayPrefetch: !snap.isDocumentHidden && !powerSaverActive && !isVeryLowBandwidth && !isOffline,
    deferBitmapPersistence: powerSaverActive,
    allowWakeLock: !snap.isDocumentHidden && !powerSaverActive,
    cloudSyncDebounceMs: powerSaverActive ? 6500 : isSlowNetwork ? 4000 : 1800,
    activityFlushMs: snap.isDocumentHidden || powerSaverActive ? 15000 : 5000,
    wordFallbackIntervalMs: snap.isDocumentHidden || powerSaverActive ? 260 : 120,
    translationConcurrency: powerSaverActive || isVeryLowBandwidth ? 1 : isSlowNetwork ? 2 : 4,
    searchNetworkTimeoutMs: isVeryLowBandwidth ? 16000 : isSlowNetwork ? 12000 : 8000,
    downloadTimeoutMs: isVeryLowBandwidth ? 90000 : isSlowNetwork ? 65000 : 45000,
  };
}

export function subscribeOptimizer(listener: (snap: OptimizationStateSnapshot) => void): () => void {
  initResourceOptimizer();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useResourceOptimizer(): {
  state: OptimizationStateSnapshot;
  policy: OptimizationPolicy;
  setMode: (mode: PowerSaverUserMode) => void;
} {
  const [state, setState] = useState<OptimizationStateSnapshot>(() => {
    initResourceOptimizer();
    return getOptimizationState();
  });

  useEffect(() => {
    setState(getOptimizationState());
    return subscribeOptimizer((next) => setState(next));
  }, []);

  return {
    state,
    policy: getOptimizationPolicy(state),
    setMode: setPowerSaverUserMode,
  };
}

/**
 * Single-flight request coalescer: ensures concurrent identical async calls
 * share one network/compute execution instead of repeating bandwidth usage.
 */
export function coalesceRequest<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightCoalesced.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = Promise.resolve()
    .then(fn)
    .finally(() => {
      inFlightCoalesced.delete(key);
    });
  inFlightCoalesced.set(key, promise);
  return promise;
}
