import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import {
  getRecentWeeklySeries,
  getWeekStartIso,
  getWeeklyStatsSummary,
  resetReadingStats,
  shiftWeekIso,
} from '../services/readingStats';

type ChartMetric = 'hours' | 'pages' | 'speed';

interface ReadingStatsWidgetProps {
  statsRevision: number;
  hasReadableBook: boolean;
  onOpenReader: () => void;
  onOpenWorldBooks: () => void;
  onStatsReset?: () => void;
}

function formatDurationSubtext(seconds: number, verb: string): string {
  if (seconds <= 0) return `No ${verb} logged this week`;
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 1) return `< 1 min ${verb}`;
  if (totalMinutes < 60) return `${totalMinutes} ${totalMinutes === 1 ? 'min' : 'mins'} ${verb}`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m ${verb}` : `${hrs}h ${verb}`;
}

function formatHoursDelta(delta: number | null): string {
  if (delta === null) return 'First active baseline week';
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return 'Same as prior week';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} hrs vs prior week`;
}

function formatPagesDelta(delta: number | null): string {
  if (delta === null) return 'First active baseline week';
  if (delta === 0) return 'Same as prior week';
  return `${delta > 0 ? '+' : ''}${delta} ${Math.abs(delta) === 1 ? 'page' : 'pages'} vs prior week`;
}

