export const READING_STATS_STORAGE_KEY = 'bhashabook_reading_stats_v1';
import { safeStorage } from './safeStorage';
const MAX_RETAINED_WEEKS = 26;
const MAX_UNIT_IDS_PER_WEEK = 2000;
const MAX_SINGLE_TICK_SECONDS = 300;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WeeklyReadingBucket {
  weekStart: string;
  readingSeconds: number;
  pagesTranslated: number;
  translatedUnitIds: string[];
  listeningSeconds: number;
  speedWeightedSeconds: number;
  updatedAt: number;
}

export interface ReadingStatsStore {
  version: 1;
  weeks: Record<string, WeeklyReadingBucket>;
}

export interface WeeklyReadingDelta {
  hoursDelta: number | null;
  pagesDelta: number | null;
  speedDelta: number | null;
}

export interface WeeklyStatsSummary {
  weekStart: string;
  weekLabel: string;
  shortLabel: string;
  isCurrentWeek: boolean;
  isFutureWeek: boolean;
  readingSeconds: number;
  hoursRead: number;
  pagesTranslated: number;
  listeningSeconds: number;
  averageListeningSpeed: number | null;
  deltas: WeeklyReadingDelta;
  hasWeekData: boolean;
  hasAnyData: boolean;
  totalWeeksRecorded: number;
}

export interface WeeklySeriesPoint {
  weekStart: string;
  shortLabel: string;
  rangeLabel: string;
  readingSeconds: number;
  hoursRead: number;
  pagesTranslated: number;
  listeningSeconds: number;
  averageListeningSpeed: number | null;
  isCurrentWeek: boolean;
}

const memoryFallbackStore = new Map<string, string>();

const fallbackStorage: StorageLike = {
  getItem: (key) => memoryFallbackStore.get(key) ?? null,
  setItem: (key, value) => {
    memoryFallbackStore.set(key, value);
  },
  removeItem: (key) => {
    memoryFallbackStore.delete(key);
  },
};

function resolveStorage(explicit?: StorageLike | null): StorageLike {
  if (explicit) return explicit;
  return safeStorage;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function parseLocalDateIso(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, month, day, 12, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function formatLocalDateIso(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Returns local Monday 'YYYY-MM-DD' for the given date so every user sees weeks
 * aligned Monday -> Sunday in their local timezone.
 */
export function getWeekStartIso(date: Date = new Date()): string {
  const localNoon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const day = localNoon.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  localNoon.setDate(localNoon.getDate() + diffToMonday);
  return formatLocalDateIso(localNoon);
}

export function shiftWeekIso(weekStartIso: string, deltaWeeks: number): string {
  const base = parseLocalDateIso(weekStartIso) ?? parseLocalDateIso(getWeekStartIso())!;
  base.setDate(base.getDate() + deltaWeeks * 7);
  return formatLocalDateIso(base);
}

export function formatWeekRangeLabel(
  weekStartIso: string,
  referenceDate: Date = new Date()
): { rangeLabel: string; shortLabel: string; isCurrentWeek: boolean; isFutureWeek: boolean } {
  const start = parseLocalDateIso(weekStartIso) ?? parseLocalDateIso(getWeekStartIso(referenceDate))!;
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 12, 0, 0, 0);

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const startLabel = `${monthNames[start.getMonth()]} ${start.getDate()}`;
  const endLabel =
    start.getMonth() === end.getMonth()
      ? `${end.getDate()}`
      : `${monthNames[end.getMonth()]} ${end.getDate()}`;

  const currentWeekStart = getWeekStartIso(referenceDate);
  const lastWeekStart = shiftWeekIso(currentWeekStart, -1);
  const isCurrentWeek = weekStartIso === currentWeekStart;
  const isFutureWeek = weekStartIso > currentWeekStart;

  const yearSuffix =
    start.getFullYear() !== referenceDate.getFullYear() ? `, ${start.getFullYear()}` : '';
  const span = `${startLabel} – ${endLabel}${yearSuffix}`;

  const rangeLabel = isCurrentWeek
    ? `This week · ${span}`
    : weekStartIso === lastWeekStart
    ? `Last week · ${span}`
    : span;

  return {
    rangeLabel,
    shortLabel: startLabel,
    isCurrentWeek,
    isFutureWeek,
  };
}

function createEmptyBucket(weekStart: string): WeeklyReadingBucket {
  return {
    weekStart,
    readingSeconds: 0,
    pagesTranslated: 0,
    translatedUnitIds: [],
    listeningSeconds: 0,
    speedWeightedSeconds: 0,
    updatedAt: Date.now(),
  };
}

function sanitizeBucket(weekStart: string, raw: unknown): WeeklyReadingBucket | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<WeeklyReadingBucket>;
  const validStart = parseLocalDateIso(weekStart);
  if (!validStart) return null;

  const readingSeconds =
    typeof obj.readingSeconds === 'number' && Number.isFinite(obj.readingSeconds) && obj.readingSeconds >= 0
      ? obj.readingSeconds
      : 0;
  const pagesTranslated =
    typeof obj.pagesTranslated === 'number' && Number.isFinite(obj.pagesTranslated) && obj.pagesTranslated >= 0
      ? Math.round(obj.pagesTranslated)
      : 0;
  const listeningSeconds =
    typeof obj.listeningSeconds === 'number' && Number.isFinite(obj.listeningSeconds) && obj.listeningSeconds >= 0
      ? obj.listeningSeconds
      : 0;
  const speedWeightedSeconds =
    typeof obj.speedWeightedSeconds === 'number' &&
    Number.isFinite(obj.speedWeightedSeconds) &&
    obj.speedWeightedSeconds >= 0
      ? obj.speedWeightedSeconds
      : 0;

  const translatedUnitIds = Array.isArray(obj.translatedUnitIds)
    ? Array.from(
        new Set(obj.translatedUnitIds.filter((u): u is string => typeof u === 'string' && u.length > 0))
      ).slice(-MAX_UNIT_IDS_PER_WEEK)
    : [];

  return {
    weekStart,
    readingSeconds,
    pagesTranslated,
    translatedUnitIds,
    listeningSeconds,
    speedWeightedSeconds,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
  };
}

function pruneAndSaveStore(store: ReadingStatsStore, storage: StorageLike): ReadingStatsStore {
  const sortedKeys = Object.keys(store.weeks).sort().slice(-MAX_RETAINED_WEEKS);
  const prunedWeeks: Record<string, WeeklyReadingBucket> = {};
  for (const k of sortedKeys) {
    prunedWeeks[k] = store.weeks[k];
  }
  const nextStore: ReadingStatsStore = {
    version: 1,
    weeks: prunedWeeks,
  };
  try {
    storage.setItem(READING_STATS_STORAGE_KEY, JSON.stringify(nextStore));
  } catch {
    // Ignore quota errors
  }
  return nextStore;
}

export function loadReadingStats(explicitStorage?: StorageLike | null): ReadingStatsStore {
  const storage = resolveStorage(explicitStorage);
  try {
    const raw = storage.getItem(READING_STATS_STORAGE_KEY);
    if (!raw) return { version: 1, weeks: {} };
    const parsed = JSON.parse(raw) as Partial<ReadingStatsStore> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.weeks || typeof parsed.weeks !== 'object') {
      return { version: 1, weeks: {} };
    }
    const weeks: Record<string, WeeklyReadingBucket> = {};
    for (const [key, val] of Object.entries(parsed.weeks)) {
      const clean = sanitizeBucket(key, val);
      if (clean) weeks[key] = clean;
    }
    return { version: 1, weeks };
  } catch {
    return { version: 1, weeks: {} };
  }
}

