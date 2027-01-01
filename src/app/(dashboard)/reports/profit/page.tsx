'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, FileSpreadsheet, FileText, Lock, Minus, Trophy, TrendingUp, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { GymVsKarateChart } from '@/components/charts/GymVsKarateChart';
import { IncomeChart, incomeChartPointsFromMonths } from '@/components/charts/IncomeChart';
import { StatCard, WidgetCard } from '@/components/dashboard/StatCard';
import { Button } from '@/components/ui/Button';
import { Select, type SelectOption } from '@/components/ui/Input';
import { MONTH_LABELS_LONG } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, formatPKR, todayKarachi } from '@/lib/utils';
import type { MonthlyProfit } from '@/types/expense';

/*
 * Profit report (owner only): income, expenses and profit of every month of a year, the Gym vs Karate split of a
 * chosen month, a comparison with the month before, and PDF / Excel exports.
 * Income counts in the month a payment was received; expenses count in the month they were paid.
 */

const YEARS_BACK = 5;

const NUMBER_KEYS = [
  'income_gym',
  'income_karate',
  'income_total',
  'expense_gym',
  'expense_karate',
  'expense_general',
  'expense_total',
  'profit_gym',
  'profit_karate',
  'net_profit',
] as const;

/* ------------------------------ Helpers ------------------------------ */

function emptyMonth(year: number, month: number): MonthlyProfit {
  return {
    year,
    month,
    income_gym: 0,
    income_karate: 0,
    income_total: 0,
    expense_gym: 0,
    expense_karate: 0,
    expense_general: 0,
    expense_total: 0,
    profit_gym: 0,
    profit_karate: 0,
    net_profit: 0,
  };
}

function hasActivity(row: MonthlyProfit): boolean {
  return NUMBER_KEYS.some((key) => row[key] !== 0);
}

