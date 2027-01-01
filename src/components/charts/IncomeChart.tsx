'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useReducedMotion } from 'framer-motion';
import { BarChart3 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { WidgetState } from '@/components/dashboard/StatCard';
import { MONTH_LABELS_LONG } from '@/constants/config';
import { t } from '@/constants/translations';
import { cn, formatPKR } from '@/lib/utils';
import type { MonthlyProfit } from '@/types/expense';

/* ============================================================================
   SHARED CHART PARTS
   The other three chart files import these. Charts live inside dark dashboard cards,
   so they use the fixed brand colours instead of the light/dark theme tokens.
   ============================================================================ */

export const CHART_COLORS = {
  lime: '#FF1F3D',
  white: '#FFFFFF',
  muted: '#8D8D87',
  grid: '#474743',
  ink: '#0C1010',
} as const;

/** False when the user asks for reduced motion, so charts draw instantly. */
export function useChartAnimation(): boolean {
  const reduceMotion = useReducedMotion();
  return !reduceMotion;
}

/** Short number for axes and the donut centre: 1500 -> "1.5k", 2400000 -> "2.4M". */
export function formatCompactNumber(value: number, decimals = 1): string {
  const factor = 10 ** decimals;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const trim = (n: number): string => String(Math.round(n * factor) / factor);
  if (abs >= 1_000_000) return `${sign}${trim(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${sign}${trim(abs / 1_000)}k`;
  return `${sign}${Math.round(abs)}`;
}

/**
 * Plot height as CSS variables, so a chart can be a little shorter on phones without any JavaScript
 * (no hydration mismatch). `--chart-h` is the normal height, `--chart-h-sm` the one below the sm breakpoint.
 */
function chartHeightStyle(height: number, compactHeight?: number): CSSProperties {
  return {
    '--chart-h': `${height}px`,
    '--chart-h-sm': `${compactHeight ?? height}px`,
  } as CSSProperties;
}

const CHART_HEIGHT_CLASS = 'h-[var(--chart-h-sm)] sm:h-[var(--chart-h)]';

export interface ChartShellProps {
  /** Accessible name of the chart, normally the card title. */
  label: string;
  /** One sentence with the main numbers, read by screen readers. */
  summary?: string;
  /** Height of the plot area in pixels. */
  height: number;
  /** Optional smaller height for screens narrower than 640 px. Defaults to `height`. */
  compactHeight?: number;
  loading?: boolean;
  /** Error message. Shows the error state instead of the chart. */
  error?: string | null;
  onRetry?: () => void;
  /** Shows the friendly empty state instead of the chart. */
  isEmpty?: boolean;
  emptyIcon?: ReactNode;
  /** Shown above the plot, for example the colour legend. */
  legend?: ReactNode;
  /** Shown below the plot. */
  footer?: ReactNode;
  /** Absolute layer on top of the plot, for example the donut centre text. */
  overlay?: ReactNode;
  className?: string;
  /** A single Recharts chart element. */
  children: ReactNode;
}

/** Wraps a chart with the loading, error and empty states so all four charts behave the same. */
export function ChartShell({
  label,
  summary,
  height,
  compactHeight,
  loading = false,
  error = null,
  onRetry,
  isEmpty = false,
  emptyIcon,
  legend,
  footer,
  overlay,
  className,
  children,
}: ChartShellProps) {
  const heightStyle = chartHeightStyle(height, compactHeight);

  if (loading) {
    return (
      <div
        role="status"
        aria-label={t('states.loading')}
        className={cn('skeleton w-full', CHART_HEIGHT_CLASS, className)}
        style={heightStyle}
      />
    );
  }

  if (error) {
    return (
      <div className={cn('flex w-full items-center', className)} style={{ minHeight: compactHeight ?? height }}>
        <div className="w-full">
          <WidgetState tone="error" title={t('states.error')} text={error} onRetry={onRetry} />
        </div>
      </div>
    );
  }

  if (isEmpty) {
    return (
      <div
        role="status"
        className={cn(
          'flex w-full flex-col items-center justify-center gap-3 rounded-2xl bg-tile px-4 text-center',
          CHART_HEIGHT_CLASS,
          className,
        )}
        style={heightStyle}
      >
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-full bg-accent/15 text-accent"
        >
          {emptyIcon ?? <BarChart3 className="size-6" />}
        </span>
        <p className="font-semibold">{t('states.empty')}</p>
        <p className="max-w-xs text-sm text-muted">{t('states.emptyHint')}</p>
      </div>
    );
  }

  return (
    <div role="group" aria-label={label} className={cn('flex w-full min-w-0 flex-col gap-4', className)}>
      {summary && <p className="sr-only">{summary}</p>}
      {legend}
      <div className={cn('relative w-full min-w-0', CHART_HEIGHT_CLASS)} style={heightStyle}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height }}>
          {children}
        </ResponsiveContainer>
        {overlay}
      </div>
      {footer}
    </div>
  );
}

export interface ChartLegendItem {
  color: string;
  label: string;
}