function formatSpeedDelta(delta: number | null, hasSpeed: boolean): string {
  if (!hasSpeed) return 'Play audiobook to measure pace';
  if (delta === null) return 'Time-weighted playback pace';
  const rounded = Math.round(delta * 100) / 100;
  if (rounded === 0) return 'Same pace as prior week';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}× vs prior week`;
}

export const ReadingStatsWidget: React.FC<ReadingStatsWidgetProps> = ({
  statsRevision,
  hasReadableBook,
  onOpenReader,
  onOpenWorldBooks,
  onStatsReset,
}) => {
  const currentWeekStart = getWeekStartIso();
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(currentWeekStart);
  const [activeMetric, setActiveMetric] = useState<ChartMetric>('hours');
  const [confirmReset, setConfirmReset] = useState(false);

  const summary = useMemo(
    () => getWeeklyStatsSummary(selectedWeekStart),
    [selectedWeekStart, statsRevision]
  );

  const series = useMemo(
    () => getRecentWeeklySeries(6, selectedWeekStart),
    [selectedWeekStart, statsRevision]
  );

  const chartStats = useMemo(() => {
    const values = series.map((pt) => {
      if (activeMetric === 'hours') return pt.hoursRead;
      if (activeMetric === 'pages') return pt.pagesTranslated;
      return pt.averageListeningSpeed ?? 0;
    });
    const rawMax = Math.max(0, ...values);
    let axisMax = 1;
    if (activeMetric === 'hours') {
      axisMax = rawMax <= 0 ? 2 : Math.max(0.5, Math.ceil(rawMax * 2) / 2);
    } else if (activeMetric === 'pages') {
      axisMax = rawMax <= 0 ? 10 : Math.max(5, Math.ceil(rawMax / 5) * 5);
    } else {
      axisMax = rawMax <= 0 ? 2.0 : Math.max(1.5, Math.ceil(rawMax * 2) / 2);
    }

    const formatTick = (val: number) => {
      if (activeMetric === 'hours') return `${val.toFixed(1)}h`;
      if (activeMetric === 'pages') return `${Math.round(val)}`;
      return `${val.toFixed(1)}×`;
    };

    const formatPointValue = (pt: (typeof series)[number]) => {
      if (activeMetric === 'hours') return `${pt.hoursRead.toFixed(1)} hrs`;
      if (activeMetric === 'pages') {
        return `${pt.pagesTranslated} ${pt.pagesTranslated === 1 ? 'page' : 'pages'}`;
      }
      return pt.averageListeningSpeed !== null ? `${pt.averageListeningSpeed.toFixed(2)}×` : '—';
    };

    return {
      values,
      axisMax,
      midLabel: formatTick(axisMax / 2),
      maxLabel: formatTick(axisMax),
      formatPointValue,
    };
  }, [series, activeMetric]);

  const canGoNext = selectedWeekStart < currentWeekStart;

  const handleResetConfirm = () => {
    resetReadingStats();
    setConfirmReset(false);
    setSelectedWeekStart(getWeekStartIso());
    onStatsReset?.();
  };

  return (
    <section
      aria-label="Weekly reading statistics"
      className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] overflow-hidden divide-y divide-[#E5DEC9] dark:divide-[#3A342E]"
    >
      {/* Header Row */}
      <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-serif text-lg font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-snug">
            Weekly Reading Statistics
          </h2>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-0.5 tabular-nums">
            {summary.weekLabel}
            {summary.totalWeeksRecorded > 0
              ? ` · ${summary.totalWeeksRecorded} ${
                  summary.totalWeeksRecorded === 1 ? 'week' : 'weeks'
                } recorded`
              : ' · Stored locally on this device'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!summary.isCurrentWeek && (
            <button
              type="button"
              onClick={() => setSelectedWeekStart(currentWeekStart)}
              className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer transition-colors"
            >
              This Week
            </button>
          )}

          <div
            role="group"
            aria-label="Select week"
            className="inline-flex items-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] divide-x divide-[#D6CEBE] dark:divide-[#3A342E]"
          >
            <button
              type="button"
              onClick={() => setSelectedWeekStart((wk) => shiftWeekIso(wk, -1))}
              aria-label="Previous week"
              className="h-[32px] w-[32px] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2.5 text-xs font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] select-none">
              {summary.shortLabel}
            </span>
            <button
              type="button"
              onClick={() => canGoNext && setSelectedWeekStart((wk) => shiftWeekIso(wk, 1))}
              disabled={!canGoNext}
              aria-label="Next week"
              className="h-[32px] w-[32px] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {summary.hasAnyData && (
            confirmReset ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetConfirm}
                  className="h-[32px] px-2.5 rounded bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium cursor-pointer transition-colors"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="h-[32px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-xs text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                aria-label="Reset reading statistics"
                className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-xs text-[#57534E] dark:text-[#B8B0A4] hover:text-[#9A3412] dark:hover:text-[#FDBA74] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )
          )}
        </div>
      </div>

      {!summary.hasAnyData ? (
        <div className="px-4 sm:px-5 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#F6F2EA]/60 dark:bg-[#1B1815]">
          <div className="max-w-xl">
            <p className="text-sm font-medium text-[#1C1917] dark:text-[#F5F2EB]">
              No reading activity recorded yet
            </p>
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1 leading-relaxed">
              Your weekly hours read, pages translated, and average audiobook listening speed appear here automatically as you read books, translate pages, or listen with narration.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasReadableBook && (
              <button
                type="button"
                onClick={onOpenReader}
                className="h-[36px] px-3.5 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
              >
                Open Reader
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWorldBooks}
              className="h-[36px] px-3.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] whitespace-nowrap cursor-pointer transition-colors"
            >
              Browse World Books
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 3-Column Weekly KPI Strip (single elevation, hairline dividers) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E5DEC9] dark:divide-[#3A342E]">
            <div className="px-4 sm:px-5 py-4">
              <div className="text-[11px] uppercase tracking-wider font-medium text-[#57534E] dark:text-[#B8B0A4]">
                Hours Read
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] tabular-nums">
                  {summary.hoursRead.toFixed(1)}
                </span>
                <span className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                  hrs / week
                </span>
              </div>
              <div className="mt-1.5 text-xs text-[#57534E] dark:text-[#B8B0A4] tabular-nums">
                {formatDurationSubtext(summary.readingSeconds, 'active')} ·{' '}
                <span
                  className={
                    summary.deltas.hoursDelta !== null && summary.deltas.hoursDelta > 0
                      ? 'text-[#9A3412] dark:text-[#FDBA74] font-medium'
                      : ''
                  }
                >
                  {formatHoursDelta(summary.deltas.hoursDelta)}
                </span>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-4">
              <div className="text-[11px] uppercase tracking-wider font-medium text-[#57534E] dark:text-[#B8B0A4]">
                Pages Translated
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] tabular-nums">
                  {summary.pagesTranslated.toLocaleString()}
                </span>
                <span className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                  {summary.pagesTranslated === 1 ? 'page' : 'pages'} / week
                </span>
              </div>
              <div className="mt-1.5 text-xs text-[#57534E] dark:text-[#B8B0A4] tabular-nums">
                Unique pages &amp; sections ·{' '}
                <span
                  className={
                    summary.deltas.pagesDelta !== null && summary.deltas.pagesDelta > 0
                      ? 'text-[#9A3412] dark:text-[#FDBA74] font-medium'
                      : ''
                  }
                >
                  {formatPagesDelta(summary.deltas.pagesDelta)}
                </span>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-4">
              <div className="text-[11px] uppercase tracking-wider font-medium text-[#57534E] dark:text-[#B8B0A4]">
                Avg Listening Speed
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] tabular-nums">
                  {summary.averageListeningSpeed !== null
                    ? `${summary.averageListeningSpeed.toFixed(2)}×`
                    : '—'}
                </span>
                <span className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                  narration pace
                </span>
              </div>
              <div className="mt-1.5 text-xs text-[#57534E] dark:text-[#B8B0A4] tabular-nums">
                {formatDurationSubtext(summary.listeningSeconds, 'narrated')} ·{' '}
                <span
                  className={
                    summary.deltas.speedDelta !== null && summary.deltas.speedDelta > 0
                      ? 'text-[#9A3412] dark:text-[#FDBA74] font-medium'
                      : ''
                  }
                >
                  {formatSpeedDelta(summary.deltas.speedDelta, summary.averageListeningSpeed !== null)}
                </span>
              </div>
            </div>
          </div>

          {/* 6-Week Trend Chart */}
          <div className="px-4 sm:px-5 py-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                6-Week Trend · Click a bar to inspect that week
              </div>

              <div
                role="tablist"
                aria-label="Weekly trend metric"
                className="inline-flex items-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5 self-start sm:self-auto"
              >
                {(
                  [
                    { id: 'hours', label: 'Hours Read' },
                    { id: 'pages', label: 'Pages Translated' },
                    { id: 'speed', label: 'Listening Speed' },
                  ] as const
                ).map((tab) => {
                  const active = activeMetric === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveMetric(tab.id)}
                      className={`h-[28px] px-2.5 rounded-sm text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#FBF9F5] dark:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs'
                          : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-stretch gap-3 pt-1">
              {/* Y-axis scale labels */}
              <div className="w-10 shrink-0 flex flex-col justify-between text-right text-[11px] font-mono tabular-nums text-[#78716C] dark:text-[#A8A095] pb-6">
                <span>{chartStats.maxLabel}</span>
                <span>{chartStats.midLabel}</span>
                <span>0</span>
              </div>

              {/* Plot Area */}
              <div className="flex-1 min-w-0">
                <div className="relative h-[112px] border-b border-[#D6CEBE] dark:border-[#3A342E] flex items-end gap-2 sm:gap-3">
                  {/* Horizontal reference hairlines */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-x-0 top-0 border-t border-dashed border-[#E5DEC9] dark:border-[#2F2A25] pointer-events-none"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-x-0 top-1/2 border-t border-dashed border-[#E5DEC9] dark:border-[#2F2A25] pointer-events-none"
                  />

                  {series.map((pt, idx) => {
                    const value = chartStats.values[idx];
                    const pct =
                      value > 0
                        ? Math.max(6, Math.min(100, (value / chartStats.axisMax) * 100))
                        : 0;
                    const isSelected = pt.weekStart === selectedWeekStart;
                    const displayValue = chartStats.formatPointValue(pt);

                    return (
                      <button
                        key={pt.weekStart}
                        type="button"
                        onClick={() => setSelectedWeekStart(pt.weekStart)}
                        title={`${pt.rangeLabel}: ${displayValue}`}
                        aria-label={`${pt.rangeLabel}: ${displayValue}`}
                        className="group relative flex-1 h-full flex flex-col justify-end items-center cursor-pointer focus:outline-none"
                      >
                        <span className="text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4] mb-1 opacity-85 group-hover:opacity-100 truncate max-w-full">
                          {value > 0 ? displayValue.replace(' hrs', 'h').replace(' pages', '').replace(' page', '') : ''}
                        </span>
                        <div
                          className={`w-full max-w-[44px] rounded-t-sm transition-all duration-200 ${
                            value <= 0
                              ? 'h-[2px] bg-[#E5DEC9] dark:bg-[#3A342E]'
                              : isSelected
                              ? 'bg-[#9A3412] dark:bg-[#EA580C]'
                              : 'bg-[#C8BEA8] dark:bg-[#57534E] group-hover:bg-[#9A3412]/70 dark:group-hover:bg-[#EA580C]/70'
                          }`}
                          style={value > 0 ? { height: `${pct}%` } : undefined}
                        />
                      </button>
                    );
                  })}
                </div>

                {/* X-axis week labels */}
                <div className="grid grid-cols-6 gap-2 sm:gap-3 pt-1.5">
                  {series.map((pt) => {
                    const isSelected = pt.weekStart === selectedWeekStart;
                    return (
                      <button
                        key={`label-${pt.weekStart}`}
                        type="button"
                        onClick={() => setSelectedWeekStart(pt.weekStart)}
                        className={`text-center text-[11px] font-mono tabular-nums truncate cursor-pointer ${
                          isSelected
                            ? 'font-semibold text-[#9A3412] dark:text-[#FDBA74]'
                            : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                        }`}
                      >
                        {pt.isCurrentWeek ? 'Current' : pt.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
