'use client';

import { useId, type ReactNode } from 'react';
import { Activity } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import {
  CHART_COLORS,
  ChartShell,
  ChartTooltipCard,
  useChartAnimation,
} from '@/components/charts/IncomeChart';
import { t } from '@/constants/translations';
import { formatDate, karachiDateKey, todayKarachi } from '@/lib/utils';
import type { DailyAttendancePoint } from '@/types/attendance';

/* ============================================================================
   ATTENDANCE TREND CHART
   Area chart of daily visits for the last 7 or 30 days. Days without data count as 0.
   ============================================================================ */

export interface AttendanceChartProps {
  /** One row per day (total, gym and karate visits). Rows outside the chosen range are ignored. */
  data: readonly DailyAttendancePoint[];
  /** How many days to show, ending on endDate. Default 7. */
  range?: 7 | 30;
  /** Last day of the chart as "YYYY-MM-DD". Default is today in Asia/Karachi. */
  endDate?: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Plot height in pixels. Default 280. */
  height?: number;
  className?: string;
}

interface DayPoint {
  date: string;
  label: string;
  visits: number;
  gym: number;
  karate: number;
}

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

const dayMonthFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function toUtcDate(key: string, offsetDays = 0): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + offsetDays));
}

export function AttendanceChart({
  data,
  range = 7,
  endDate,
  loading,
  error,
  onRetry,
  height = 280,
  className,
}: AttendanceChartProps) {
  const animate = useChartAnimation();
  const gradientId = `attendance-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const lastDay = endDate ?? todayKarachi();

  const byDate = new Map<string, DailyAttendancePoint>();
  for (const point of data) {
    const key = karachiDateKey(point.date);
    if (key) byDate.set(key, point);
  }

  const days: DayPoint[] = [];
  for (let offset = range - 1; offset >= 0; offset -= 1) {
    const date = toUtcDate(lastDay, -offset);
    const key = date.toISOString().slice(0, 10);
    const found = byDate.get(key);
    const weekday = WEEKDAY_KEYS[date.getUTCDay()] ?? 'sun';
    days.push({
      date: key,
      label: range === 7 ? t(`weekdays.${weekday}`) : dayMonthFormat.format(date),
      visits: found?.total ?? 0,
      gym: found?.gym ?? 0,
      karate: found?.karate ?? 0,
    });
  }

  const totalVisits = days.reduce((sum, day) => sum + day.visits, 0);
  const visitsLabel = t('dashboard.charts.visits');

  const renderTooltip = ({ active, payload }: TooltipContentProps): ReactNode => {
    const day = payload?.[0]?.payload as DayPoint | undefined;
    if (!active || !day) return null;
    return (
      <ChartTooltipCard
        title={formatDate(day.date, 'long')}
        rows={[
          { label: visitsLabel, value: String(day.visits), color: CHART_COLORS.lime },
          { label: t('terms.gym'), value: String(day.gym) },
          { label: t('terms.karate'), value: String(day.karate) },
        ]}
      />
    );
  };

  return (
    <ChartShell
      label={t('dashboard.charts.dailyAttendance')}
      summary={`${visitsLabel}: ${totalVisits}.`}
      height={height}
      compactHeight={Math.round(height * 0.8)}
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={totalVisits === 0}
      emptyIcon={<Activity className="size-6" />}
      className={className}
    >
      <AreaChart data={days} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_COLORS.lime} stopOpacity={0.4} />
            <stop offset="100%" stopColor={CHART_COLORS.lime} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeOpacity={0.5} strokeDasharray="3 6" />
        <XAxis
          dataKey="label"
          padding={{ left: 16, right: 16 }}
          interval={range === 30 ? 4 : 0}
          axisLine={false}
          tickLine={false}
          tickMargin={10}
          tick={{ fill: CHART_COLORS.muted, fontSize: 12 }}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          width={36}
          allowDecimals={false}
          domain={[0, (max: number) => Math.max(4, max)]}
          tick={{ fill: CHART_COLORS.muted, fontSize: 12 }}
        />
        <Tooltip
          cursor={{ stroke: CHART_COLORS.grid, strokeDasharray: '4 4' }}
          isAnimationActive={false}
          content={renderTooltip}
        />
        <Area
          type="monotone"
          dataKey="visits"
          name={visitsLabel}
          stroke={CHART_COLORS.lime}
          strokeWidth={2.5}
          strokeLinecap="round"
          fill={`url(#${gradientId})`}
          dot={false}
          activeDot={{ r: 5, fill: CHART_COLORS.lime, stroke: CHART_COLORS.ink, strokeWidth: 2 }}
          isAnimationActive={animate}
          animationDuration={1400}
          animationEasing="ease-out"
        />
      </AreaChart>
    </ChartShell>
  );
}