/** Row of colour dots with names, shown above the plot. */
export function ChartLegend({ items }: { items: readonly ChartLegendItem[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: item.color }} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export interface ChartTooltipRow {
  label: string;
  value: string;
  color?: string;
  /** "danger" colours the value red, for example a negative profit. */
  tone?: 'default' | 'danger';
}

/** Dark rounded tooltip used by all four charts. */
export function ChartTooltipCard({
  title,
  rows,
  note,
}: {
  title: string;
  rows: readonly ChartTooltipRow[];
  note?: string;
}) {
  return (
    <div className="min-w-44 rounded-2xl border border-white/10 bg-near-black/95 px-4 py-3 text-sm text-white shadow-xl backdrop-blur">
      <p className="mb-2 font-semibold">{title}</p>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center justify-between gap-6">
            <span className="flex items-center gap-2 text-muted-gray">
              {row.color && (
                <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: row.color }} />
              )}
              {row.label}
            </span>
            <span className={cn('font-mono font-medium tabular', row.tone === 'danger' && 'text-danger')}>
              {row.value}
            </span>
          </li>
        ))}
      </ul>
      {note && <p className="mt-2 text-xs font-medium text-accent">{note}</p>}
    </div>
  );
}

/* ============================================================================
   INCOME VS EXPENSE CHART
   Lime income bars next to gray expense bars, one pair per period.
   ============================================================================ */

export interface IncomeChartPoint {
  /** Text under the bars, for example "Oct". */
  label: string;
  /** Longer text for the tooltip title, for example "October 2026". Defaults to label. */
  fullLabel?: string;
  /** Whole PKR. */
  income: number;
  /** Whole PKR. */
  expense: number;
}

export interface IncomeChartProps {
  data: readonly IncomeChartPoint[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Plot height in pixels. Default 300. */
  height?: number;
  className?: string;
}

/**
 * Turns monthly profit rows into chart points with English month names from config.
 * The second argument is ignored. It only exists so callers that still pass a language keep compiling
 * until they are migrated.
 */
export function incomeChartPointsFromMonths(
  months: readonly Pick<MonthlyProfit, 'year' | 'month' | 'income_total' | 'expense_total'>[],
  _legacyLang?: unknown,
): IncomeChartPoint[] {
  void _legacyLang;
  return months.map((entry) => {
    const full = MONTH_LABELS_LONG[entry.month - 1] ?? MONTH_LABELS_LONG[0];
    return {
      label: full.slice(0, 3),
      fullLabel: `${full} ${entry.year}`,
      income: entry.income_total,
      expense: entry.expense_total,
    };
  });
}

export function IncomeChart({ data, loading, error, onRetry, height = 300, className }: IncomeChartProps) {
  const animate = useChartAnimation();

  const totalIncome = data.reduce((sum, point) => sum + point.income, 0);
  const totalExpense = data.reduce((sum, point) => sum + point.expense, 0);
  const isEmpty = data.length === 0 || data.every((point) => point.income === 0 && point.expense === 0);

  const incomeLabel = t('dashboard.charts.income');
  const expenseLabel = t('dashboard.charts.expenses');

  const renderTooltip = ({ active, payload }: TooltipContentProps): ReactNode => {
    const point = payload?.[0]?.payload as IncomeChartPoint | undefined;
    if (!active || !point) return null;
    const net = point.income - point.expense;
    return (
      <ChartTooltipCard
        title={point.fullLabel ?? point.label}
        rows={[
          { label: incomeLabel, value: formatPKR(point.income), color: CHART_COLORS.lime },
          { label: expenseLabel, value: formatPKR(point.expense), color: CHART_COLORS.muted },
          { label: t('dashboard.stats.netProfit'), value: formatPKR(net), tone: net < 0 ? 'danger' : 'default' },
        ]}
      />
    );
  };

  return (
    <ChartShell
      label={t('dashboard.charts.incomeVsExpense')}
      summary={`${incomeLabel}: ${formatPKR(totalIncome)}. ${expenseLabel}: ${formatPKR(totalExpense)}.`}
      height={height}
      compactHeight={Math.round(height * 0.8)}
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={isEmpty}
      className={className}
      legend={
        <ChartLegend
          items={[
            { color: CHART_COLORS.lime, label: incomeLabel },
            { color: CHART_COLORS.muted, label: expenseLabel },
          ]}
        />
      }
    >
      <BarChart data={[...data]} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={4} barCategoryGap="24%">
        <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeOpacity={0.5} strokeDasharray="3 6" />
        <XAxis
          dataKey="label"
          axisLine={false}
          tickLine={false}
          tickMargin={10}
          tick={{ fill: CHART_COLORS.muted, fontSize: 12 }}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          width={44}
          allowDecimals={false}
          tickFormatter={(value: number) => formatCompactNumber(value)}
          tick={{ fill: CHART_COLORS.muted, fontSize: 12 }}
        />
        <Tooltip
          cursor={{ fill: 'rgba(255,255,255,0.05)', radius: 8 }}
          isAnimationActive={false}
          content={renderTooltip}
        />
        <Bar
          dataKey="income"
          name={incomeLabel}
          fill={CHART_COLORS.lime}
          radius={[8, 8, 0, 0]}
          maxBarSize={22}
          isAnimationActive={animate}
          animationDuration={900}
          animationEasing="ease-out"
        />
        <Bar
          dataKey="expense"
          name={expenseLabel}
          fill={CHART_COLORS.muted}
          radius={[8, 8, 0, 0]}
          maxBarSize={22}
          isAnimationActive={animate}
          animationDuration={900}
          animationBegin={120}
          animationEasing="ease-out"
        />
      </BarChart>
    </ChartShell>
  );
}
