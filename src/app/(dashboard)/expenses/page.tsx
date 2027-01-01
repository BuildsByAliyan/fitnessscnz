'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileSpreadsheet, Lock, Paperclip, Pencil, Plus, Receipt, Search, Trash2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { StatCard } from '@/components/dashboard/StatCard';
import { ExpenseForm, receiptPath } from '@/components/forms/ExpenseForm';
import { GYM_ASSETS_BUCKET, removeGymImages } from '@/components/forms/MachineIssueForm';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import { MONTH_LABELS_LONG } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_SECTIONS,
  EXPENSE_SECTION_LABELS,
  type Expense,
  type ExpenseSection,
} from '@/types/expense';

/*
 * Expenses (owner only): one month at a time with category and section filters, month totals, add / edit,
 * receipt photos and an Excel-ready CSV export.
 */

const FETCH_PAGE = 1000;
const MAX_PAGES = 5;
const MONTHS_BACK = 24;

const SECTION_VARIANT = { gym: 'info', karate: 'active', general: 'outline' } as const;

const CATEGORY_FILTER: readonly SelectOption[] = [
  { value: 'all', label: 'All categories' },
  ...EXPENSE_CATEGORIES.map((value) => ({ value, label: EXPENSE_CATEGORY_LABELS[value] })),
];

const SECTION_FILTER: readonly SelectOption[] = [
  { value: 'all', label: 'All sections' },
  ...EXPENSE_SECTIONS.map((value) => ({ value, label: EXPENSE_SECTION_LABELS[value] })),
];

interface PageData {
  expenses: Expense[];
  receiptIds: ReadonlySet<string>;
  previousTotal: number | null;
}

/* ------------------------------ Helpers ------------------------------ */

const pad = (value: number): string => String(value).padStart(2, '0');

function monthOptions(today: string): SelectOption[] {
  const [year, month] = today.split('-').map(Number);
  const current = (year ?? 1970) * 12 + ((month ?? 1) - 1);
  return Array.from({ length: MONTHS_BACK }, (_, index) => {
    const slot = current - index;
    const optionYear = Math.floor(slot / 12);
    const optionMonth = slot % 12;
    return { value: `${optionYear}-${pad(optionMonth + 1)}`, label: `${MONTH_LABELS_LONG[optionMonth] ?? ''} ${optionYear}` };
  });
}

function monthRange(value: string): { from: string; to: string; year: number; month: number; previous: { year: number; month: number } } {
  const [year, month] = value.split('-').map(Number);
  const y = year ?? 1970;
  const m = month ?? 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const previous = m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 };
  return { from: `${value}-01`, to: `${value}-${pad(lastDay)}`, year: y, month: m, previous };
}