/** Spreadsheet programs run text that starts with = + - @ as a formula, so such text gets a leading quote. Plain numbers are left alone. */
function csvCell(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv(year: number, months: readonly MonthlyProfit[]): string {
  const header = [
    'Month',
    'Gym income',
    'Karate income',
    'Total income',
    'Gym expenses',
    'Karate expenses',
    'General expenses',
    'Total expenses',
    'Gym profit',
    'Karate profit',
    'Net profit',
  ];
  const lines = months.map((row) =>
    [
      `${MONTH_LABELS_LONG[row.month - 1] ?? row.month} ${year}`,
      row.income_gym,
      row.income_karate,
      row.income_total,
      row.expense_gym,
      row.expense_karate,
      row.expense_general,
      row.expense_total,
      row.profit_gym,
      row.profit_karate,
      row.net_profit,
    ]
      .map(csvCell)
      .join(','),
  );
  const totals = NUMBER_KEYS.map((key) => months.reduce((sum, row) => sum + row[key], 0));
  lines.push([`Total ${year}`, ...totals].map(csvCell).join(','));
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  window.document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Change of a money figure against the month before. `good` says if a rise is good news (false for expenses). */
function describeChange(current: number, previous: number, goodWhenUp: boolean): { text: string; tone: 'good' | 'bad' | 'flat' } {
  if (current === previous) return { text: 'No change', tone: 'flat' };
  const up = current > previous;
  const tone = up === goodWhenUp ? 'good' : 'bad';
  if (previous === 0) return { text: up ? 'New this month' : 'Down', tone };
  const percent = Math.round((Math.abs(current - previous) / Math.abs(previous)) * 100);
  return { text: `${up ? '+' : '-'}${percent}%`, tone };
}

function netTone(value: number): string {
  return value < 0 ? 'text-danger' : 'text-accent';
}

/* ------------------------------ Comparison ------------------------------ */

function CompareRow({ label, current, previous, goodWhenUp, strong = false }: { label: string; current: number; previous: number; goodWhenUp: boolean; strong?: boolean }) {
  const change = describeChange(current, previous, goodWhenUp);
  const Icon = change.tone === 'flat' ? Minus : current > previous ? ArrowUpRight : ArrowDownRight;

  return (
    <li className={cn('grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 rounded-2xl bg-tile p-4 sm:grid-cols-[1fr_auto_auto]', strong && 'border border-accent/40')}>
      <span className="font-semibold">{label}</span>
      <span className={cn('font-mono text-lg font-semibold tabular sm:text-xl', strong && netTone(current))}>{formatPKR(current)}</span>
      <span
        className={cn(
          'col-span-2 inline-flex items-center gap-1 text-sm font-medium sm:col-span-1 sm:w-36 sm:justify-end',
          change.tone === 'good' && 'text-accent',
          change.tone === 'bad' && 'text-danger',
          change.tone === 'flat' && 'text-muted',
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
        {change.text}
        <span className="font-mono text-[13px] font-normal tabular-nums text-muted">· was {formatPKR(previous)}</span>
      </span>
    </li>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function ProfitReportPage() {
  const { profile, role, gym, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const isOwner = role === 'owner';

  const today = todayKarachi();
  const [todayYear, todayMonth] = today.split('-').map(Number) as [number, number];

  const [year, setYear] = useState<number>(todayYear);
  const [focus, setFocus] = useState<number>(todayMonth);
  const [rows, setRows] = useState<MonthlyProfit[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'csv' | null>(null);

  const requestRef = useRef<number>(0);

  const yearOptions = useMemo<SelectOption[]>(
    () => Array.from({ length: YEARS_BACK }, (_, index) => ({ value: String(todayYear - index), label: String(todayYear - index) })),
    [todayYear],
  );

  const load = useCallback(async (): Promise<void> => {
    if (!gymId || !isOwner) return;
    const requestId = ++requestRef.current;
    setLoading(true);

    // The year before is loaded too, so January can be compared with December.
    const { data, error: queryError } = await createClient()
      .from('v_monthly_profit')
      .select('*')
      .eq('gym_id', gymId)
      .gte('year', year - 1)
      .lte('year', year);

    if (requestId !== requestRef.current) return;
    if (queryError) {
      setError('Could not load the profit report. Check your connection and try again.');
    } else {
      setRows((data ?? []) as MonthlyProfit[]);
      setError(null);
    }
    setLoading(false);
  }, [gymId, isOwner, year]);

  useEffect(() => {
    void load();
  }, [load]);

  function chooseYear(next: number): void {
    setYear(next);
    setFocus(next === todayYear ? todayMonth : 12);
  }

  /** The twelve months of the chosen year, empty months included. */
  const months = useMemo<MonthlyProfit[]>(() => {
    const byKey = new Map(rows.map((row) => [`${row.year}-${row.month}`, row] as const));
    return Array.from({ length: 12 }, (_, index) => byKey.get(`${year}-${index + 1}`) ?? emptyMonth(year, index + 1));
  }, [rows, year]);

  const previousOf = useCallback(
    (month: number): MonthlyProfit => {
      const byKey = new Map(rows.map((row) => [`${row.year}-${row.month}`, row] as const));
      return month === 1 ? (byKey.get(`${year - 1}-12`) ?? emptyMonth(year - 1, 12)) : (byKey.get(`${year}-${month - 1}`) ?? emptyMonth(year, month - 1));
    },
    [rows, year],
  );

  const totals = useMemo(() => {
    const sum = (pick: (row: MonthlyProfit) => number): number => months.reduce((total, row) => total + pick(row), 0);
    const best = months.reduce<MonthlyProfit | null>((top, row) => (hasActivity(row) && (top === null || row.net_profit > top.net_profit) ? row : top), null);
    return { income: sum((row) => row.income_total), expenses: sum((row) => row.expense_total), net: sum((row) => row.net_profit), best };
  }, [months]);

  const focusRow = months[focus - 1] ?? emptyMonth(year, focus);
  const previousRow = previousOf(focus);
  const chartPoints = useMemo(() => incomeChartPointsFromMonths(months), [months]);
  const activeMonths = useMemo(() => months.filter(hasActivity), [months]);

  const isLoading = loading || authLoading || !gymId;
  const focusName = MONTH_LABELS_LONG[focus - 1] ?? '';
  const previousName = MONTH_LABELS_LONG[(focus + 10) % 12] ?? '';

  async function exportPdf(): Promise<void> {
    if (!gym || exporting) return;
    setExporting('pdf');
    try {
      const { buildProfitReportDocument, downloadPdf } = await import('@/lib/pdf');
      await downloadPdf((options) => buildProfitReportDocument({ gym, year, months: activeMonths }, options), `profit-report-${year}.pdf`);
    } catch {
      toast.error('Could not create the PDF. Please try again.');
    } finally {
      setExporting(null);
    }
  }

  function exportCsv(): void {
    setExporting('csv');
    try {
      saveBlob(new Blob([`\uFEFF${buildCsv(year, months)}`], { type: 'text/csv;charset=utf-8' }), `profit-report-${year}.csv`);
    } catch {
      toast.error('Could not create the file. Please try again.');
    } finally {
      setExporting(null);
    }
  }

  if (!authLoading && role && !isOwner) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-16 text-center">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
          <Lock className="size-7" />
        </span>
        <h1 className="text-2xl font-semibold tracking-display">The profit report is for the owner</h1>
        <p className="max-w-md text-muted">Money details are visible to the owner only.</p>
      </div>
    );
  }

  const exportDisabled = isLoading || Boolean(error) || activeMonths.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('nav.profitReport')}</h1>
          <p className="mt-2 max-w-2xl text-muted">Income comes from fees in the month they were paid. Expenses count in the month they were spent.</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Select label="Year" options={yearOptions} value={String(year)} onChange={(event) => chooseYear(Number(event.target.value))} containerClassName="sm:w-40" />
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<FileText className="size-4" aria-hidden="true" />}
              loading={exporting === 'pdf'}
              disabled={exportDisabled || !gym || exporting !== null}
              onClick={() => void exportPdf()}
            >
              {t('reports.exportPdf')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<FileSpreadsheet className="size-4" aria-hidden="true" />}
              loading={exporting === 'csv'}
              disabled={exportDisabled || exporting !== null}
              onClick={exportCsv}
            >
              Export Excel
            </Button>
          </div>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold text-danger">{error}</p>
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}

      <section aria-label={`Totals of ${year}`} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard index={0} label={`Income ${year}`} value={isLoading || error ? null : totals.income} format="pkr" icon={<Wallet className="size-5" aria-hidden="true" />} hint="Fees received" loading={isLoading} />
        <StatCard index={1} label={`Expenses ${year}`} value={isLoading || error ? null : totals.expenses} format="pkr" icon={<Wallet className="size-5" aria-hidden="true" />} hint="Everything spent" loading={isLoading} />
        <StatCard index={2} label="Net profit" value={isLoading || error ? null : totals.net} format="pkr" icon={<TrendingUp className="size-5" aria-hidden="true" />} highlight hint="Income minus expenses" loading={isLoading} />
        <StatCard
          index={3}
          label="Best month"
          value={isLoading || error || !totals.best ? null : totals.best.net_profit}
          format="pkr"
          icon={<Trophy className="size-5" aria-hidden="true" />}
          hint={totals.best ? `${MONTH_LABELS_LONG[totals.best.month - 1]} ${year}` : 'No data yet'}
          loading={isLoading}
        />
      </section>

      <section aria-labelledby="year-chart-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
        <div>
          <h2 id="year-chart-title" className="text-xl font-semibold tracking-display">
            Income and expenses in {year}
          </h2>
          <p className="mt-1 text-sm text-muted">Lime bars are income, gray bars are expenses.</p>
        </div>
        <IncomeChart data={chartPoints} loading={isLoading} error={error} onRetry={() => void load()} />
      </section>

      <section aria-labelledby="month-table-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
        <div>
          <h2 id="month-table-title" className="text-xl font-semibold tracking-display">
            Month by month
          </h2>
          <p className="mt-1 text-sm text-muted">Choose a month to compare it with the month before.</p>
        </div>

        {!isLoading && !error && activeMonths.length === 0 && (
          <p role="status" className="rounded-2xl bg-tile px-4 py-3 text-sm text-muted">
            No income or expenses are recorded for {year} yet. Fees and expenses appear here as soon as they are saved.
          </p>
        )}

        {isLoading ? (
          <div role="status" aria-label={t('states.loading')} className="skeleton h-96" />
        ) : (
          <div className="overflow-x-auto rounded-2xl">
            <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-sm">
              <caption className="sr-only">Income, expenses and profit of every month of {year}</caption>
              <thead>
                <tr className="text-start text-muted">
                  <th scope="col" className="px-4 py-3 text-start font-medium">Month</th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">Gym income</th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">Karate income</th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">Total income</th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">Expenses</th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">Net profit</th>
                </tr>
              </thead>
              <tbody>
                {months.map((row) => {
                  const selected = row.month === focus;
                  const future = year === todayYear && row.month > todayMonth;
                  return (
                    <tr key={row.month} className={cn(selected ? 'bg-tile' : 'hover:bg-tile/60', future && 'opacity-50')}>
                      <th scope="row" className="rounded-s-2xl px-4 py-3 text-start font-semibold">
                        <button suppressHydrationWarning
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setFocus(row.month)}
                          className={cn('rounded-md text-start underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', selected && 'text-accent')}
                        >
                          {MONTH_LABELS_LONG[row.month - 1]}
                        </button>
                      </th>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">{formatPKR(row.income_gym)}</td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">{formatPKR(row.income_karate)}</td>
                      <td className="px-4 py-3 text-end font-mono font-semibold tabular-nums">{formatPKR(row.income_total)}</td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">{formatPKR(row.expense_total)}</td>
                      <td className={cn('rounded-e-2xl px-4 py-3 text-end font-mono font-semibold tabular-nums', row.net_profit < 0 && 'text-danger')}>{formatPKR(row.net_profit)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <th scope="row" className="border-t border-border/40 px-4 py-3 text-start">Total {year}</th>
                  <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{formatPKR(months.reduce((sum, row) => sum + row.income_gym, 0))}</td>
                  <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{formatPKR(months.reduce((sum, row) => sum + row.income_karate, 0))}</td>
                  <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{formatPKR(totals.income)}</td>
                  <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{formatPKR(totals.expenses)}</td>
                  <td className={cn('border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums', totals.net < 0 ? 'text-danger' : 'text-accent')}>{formatPKR(totals.net)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-labelledby="compare-title" className="flex min-w-0 flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <div>
            <h2 id="compare-title" className="text-xl font-semibold tracking-display">
              {focusName} {year} compared with {previousName}
            </h2>
            <p className="mt-1 text-sm text-muted">Green means better than the month before, red means worse.</p>
          </div>
          {isLoading ? (
            <div role="status" aria-label={t('states.loading')} className="skeleton h-56" />
          ) : (
            <ul className="flex flex-col gap-3">
              <CompareRow label="Income" current={focusRow.income_total} previous={previousRow.income_total} goodWhenUp />
              <CompareRow label="Expenses" current={focusRow.expense_total} previous={previousRow.expense_total} goodWhenUp={false} />
              <CompareRow label="Net profit" current={focusRow.net_profit} previous={previousRow.net_profit} goodWhenUp strong />
            </ul>
          )}
        </section>

        <WidgetCard title={`Gym vs Karate, ${focusName}`}>
          <div className="flex flex-col gap-4">
            <GymVsKarateChart gym={focusRow.profit_gym} karate={focusRow.profit_karate} loading={isLoading} error={error} onRetry={() => void load()} />
            {!isLoading && !error && (
              <dl className="flex flex-col gap-2 text-sm">
                {[
                  { name: 'Gym', income: focusRow.income_gym, expense: focusRow.expense_gym, profit: focusRow.profit_gym },
                  { name: 'Karate', income: focusRow.income_karate, expense: focusRow.expense_karate, profit: focusRow.profit_karate },
                ].map((section) => (
                  <div key={section.name} className="rounded-2xl bg-tile p-3">
                    <dt className="flex items-baseline justify-between gap-3 font-semibold">
                      {section.name}
                      <span className={cn('font-mono tabular-nums', netTone(section.profit))}>{formatPKR(section.profit)}</span>
                    </dt>
                    <dd className="mt-0.5 text-[13px] text-muted">
                      {formatPKR(section.income)} in · {formatPKR(section.expense)} out
                    </dd>
                  </div>
                ))}
                <div className="rounded-2xl bg-tile p-3">
                  <dt className="flex items-baseline justify-between gap-3 font-semibold">
                    General expenses
                    <span className="font-mono tabular-nums">{formatPKR(focusRow.expense_general)}</span>
                  </dt>
                  <dd className="mt-0.5 text-[13px] text-muted">Shared by gym and karate, taken off the net profit only.</dd>
                </div>
              </dl>
            )}
          </div>
        </WidgetCard>
      </div>
    </div>
  );
}
