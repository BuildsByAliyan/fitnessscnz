'use client';

import type { ReactNode } from 'react';
import { PieChart as PieChartIcon } from 'lucide-react';
import { Pie, PieChart, Tooltip, type TooltipContentProps } from 'recharts';
import {
  CHART_COLORS,
  ChartShell,
  ChartTooltipCard,
  formatCompactNumber,
  useChartAnimation,
} from '@/components/charts/IncomeChart';
import { t } from '@/constants/translations';
import { cn, formatPKR } from '@/lib/utils';

/* ============================================================================
   GYM VS KARATE PROFIT (DONUT)
   Lime segment for Gym, white segment for Karate, total in the centre, legend below.
   A section with a loss (zero or negative profit) gets no segment but still shows in the legend.
   ============================================================================ */

export interface GymVsKarateChartProps {
  /** Gym profit in whole PKR. */
  gym: number;
  /** Karate profit in whole PKR. */
  karate: number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Height of the donut area in pixels. Default 220. */
  height?: number;
  className?: string;
}

interface Segment {
  key: 'gym' | 'karate';
  name: string;
  /** Size of the segment. Never negative. */
  value: number;
  /** Real profit, may be negative. */
  amount: number;
  fill: string;
}

export function GymVsKarateChart({ gym, karate, loading, error, onRetry, height = 220, className }: GymVsKarateChartProps) {
  const animate = useChartAnimation();

  const segments: Segment[] = [
    { key: 'gym', name: t('terms.gym'), value: Math.max(0, gym), amount: gym, fill: CHART_COLORS.lime },
    { key: 'karate', name: t('terms.karate'), value: Math.max(0, karate), amount: karate, fill: CHART_COLORS.white },
  ];

  const total = gym + karate;
  const positiveTotal = segments.reduce((sum, segment) => sum + segment.value, 0);
  const drawn = segments.filter((segment) => segment.value > 0);

  const percentOf = (segment: Segment): number =>
    positiveTotal > 0 ? Math.round((segment.value / positiveTotal) * 100) : 0;

  const renderTooltip = ({ active, payload }: TooltipContentProps): ReactNode => {
    const segment = payload?.[0]?.payload as Segment | undefined;
    if (!active || !segment) return null;
    return (
      <ChartTooltipCard
        title={segment.name}
        rows={[{ label: t('dashboard.stats.netProfit'), value: formatPKR(segment.amount), color: segment.fill }]}
        note={`${percentOf(segment)}%`}
      />
    );
  };

  return (
    <ChartShell
      label={t('dashboard.charts.gymVsKarate')}
      summary={segments.map((segment) => `${segment.name}: ${formatPKR(segment.amount)}`).join('. ') + '.'}
      height={height}
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={positiveTotal === 0 && gym === 0 && karate === 0}
      emptyIcon={<PieChartIcon className="size-6" />}
      className={className}
      overlay={
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
          <span className="text-xs font-medium uppercase tracking-wide text-muted">{t('terms.total')}</span>
          <span className={cn('font-mono text-xl font-semibold tabular sm:text-2xl', total < 0 && 'text-danger')}>
            {total < 0 ? '-' : ''}Rs {formatCompactNumber(Math.abs(total), 2)}
          </span>
        </div>
      }
      footer={
        <ul className="grid gap-2 sm:grid-cols-2">
          {segments.map((segment) => (
            <li key={segment.key} className="flex items-center justify-between gap-3 rounded-2xl bg-tile px-4 py-3">
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="size-3 shrink-0 rounded-full"
                  style={{ backgroundColor: segment.fill }}
                />
                <span className="truncate text-sm font-medium">{segment.name}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className={cn('font-mono text-sm font-semibold tabular', segment.amount < 0 && 'text-danger')}>
                  {formatPKR(segment.amount)}
                </span>
                {segment.value > 0 && (
                  <span className="text-xs text-muted tabular">
                    {percentOf(segment)}%
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      }
    >
      <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
        <Tooltip isAnimationActive={false} content={renderTooltip} />
        <Pie
          data={drawn}
          dataKey="value"
          nameKey="name"
          innerRadius="70%"
          outerRadius="100%"
          paddingAngle={drawn.length > 1 ? 4 : 0}
          cornerRadius={drawn.length > 1 ? 10 : 0}
          startAngle={90}
          endAngle={-270}
          stroke="none"
          isAnimationActive={animate}
          animationDuration={1000}
          animationEasing="ease-out"
        />
      </PieChart>
    </ChartShell>
  );
}