function csvCell(value: string | number | null): string {
  let text = value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv(rows: readonly Expense[]): string {
  const header = ['Date', 'Category', 'Section', 'Amount (Rs)', 'Note', 'From machine repair'];
  const lines = rows.map((row) =>
    [row.date, EXPENSE_CATEGORY_LABELS[row.category], EXPENSE_SECTION_LABELS[row.section], row.amount, row.note ?? '', row.maintenance_log_id ? 'Yes' : 'No']
      .map(csvCell)
      .join(','),
  );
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

/* ------------------------------ Data ------------------------------ */

async function fetchPage(gymId: string, month: string): Promise<PageData> {
  const supabase = createClient();
  const range = monthRange(month);

  const expenses: Expense[] = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * FETCH_PAGE;
    const { data, error } = await supabase
      .from('expenses')
      .select('*')
      .eq('gym_id', gymId)
      .gte('date', range.from)
      .lte('date', range.to)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(start, start + FETCH_PAGE - 1);
    if (error) throw new Error('expenses');
    const part = (data ?? []) as Expense[];
    expenses.push(...part);
    if (part.length < FETCH_PAGE) break;
  }

  const [previous, files] = await Promise.all([
    supabase.from('v_monthly_expenses').select('expense').eq('gym_id', gymId).eq('year', range.previous.year).eq('month', range.previous.month),
    supabase.storage.from(GYM_ASSETS_BUCKET).list(`${gymId}/expenses`, { limit: 1000 }),
  ]);

  const receiptIds = new Set<string>();
  for (const file of files.data ?? []) {
    if (file.name.endsWith('.jpg')) receiptIds.add(file.name.slice(0, -4));
  }

  const previousTotal = previous.error ? null : ((previous.data ?? []) as Array<{ expense: number }>).reduce((sum, row) => sum + row.expense, 0);
  return { expenses, receiptIds, previousTotal };
}

/* ------------------------------ Page ------------------------------ */

type DialogState = { kind: 'none' } | { kind: 'form'; expense: Expense | null } | { kind: 'delete'; expense: Expense };

export default function ExpensesPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const isOwner = role === 'owner';

  const today = todayKarachi();
  const months = useMemo(() => monthOptions(today), [today]);
  const [month, setMonth] = useState<string>(() => monthOptions(todayKarachi())[0]?.value ?? todayKarachi().slice(0, 7));

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<string>('all');
  const [section, setSection] = useState<string>('all');
  const [search, setSearch] = useState<string>('');

  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const [deleting, setDeleting] = useState<boolean>(false);

  const requestRef = useRef<number>(0);

  const load = useCallback(async (): Promise<void> => {
    if (!gymId || !isOwner) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchPage(gymId, month);
      if (requestId !== requestRef.current) return;
      setData(next);
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load the expenses. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId, isOwner, month]);

  useEffect(() => {
    void load();
  }, [load]);

  const expenses = useMemo<Expense[]>(() => data?.expenses ?? [], [data]);

  const totals = useMemo(() => {
    const bySection: Record<ExpenseSection, number> = { gym: 0, karate: 0, general: 0 };
    const byCategory = new Map<string, number>();
    let total = 0;
    for (const expense of expenses) {
      total += expense.amount;
      bySection[expense.section] += expense.amount;
      byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0) + expense.amount);
    }
    const categories = [...byCategory.entries()].sort((a, b) => b[1] - a[1]);
    return { total, bySection, categories };
  }, [expenses]);

  const visible = useMemo<Expense[]>(() => {
    const term = search.trim().toLowerCase();
    return expenses.filter((expense) => {
      if (category !== 'all' && expense.category !== category) return false;
      if (section !== 'all' && expense.section !== section) return false;
      if (term && !(expense.note ?? '').toLowerCase().includes(term) && !EXPENSE_CATEGORY_LABELS[expense.category].toLowerCase().includes(term)) return false;
      return true;
    });
  }, [expenses, category, section, search]);

  const visibleTotal = useMemo(() => visible.reduce((sum, expense) => sum + expense.amount, 0), [visible]);
  const isFiltered = category !== 'all' || section !== 'all' || search.trim() !== '';
  const isLoading = loading || authLoading || !gymId;

  const change = useMemo<string | undefined>(() => {
    if (data === null || data.previousTotal === null) return undefined;
    if (data.previousTotal === 0) return totals.total === 0 ? 'Nothing spent last month either' : 'Nothing was spent last month';
    const percent = Math.round(((totals.total - data.previousTotal) / data.previousTotal) * 100);
    if (percent === 0) return 'Same as last month';
    return `${percent > 0 ? '+' : ''}${percent}% vs last month (${formatPKR(data.previousTotal)})`;
  }, [data, totals.total]);

  const receiptUrl = useCallback(
    (expenseId: string): string | null => {
      if (!gymId || !data?.receiptIds.has(expenseId)) return null;
      return createClient().storage.from(GYM_ASSETS_BUCKET).getPublicUrl(receiptPath(gymId, expenseId)).data.publicUrl;
    },
    [gymId, data],
  );

  async function deleteExpense(expense: Expense): Promise<void> {
    if (!gymId || deleting) return;
    setDeleting(true);
    const { error: deleteError } = await createClient().from('expenses').delete().eq('id', expense.id).eq('gym_id', gymId).select('id').single();
    setDeleting(false);

    if (deleteError) {
      toast.error(deleteError.code === 'PGRST116' ? 'Only the owner can delete expenses.' : 'Could not delete the expense. Please try again.');
      return;
    }
    if (data?.receiptIds.has(expense.id)) await removeGymImages([receiptPath(gymId, expense.id)]);
    toast.success('Expense deleted');
    setDialog({ kind: 'none' });
    void load();
  }

  function exportCsv(): void {
    const label = months.find((option) => option.value === month)?.label ?? month;
    saveBlob(new Blob([`\uFEFF${buildCsv(visible)}`], { type: 'text/csv;charset=utf-8' }), `expenses-${month}.csv`);
    toast.success(`Exported ${visible.length} ${visible.length === 1 ? 'expense' : 'expenses'} of ${label}`);
  }

  const columns: TableColumn<Expense>[] = [
    { key: 'date', header: 'Date', mono: true, primary: true, sortValue: (item) => item.date, cell: (item) => formatDate(item.date) },
    {
      key: 'category',
      header: 'Category',
      sortValue: (item) => EXPENSE_CATEGORY_LABELS[item.category],
      cell: (item) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold">{EXPENSE_CATEGORY_LABELS[item.category]}</span>
          {item.maintenance_log_id && (
            <Badge variant="frozen" size="sm">
              From repair
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'section',
      header: 'Section',
      sortValue: (item) => item.section,
      cell: (item) => (
        <Badge variant={SECTION_VARIANT[item.section]} size="sm">
          {EXPENSE_SECTION_LABELS[item.section]}
        </Badge>
      ),
    },
    {
      key: 'note',
      header: 'Note',
      hideOnMobile: true,
      className: 'min-w-[12rem] max-w-xs',
      cell: (item) => <span className="line-clamp-2 text-muted">{item.note ?? '-'}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      mono: true,
      sortValue: (item) => item.amount,
      cell: (item) => <span className="font-semibold">{formatPKR(item.amount)}</span>,
    },
    {
      key: 'receipt',
      header: 'Receipt',
      mobileLabel: 'Receipt',
      cell: (item) => {
        const url = receiptUrl(item.id);
        return url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open the receipt of ${EXPENSE_CATEGORY_LABELS[item.category]} on ${formatDate(item.date)}`}
            className="inline-flex items-center gap-1.5 rounded-full text-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Paperclip className="size-4" aria-hidden="true" />
            View
          </a>
        ) : (
          <span className="text-muted">-</span>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'end',
      mobileLabel: 'Actions',
      cell: (item) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            magnetic={false}
            icon={item.maintenance_log_id ? <Lock className="size-4" aria-hidden="true" /> : <Pencil className="size-4" aria-hidden="true" />}
            aria-label={`${item.maintenance_log_id ? 'View' : 'Edit'} ${EXPENSE_CATEGORY_LABELS[item.category]} of ${formatDate(item.date)}`}
            onClick={() => setDialog({ kind: 'form', expense: item })}
          />
          {!item.maintenance_log_id && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              magnetic={false}
              icon={<Trash2 className="size-4" aria-hidden="true" />}
              aria-label={`Delete ${EXPENSE_CATEGORY_LABELS[item.category]} of ${formatDate(item.date)}`}
              onClick={() => setDialog({ kind: 'delete', expense: item })}
            />
          )}
        </div>
      ),
    },
  ];

  if (!authLoading && role && !isOwner) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-16 text-center">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
          <Lock className="size-7" />
        </span>
        <h1 className="text-2xl font-semibold tracking-display">Expenses are for the owner</h1>
        <p className="max-w-md text-muted">Money details are visible to the owner only. Ask the owner if you need a figure.</p>
      </div>
    );
  }

  const monthIndex = months.findIndex((option) => option.value === month);
  const olderMonth = monthIndex >= 0 ? months[monthIndex + 1]?.value : undefined;
  const newerMonth = monthIndex > 0 ? months[monthIndex - 1]?.value : undefined;
  const monthLabel = months.find((option) => option.value === month)?.label ?? month;
  const topCategory = totals.categories[0]?.[1] ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('nav.expenses')}</h1>
          <p className="mt-2 max-w-2xl text-muted">Everything the gym and karate section spent, month by month.</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex items-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              iconOnly
              magnetic={false}
              icon={<ChevronLeft className="size-4" aria-hidden="true" />}
              aria-label="Previous month"
              disabled={!olderMonth}
              onClick={() => olderMonth && setMonth(olderMonth)}
            />
            <Select label="Month" options={months} value={month} onChange={(event) => setMonth(event.target.value)} containerClassName="min-w-0 flex-1 sm:w-56 sm:flex-none" />
            <Button
              type="button"
              variant="secondary"
              size="md"
              iconOnly
              magnetic={false}
              icon={<ChevronRight className="size-4" aria-hidden="true" />}
              aria-label="Next month"
              disabled={!newerMonth}
              onClick={() => newerMonth && setMonth(newerMonth)}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Plus className="size-4" aria-hidden="true" />}
              disabled={isLoading || Boolean(error)}
              onClick={() => setDialog({ kind: 'form', expense: null })}
            >
              Add expense
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<FileSpreadsheet className="size-4" aria-hidden="true" />}
              disabled={isLoading || Boolean(error) || visible.length === 0}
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

      <section aria-label={`Totals of ${monthLabel}`} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard index={0} label={`Spent in ${monthLabel}`} value={isLoading || error ? null : totals.total} format="pkr" icon={<Wallet className="size-5" aria-hidden="true" />} highlight hint={change} loading={isLoading} />
        <StatCard index={1} label={EXPENSE_SECTION_LABELS.gym} value={isLoading || error ? null : totals.bySection.gym} format="pkr" icon={<Receipt className="size-5" aria-hidden="true" />} hint="Gym only" loading={isLoading} />
        <StatCard index={2} label={EXPENSE_SECTION_LABELS.karate} value={isLoading || error ? null : totals.bySection.karate} format="pkr" icon={<Receipt className="size-5" aria-hidden="true" />} hint="Karate only" loading={isLoading} />
        <StatCard index={3} label={EXPENSE_SECTION_LABELS.general} value={isLoading || error ? null : totals.bySection.general} format="pkr" icon={<Receipt className="size-5" aria-hidden="true" />} hint="Shared by both" loading={isLoading} />
      </section>

      {!isLoading && !error && totals.categories.length > 0 && (
        <section aria-labelledby="category-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <div>
            <h2 id="category-title" className="text-lg font-semibold tracking-display">
              Where the money went
            </h2>
            <p className="mt-1 text-sm text-muted">Spending by category in {monthLabel}.</p>
          </div>
          <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {totals.categories.map(([key, amount]) => {
              const width = topCategory > 0 ? Math.max(2, Math.round((amount / topCategory) * 100)) : 0;
              const share = totals.total > 0 ? Math.round((amount / totals.total) * 100) : 0;
              return (
                <li key={key}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    <span className="text-sm">
                      {EXPENSE_CATEGORY_LABELS[key as keyof typeof EXPENSE_CATEGORY_LABELS]} <span className="text-muted">· {share}%</span>
                    </span>
                    <span className="font-mono text-sm font-semibold tabular">{formatPKR(amount)}</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-tile">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${width}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-label="Filters" className="grid gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:grid-cols-3 sm:p-5">
        <Select label="Category" options={CATEGORY_FILTER} value={category} onChange={(event) => setCategory(event.target.value)} />
        <Select label="Section" options={SECTION_FILTER} value={section} onChange={(event) => setSection(event.target.value)} />
        <Input label={t('actions.search')} type="search" leftIcon={<Search />} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Note or category" />
        {isFiltered && (
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              arrow={false}
              magnetic={false}
              onClick={() => {
                setCategory('all');
                setSection('all');
                setSearch('');
              }}
            >
              {t('actions.reset')}
            </Button>
            <p className="text-sm text-muted" aria-live="polite">
              {visible.length} of {expenses.length} shown · <span className="font-mono tabular-nums text-text">{formatPKR(visibleTotal)}</span>
            </p>
          </div>
        )}
      </section>

      <Table<Expense>
        caption={`Expenses of ${monthLabel}`}
        columns={columns}
        rows={visible}
        getRowId={(item) => item.id}
        loading={isLoading}
        error={error}
        onRetry={() => void load()}
        filtered={isFiltered}
        pageSize={15}
        defaultSort={{ key: 'date', direction: 'desc' }}
        emptyTitle="No expenses in this month"
        emptyHint="Add an expense when the gym pays a bill. Repair costs from the machine page show up here by themselves."
        emptyAction={
          !isFiltered && !isLoading && !error ? (
            <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => setDialog({ kind: 'form', expense: null })}>
              Add expense
            </Button>
          ) : undefined
        }
      />

      <Modal
        open={dialog.kind === 'form' && Boolean(gymId && profile)}
        onClose={() => setDialog({ kind: 'none' })}
        label={t('nav.expenses')}
        title={dialog.kind === 'form' && dialog.expense ? (dialog.expense.maintenance_log_id ? 'Repair expense' : 'Edit expense') : 'Add expense'}
        size="md"
      >
        {dialog.kind === 'form' && gymId && profile && (
          <ExpenseForm
            key={dialog.expense?.id ?? 'new'}
            gymId={gymId}
            profileId={profile.id}
            expense={dialog.expense}
            receiptUrl={dialog.expense ? receiptUrl(dialog.expense.id) : null}
            onCancel={() => setDialog({ kind: 'none' })}
            onSuccess={(saved) => {
              setDialog({ kind: 'none' });
              // Show the month of the saved expense, so it never disappears from the screen.
              const savedMonth = saved.date.slice(0, 7);
              if (savedMonth !== month && months.some((option) => option.value === savedMonth)) setMonth(savedMonth);
              else void load();
            }}
          />
        )}
      </Modal>

      <ConfirmModal
        open={dialog.kind === 'delete'}
        onClose={() => setDialog({ kind: 'none' })}
        onConfirm={() => (dialog.kind === 'delete' ? deleteExpense(dialog.expense) : undefined)}
        title="Delete this expense?"
        description={
          dialog.kind === 'delete'
            ? `${EXPENSE_CATEGORY_LABELS[dialog.expense.category]} of ${formatPKR(dialog.expense.amount)} on ${formatDate(dialog.expense.date)} will be removed from the profit report too.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        loading={deleting}
      />
    </div>
  );
}