export function recordReadingActivity(
  deltaSeconds: number,
  options?: { isListening?: boolean; playbackRate?: number },
  date: Date = new Date(),
  explicitStorage?: StorageLike | null
): ReadingStatsStore {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
    return loadReadingStats(explicitStorage);
  }
  const clampedSeconds = Math.min(deltaSeconds, MAX_SINGLE_TICK_SECONDS);
  const storage = resolveStorage(explicitStorage);
  const store = loadReadingStats(storage);
  const weekStart = getWeekStartIso(date);
  const existing = store.weeks[weekStart] ?? createEmptyBucket(weekStart);

  const isListening = Boolean(options?.isListening);
  const rawRate = options?.playbackRate;
  const validRate =
    typeof rawRate === 'number' && Number.isFinite(rawRate) && rawRate >= 0.25 && rawRate <= 4.0
      ? rawRate
      : null;

  const nextBucket: WeeklyReadingBucket = {
    ...existing,
    readingSeconds: existing.readingSeconds + clampedSeconds,
    listeningSeconds:
      isListening && validRate !== null
        ? existing.listeningSeconds + clampedSeconds
        : existing.listeningSeconds,
    speedWeightedSeconds:
      isListening && validRate !== null
        ? existing.speedWeightedSeconds + clampedSeconds * validRate
        : existing.speedWeightedSeconds,
    updatedAt: date.getTime(),
  };

  store.weeks[weekStart] = nextBucket;
  return pruneAndSaveStore(store, storage);
}

export function recordTranslatedPage(
  unitKey: string,
  pageCount: number = 1,
  date: Date = new Date(),
  explicitStorage?: StorageLike | null
): { store: ReadingStatsStore; recorded: boolean } {
  const cleanKey = unitKey.trim();
  const safeCount =
    Number.isFinite(pageCount) && pageCount > 0 ? Math.max(1, Math.round(pageCount)) : 1;
  const storage = resolveStorage(explicitStorage);
  const store = loadReadingStats(storage);

  if (!cleanKey) {
    return { store, recorded: false };
  }

  const weekStart = getWeekStartIso(date);
  const existing = store.weeks[weekStart] ?? createEmptyBucket(weekStart);
  if (existing.translatedUnitIds.includes(cleanKey)) {
    return { store, recorded: false };
  }

  const nextIds = [...existing.translatedUnitIds, cleanKey].slice(-MAX_UNIT_IDS_PER_WEEK);
  store.weeks[weekStart] = {
    ...existing,
    pagesTranslated: existing.pagesTranslated + safeCount,
    translatedUnitIds: nextIds,
    updatedAt: date.getTime(),
  };

  return {
    store: pruneAndSaveStore(store, storage),
    recorded: true,
  };
}

