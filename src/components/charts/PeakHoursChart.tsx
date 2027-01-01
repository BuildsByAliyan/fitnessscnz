'use client';

import type { ReactNode } from 'react';
import { Clock } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import {
  CHART_COLORS,
  ChartShell,
  ChartTooltipCard,
  useChartAnimation,
} from '@/components/charts/IncomeChart';
import { GYM_HOURS_TEXT } from '@/constants/config';
import { t } from '@/constants/translations';
import type { PeakHourPoint } from '@/types/attendance';

/* ============================================================================
   PEAK HOURS CHART
   One bar per gym hour (Asia/Karachi): the morning block 6 AM - 10 AM, a small gap, then the evening
   block 4 PM - 1 AM (hours 16 to 23, then 0 and 1, so the after-midnight hours are never dropped).
   The closed hours 10 AM - 4 PM are not drawn. The busiest hour is lime, the rest gray.
   `data` is counted by the CHECK-IN hour in Karachi time (the caller groups the visits).
   ============================================================================ */

export interface PeakHoursChartProps {
  /** Visits per check-in hour (`count`, hour 0-23 Karachi time). Missing hours count as 0. */
  data: readonly PeakHourPoint[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Plot height in pixels. Default 260. */
  height?: number;
  className?: string;
}

interface HourBar {
  /** 0-23, or -1 for the empty spacer between the two blocks. */
  hour: number;
  /** Axis text, only filled for some hours so labels never touch. */
  tick: string;
  /** Visits of every hour except the busiest one. */
  base: number;
  /** Visits of the busiest hour only. */
  peak: number;
  visits: number;
}

/** Hours drawn on the chart, in display order: 6-9 AM, then 4 PM to the late evening, then midnight and 1 AM. */
const MORNING_HOURS: readonly number[] = [6, 7, 8, 9];
const EVENING_HOURS: readonly number[] = [16, 17, 18, 19, 20, 21, 22, 23, 0, 1];
const SHOWN_HOURS: readonly number[] = [...MORNING_HOURS, ...EVENING_HOURS];
/** Hours that get an axis label. Every bar still has its own tooltip. */
const LABELLED_HOURS: ReadonlySet<number> = new Set([6, 8, 16, 18, 20, 22, 0]);

/** 0 -> "12 AM", 13 -> "1 PM". */
function hourLabel(hour: number): string {
  const normalised = ((hour % 24) + 24) % 24;
  const suffix = normalised >= 12 ? 'PM' : 'AM';
  const hour12 = normalised % 12 === 0 ? 12 : normalised % 12;
  return `${hour12} ${suffix}`;
}

function hourRange(hour: number): string {
  return `${hourLabel(hour)} - ${hourLabel(hour + 1)}`;
}

/** Builds the gym-hour bars and finds the busiest hour (the first one in display order wins a tie). */
function buildHourBars(data: readonly PeakHourPoint[]): {
  bars: HourBar[];
  peakHour: number | null;
  outsideVisits: number;
} {
  const visitsByHour = new Array<number>(24).fill(0);
  for (const point of data) {
    if (Number.isInteger(point.hour) && point.hour >= 0 && point.hour <= 23) {
      visitsByHour[point.hour] = (visitsByHour[point.hour] ?? 0) + Math.max(0, point.count);
    }
  }

  const visitsOf = (hour: number): number => visitsByHour[hour] ?? 0;
  const maxVisits = Math.max(...SHOWN_HOURS.map(visitsOf));
  const peakHour = maxVisits > 0 ? (SHOWN_HOURS.find((hour) => visitsOf(hour) === maxVisits) ?? null) : null;

  // Visits at closed hours (only possible with a manual entry) are not drawn, but they are reported below the chart.
  const shown = new Set<number>(SHOWN_HOURS);
  const outsideVisits = visitsByHour.reduce((sum, visits, hour) => (shown.has(hour) ? sum : sum + visits), 0);

  const toBar = (hour: number): HourBar => {
    const visits = visitsOf(hour);
    return {
      hour,
      tick: LABELLED_HOURS.has(hour) ? hourLabel(hour) : '',
      base: hour === peakHour ? 0 : visits,
      peak: hour === peakHour ? visits : 0,
      visits,
    };
  };

  const spacer: HourBar = { hour: -1, tick: '', base: 0, peak: 0, visits: 0 };
  const bars = [...MORNING_HOURS.map(toBar), spacer, ...EVENING_HOURS.map(toBar)];

  return { bars, peakHour, outsideVisits };
}

export function PeakHoursChart({ data, loading, error, onRetry, height = 260, className }: PeakHoursChartProps) {
  const animate = useChartAnimation();

  const { bars, peakHour, outsideVisits } = buildHourBars(data);
  const peakVisits = peakHour === null ? 0 : (bars.find((bar) => bar.hour === peakHour)?.visits ?? 0);
  const visitsLabel = t('dashboard.charts.visits');

  const renderTooltip = ({ active, payload }: TooltipContentProps): ReactNode => {
    const bar = payload?.[0]?.payload as HourBar | undefined;
    if (!active || !bar || bar.hour < 0) return null;
    return (
      <ChartTooltipCard
        title={hourRange(bar.hour)}
        rows={[
          {
            label: visitsLabel,
            value: String(bar.visits),
            color: bar.hour === peakHour ? CHART_COLORS.lime : CHART_COLORS.muted,
          },
        ]}
      />
    );
  };

  return (
    <ChartShell
      label={t('dashboard.charts.peakHours')}
      summary={peakHour === null ? undefined : `${hourRange(peakHour)}: ${peakVisits} ${visitsLabel}.`}
      height={height}
      compactHeight={Math.round(height * 0.85)}
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={peakHour === null}
      emptyIcon={<Clock className="size-6" />}
      className={className}
      footer={
        <p className="text-xs text-muted">
          {GYM_HOURS_TEXT}
          {outsideVisits > 0 ? ` · ${outsideVisits} ${visitsLabel.toLowerCase()} outside these hours (manual entries)` : ''}
        </p>
      }
      legend={
        peakHour === null ? null : (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span aria-hidden="true" className="size-3 rounded-full bg-lime" />
            <span className="font-semibold tabular">
              {hourRange(peakHour)}
            </span>
            <span className="text-muted">
              {peakVisits} {visitsLabel}
            </span>
          </p>
        )
      }
    >
      <BarChart data={bars} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="12%">
        <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeOpacity={0.5} strokeDasharray="3 6" />
        <XAxis
          dataKey="tick"
          interval={0}
          axisLine={false}
          tickLine={false}
          tickMargin={10}
          tick={{ fill: CHART_COLORS.muted, fontSize: 11 }}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          width={32}
          allowDecimals={false}
          tick={{ fill: CHART_COLORS.muted, fontSize: 12 }}
        />
        <Tooltip
          cursor={{ fill: 'rgba(255,255,255,0.05)', radius: 6 }}
          isAnimationActive={false}
          content={renderTooltip}
        />
        <Bar
          dataKey="base"
          stackId="visits"
          fill={CHART_COLORS.grid}
          radius={[6, 6, 0, 0]}
          isAnimationActive={animate}
          animationDuration={900}
          animationEasing="ease-out"
        />
        <Bar
          dataKey="peak"
          stackId="visits"
          fill={CHART_COLORS.lime}
          radius={[6, 6, 0, 0]}
          isAnimationActive={animate}
          animationDuration={900}
          animationEasing="ease-out"
        />
      </BarChart>
    </ChartShell>
  );
}