function bucketHasData(bucket: WeeklyReadingBucket | undefined): boolean {
  if (!bucket) return false;
  return (
    bucket.readingSeconds > 0 ||
    bucket.pagesTranslated > 0 ||
    bucket.listeningSeconds > 0
  );
}

function computeAverageSpeed(bucket: WeeklyReadingBucket | undefined): number | null {
  if (!bucket || bucket.listeningSeconds <= 0 || bucket.speedWeightedSeconds <= 0) {
    return null;
  }
  return Math.round((bucket.speedWeightedSeconds / bucket.listeningSeconds) * 100) / 100;
}

export function getWeeklyStatsSummary(
  weekStart?: string,
  referenceDate: Date = new Date(),
  explicitStorage?: StorageLike | null
): WeeklyStatsSummary {
  const store = loadReadingStats(explicitStorage);
  const targetWeekStart =
    weekStart && parseLocalDateIso(weekStart) ? weekStart : getWeekStartIso(referenceDate);
  const prevWeekStart = shiftWeekIso(targetWeekStart, -1);

  const bucket = store.weeks[targetWeekStart];
  const prevBucket = store.weeks[prevWeekStart];

  const readingSeconds = bucket?.readingSeconds ?? 0;
  const hoursRead = readingSeconds / 3600;
  const pagesTranslated = bucket?.pagesTranslated ?? 0;
  const listeningSeconds = bucket?.listeningSeconds ?? 0;
  const averageListeningSpeed = computeAverageSpeed(bucket);

  const prevHasData = bucketHasData(prevBucket);
  const prevHours = (prevBucket?.readingSeconds ?? 0) / 3600;
  const prevPages = prevBucket?.pagesTranslated ?? 0;
  const prevSpeed = computeAverageSpeed(prevBucket);

  const hasAnyData = Object.values(store.weeks).some((b) => bucketHasData(b));
  const totalWeeksRecorded = Object.values(store.weeks).filter((b) => bucketHasData(b)).length;
  const formatted = formatWeekRangeLabel(targetWeekStart, referenceDate);

  return {
    weekStart: targetWeekStart,
    weekLabel: formatted.rangeLabel,
    shortLabel: formatted.shortLabel,
    isCurrentWeek: formatted.isCurrentWeek,
    isFutureWeek: formatted.isFutureWeek,
    readingSeconds,
    hoursRead,
    pagesTranslated,
    listeningSeconds,
    averageListeningSpeed,
    deltas: {
      hoursDelta: prevHasData ? hoursRead - prevHours : null,
      pagesDelta: prevHasData ? pagesTranslated - prevPages : null,
      speedDelta:
        averageListeningSpeed !== null && prevSpeed !== null
          ? Math.round((averageListeningSpeed - prevSpeed) * 100) / 100
          : null,
    },
    hasWeekData: bucketHasData(bucket),
    hasAnyData,
    totalWeeksRecorded,
  };
}

export function getRecentWeeklySeries(
  numWeeks: number = 6,
  endWeekStart?: string,
  referenceDate: Date = new Date(),
  explicitStorage?: StorageLike | null
): WeeklySeriesPoint[] {
  const count = Math.max(1, Math.min(12, Math.round(numWeeks)));
  const store = loadReadingStats(explicitStorage);
  const currentWeekStart = getWeekStartIso(referenceDate);
  const anchorWeek =
    endWeekStart && parseLocalDateIso(endWeekStart) ? endWeekStart : currentWeekStart;

  const points: WeeklySeriesPoint[] = [];
  for (let offset = -(count - 1); offset <= 0; offset++) {
    const wk = shiftWeekIso(anchorWeek, offset);
    const bucket = store.weeks[wk];
    const formatted = formatWeekRangeLabel(wk, referenceDate);
    const readingSeconds = bucket?.readingSeconds ?? 0;

    points.push({
      weekStart: wk,
      shortLabel: formatted.shortLabel,
      rangeLabel: formatted.rangeLabel,
      readingSeconds,
      hoursRead: readingSeconds / 3600,
      pagesTranslated: bucket?.pagesTranslated ?? 0,
      listeningSeconds: bucket?.listeningSeconds ?? 0,
      averageListeningSpeed: computeAverageSpeed(bucket),
      isCurrentWeek: wk === currentWeekStart,
    });
  }
  return points;
}

export function resetReadingStats(explicitStorage?: StorageLike | null): ReadingStatsStore {
  const storage = resolveStorage(explicitStorage);
  try {
    storage.removeItem(READING_STATS_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
  return { version: 1, weeks: {} };
}
