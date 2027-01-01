'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Ban, Banknote, CircleCheck, MessageCircle, Phone, Receipt, Search, ShieldAlert, Users, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { StatCard } from '@/components/dashboard/StatCard';
import { FeesForm, type ReceiveFeesResult } from '@/components/forms/FeesForm';
import { Badge, feeStatusVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import { MEMBER_TYPE_LABELS, MONTH_LABELS_LONG } from '@/constants/config';
import { t, type TranslationKey } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { feeBalance } from '@/lib/fees';
import { buildTelLink, buildWhatsAppLink, cn, formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import type { FeeRow, FeeStatus, PaymentMethod } from '@/types/fee';
import type { MemberStatus, MemberType } from '@/types/member';

/* ------------------------------ Types and constants ------------------------------ */

type FeeTab = 'due' | 'collected' | 'all';

interface FeeListMember {
  id: string;
  roll_no: string;
  name: string;
  type: MemberType;
  photo_url: string | null;
  phone: string;
  whatsapp: string | null;
  status: MemberStatus;
}

/** `admission_amount` is the one-time admission part of a join-month row (0 for every other month). */
type FeeListRow = FeeRow & { member: FeeListMember | null; admission_amount?: number };

interface MonthTotals {
  billed: number;
  collected: number;
  due: number;
  rows_total: number;
  rows_paid: number;
  rows_due: number;
  rows_waived: number;
}

/** Response of GET /api/fees?scope=list. */
interface FeeListResponse {
  rows: FeeListRow[];
  total: number;
  page: number;
  pageSize: number;
  year: number;
  month: number;
  totals: MonthTotals;
}

interface ReceiveSeed {
  memberId: string | null;
  month: number | null;
  year: number | null;
  reactivate: boolean;
}

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;
const WHOLE_YEAR = '0';

const TABS: ReadonlyArray<{ key: FeeTab; labelKey: TranslationKey | null; label: string }> = [
  { key: 'due', labelKey: null, label: 'Due' },
  { key: 'collected', labelKey: 'fees.collected', label: 'Collected' },
  { key: 'all', labelKey: 'terms.all', label: 'All' },
];

const STATUS_KEYS = {
  paid: 'status.fee.paid',
  unpaid: 'status.fee.unpaid',
  partial: 'status.fee.partial',
  waived: 'status.fee.waived',
} as const satisfies Record<FeeStatus, TranslationKey>;

const METHOD_KEYS = {
  cash: 'payment.cash',
  easypaisa: 'payment.easypaisa',
  jazzcash: 'payment.jazzcash',
  bank: 'payment.bank',
} as const satisfies Record<PaymentMethod, TranslationKey>;

const EMPTY_SEED: ReceiveSeed = { memberId: null, month: null, year: null, reactivate: false };

/* ------------------------------ Helpers ------------------------------ */

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

function parseIntParam(value: string | null, min: number, max: number): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

/** Keeps clicks on the row buttons separate from the row itself. */
function RowActions({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-center justify-end gap-1"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}

/* ------------------------------ Waive dialog ------------------------------ */

interface WaiveDialogProps {
  row: FeeListRow | null;
  onClose: () => void;
  onDone: () => void;
}

function WaiveDialog({ row, onClose, onDone }: WaiveDialogProps) {
  const [reason, setReason] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (row) {
      setReason('');
      setError(null);
      setSaving(false);
    }
  }, [row]);

  const submit = async (): Promise<void> => {
    if (!row) return;
    if (reason.trim().length < 3) {
      setError('Please give a reason (at least 3 characters).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/fees', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fee_id: row.id, reason: reason.trim() }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
        setError(typeof payload?.error === 'string' ? payload.error : 'Could not waive the fee. Please try again.');
        return;
      }
      toast.success('The fee was waived.');
      onDone();
    } catch {
      setError('Could not reach the server. Check your internet connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const monthText = row ? `${MONTH_LABELS_LONG[row.month - 1] ?? ''} ${row.year}` : '';

  return (
    <Modal
      open={row !== null}
      onClose={saving ? () => undefined : onClose}
      title={t('fees.waive')}
      description={row?.member ? `${row.member.name} - ${monthText}. The member will not have to pay ${formatPKR(row ? feeBalance(row) : 0)}.` : undefined}
      size="sm"
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} disabled={saving} onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" variant="danger" size="md" arrow={false} magnetic={false} loading={saving} onClick={() => void submit()}>
            {t('fees.waive')}
          </Button>
        </div>
      }
    >
      <Input
        label={t('fees.waiveReason')}
        autoComplete="off"
        maxLength={300}
        value={reason}
        error={error ?? undefined}
        onChange={(event) => setReason(event.target.value)}
      />
    </Modal>
  );
}

/* ------------------------------ Page ------------------------------ */

function FeesPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { role, loading: authLoading } = useAuth();

  const today = todayKarachi();
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));

  // Links from member screens: /fees?member=<id>&month=3&year=2026&reactivate=1
  const linkedMember = searchParams.get('member');
  const linkedMonth = parseIntParam(searchParams.get('month'), 1, 12);
  const linkedYear = parseIntParam(searchParams.get('year'), 2000, 2100);
  const linkedReactivate = searchParams.get('reactivate') === '1';

  const [tab, setTab] = useState<FeeTab>('due');
  const [month, setMonth] = useState<string>(String(linkedMonth ?? currentMonth));
  const [year, setYear] = useState<number>(linkedYear ?? currentYear);
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);

  const [data, setData] = useState<FeeListResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [receiveOpen, setReceiveOpen] = useState<boolean>(Boolean(linkedMember));
  const [seed, setSeed] = useState<ReceiveSeed>(
    linkedMember ? { memberId: linkedMember, month: linkedMonth, year: linkedYear, reactivate: linkedReactivate } : EMPTY_SEED,
  );
  const [formKey, setFormKey] = useState<number>(0);
  const [waiveRow, setWaiveRow] = useState<FeeListRow | null>(null);

  const requestRef = useRef<number>(0);
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);

  const load = useCallback(async (): Promise<void> => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        scope: 'list',
        status: tab,
        month,
        year: String(year),
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());

      const response = await fetch(`/api/fees?${params.toString()}`, { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as (FeeListResponse & { error?: unknown }) | null;
      if (requestId !== requestRef.current) return;

      if (!response.ok || !payload || !Array.isArray(payload.rows)) {
        setError(typeof payload?.error === 'string' ? payload.error : 'Could not load the fees. Check your connection and try again.');
        setLoading(false);
        return;
      }
      setData(payload);
      setError(null);
      setLoading(false);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not reach the server. Check your internet connection and try again.');
      setLoading(false);
    }
  }, [tab, month, year, page, debouncedSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  // A new search starts on page 1.
  const previousSearch = useRef<string>(debouncedSearch);
  useEffect(() => {
    if (previousSearch.current !== debouncedSearch) {
      previousSearch.current = debouncedSearch;
      setPage(1);
    }
  }, [debouncedSearch]);

  /* ---- Receive dialog ---- */

  const openReceive = useCallback((next: ReceiveSeed): void => {
    setSeed(next);
    setFormKey((key) => key + 1);
    setReceiveOpen(true);
  }, []);

  const closeReceive = (): void => {
    setReceiveOpen(false);
    setSeed(EMPTY_SEED);
    if (linkedMember) router.replace('/fees', { scroll: false });
  };

  const handleReceived = (result: ReceiveFeesResult): void => {
    toast.success(`Receipt ${result.receipt_no} created.`);
    if (result.warning) toast.warning(result.warning);
    setReceiveOpen(false);
    router.push(`/fees/receipt/${encodeURIComponent(result.receipt_no)}`);
  };

  /* ---- Filters ---- */

  const monthOptions = useMemo<SelectOption[]>(
    () => [
      { value: WHOLE_YEAR, label: 'Whole year' },
      ...MONTH_LABELS_LONG.map((label, index) => ({ value: String(index + 1), label })),
    ],
    [],
  );

  const yearOptions = useMemo<SelectOption[]>(() => {
    const years = new Set<number>([currentYear - 2, currentYear - 1, currentYear, currentYear + 1, year]);
    return [...years].sort((a, b) => a - b).map((value) => ({ value: String(value), label: String(value) }));
  }, [currentYear, year]);

  const isFiltered = debouncedSearch.trim().length > 0;
  const periodLabel = month === WHOLE_YEAR ? String(year) : `${MONTH_LABELS_LONG[Number(month) - 1] ?? ''} ${year}`;

  /* ---- Table ---- */

  const columns = useMemo<TableColumn<FeeListRow>[]>(
    () => [
      {
        key: 'member',
        header: 'Member',
        primary: true,
        className: 'min-w-[14rem]',
        cell: (row) =>
          row.member ? (
            <div className="flex min-w-0 items-center gap-3">
              <MemberAvatar name={row.member.name} photoUrl={row.member.photo_url} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{row.member.name}</p>
                <p className="font-mono text-[13px] tabular-nums text-accent">{row.member.roll_no}</p>
              </div>
            </div>
          ) : (
            '-'
          ),
      },
      {
        key: 'type',
        header: 'Type',
        hideOnMobile: true,
        cell: (row) => (row.member ? <Badge variant="outline">{MEMBER_TYPE_LABELS[row.member.type]}</Badge> : '-'),
      },
      {
        key: 'month',
        header: 'Month',
        cell: (row) => (
          <div className="flex flex-col items-start gap-0.5">
            <span>{`${MONTH_LABELS_LONG[row.month - 1] ?? ''} ${row.year}`}</span>
            {(row.admission_amount ?? 0) > 0 && (
              <span className="font-mono text-[12px] tabular-nums text-muted">Incl. admission {formatPKR(row.admission_amount ?? 0)}</span>
            )}
          </div>
        ),
      },
      {
        key: 'payable',
        header: t('fees.payable'),
        mono: true,
        align: 'end',
        cell: (row) => formatPKR(Math.max(0, row.amount - row.discount)),
      },
      {
        key: 'paid',
        header: t('fees.paidAmount'),
        mono: true,
        align: 'end',
        cell: (row) => formatPKR(row.paid_amount),
      },
      {
        key: 'balance',
        header: t('fees.balance'),
        mono: true,
        align: 'end',
        cell: (row) => {
          const balance = feeBalance(row);
          return <span className={cn(balance > 0 && 'font-semibold text-warning')}>{formatPKR(balance)}</span>;
        },
      },
      {
        key: 'status',
        header: 'Status',
        cell: (row) => (
          <div className="flex flex-col items-start gap-1">
            <Badge variant={feeStatusVariant(row.status)} dot>
              {t(STATUS_KEYS[row.status])}
            </Badge>
            {row.paid_date && row.paid_amount > 0 && (
              <span className="font-mono text-[12px] tabular-nums text-muted">
                {formatDate(row.paid_date)}
                {row.method ? ` - ${t(METHOD_KEYS[row.method])}` : ''}
              </span>
            )}
          </div>
        ),
      },
      {
        key: 'actions',
        header: 'Quick actions',
        align: 'end',
        mobileLabel: 'Actions',
        cell: (row) => {
          const owes = row.status === 'unpaid' || row.status === 'partial';
          const tel = row.member ? buildTelLink(row.member.phone) : null;
          const whatsapp = row.member ? buildWhatsAppLink(row.member.whatsapp ?? row.member.phone) : null;
          const label = row.member?.name ?? 'fee';
          return (
            <RowActions label={`Actions for ${label}`}>
              {owes && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  arrow={false}
                  magnetic={false}
                  icon={<Banknote className="size-4" aria-hidden="true" />}
                  onClick={() => openReceive({ memberId: row.member_id, month: row.month, year: row.year, reactivate: false })}
                >
                  Receive
                </Button>
              )}
              {row.receipt_no && (
                <Button
                  href={`/fees/receipt/${encodeURIComponent(row.receipt_no)}`}
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon={<Receipt className="size-4" />}
                  aria-label={`${t('fees.receipt')} ${row.receipt_no}`}
                  magnetic={false}
                />
              )}
              {owes && tel && (
                <Button href={tel} variant="ghost" size="sm" iconOnly icon={<Phone className="size-4" />} aria-label={`${t('actions.call')} ${label}`} magnetic={false} />
              )}
              {owes && whatsapp && (
                <Button
                  href={whatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon={<MessageCircle className="size-4" />}
                  aria-label={`${t('actions.whatsapp')} ${label}`}
                  magnetic={false}
                />
              )}
              {owes && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon={<Ban className="size-4" />}
                  aria-label={`${t('fees.waive')}: ${label}`}
                  magnetic={false}
                  onClick={() => setWaiveRow(row)}
                />
              )}
            </RowActions>
          );
        },
      },
    ],
    [openReceive],
  );

  /* Trainers do not handle money (the sidebar hides this page, the middleware redirects them). */
  if (!authLoading && role === 'trainer') {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
        <ShieldAlert className="size-8 text-accent" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-display">Fees are handled by the owner and reception</h1>
        <Button href="/attendance" variant="secondary" size="md" arrow={false} magnetic={false}>
          {t('nav.attendance')}
        </Button>
      </div>
    );
  }

  const totals = data?.totals ?? null;
  const showTotalsLoading = loading && !totals;
  const dueEmpty = tab === 'due' && !isFiltered;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('fees.title')}</h1>
          <p className="mt-2 text-muted" aria-live="polite">
            {loading && !data ? t('states.loading') : `${periodLabel} - ${data?.total ?? 0} ${data?.total === 1 ? 'record' : 'records'}`}
          </p>
        </div>
        <Button type="button" variant="primary" size="md" onClick={() => openReceive(EMPTY_SEED)}>
          {t('fees.receiveTitle')}
        </Button>
      </header>

      {/* Totals strip */}
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Billed" value={totals?.billed ?? null} format="pkr" icon={<Wallet className="size-5" />} loading={showTotalsLoading} index={0} />
        <StatCard
          label={t('fees.collected')}
          value={totals?.collected ?? null}
          format="pkr"
          icon={<CircleCheck className="size-5" />}
          highlight
          loading={showTotalsLoading}
          index={1}
        />
        <StatCard label={t('fees.pending')} value={totals?.due ?? null} format="pkr" icon={<Banknote className="size-5" />} loading={showTotalsLoading} index={2} />
        <StatCard
          label="Months due"
          value={totals?.rows_due ?? null}
          icon={<Users className="size-5" />}
          hint={totals ? `${totals.rows_paid} paid` : undefined}
          loading={showTotalsLoading}
          index={3}
        />
      </section>

      <section aria-label="Filters" className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
        <div role="tablist" aria-label="Fees view" className="grid w-full max-w-md grid-cols-3 gap-1.5 rounded-full bg-tile p-1.5">
          {TABS.map((entry) => {
            const selected = tab === entry.key;
            return (
              <button suppressHydrationWarning
                key={entry.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setTab(entry.key);
                  setPage(1);
                }}
                className={cn(
                  'h-11 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo sm:h-10',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                )}
              >
                {entry.labelKey ? t(entry.labelKey) : entry.label}
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 md:grid-cols-[1fr_1fr] xl:grid-cols-[1.4fr_1fr_0.7fr]">
          <Input
            label={t('actions.search')}
            type="search"
            leftIcon={<Search />}
            value={search}
            placeholder={t('members.searchPlaceholder')}
            containerClassName="md:col-span-2 xl:col-span-1"
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            label="Month"
            options={monthOptions}
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              setPage(1);
            }}
          />
          <Select
            label="Year"
            options={yearOptions}
            value={String(year)}
            onChange={(event) => {
              setYear(Number(event.target.value));
              setPage(1);
            }}
          />
        </div>

        {isFiltered && (
          <div>
            <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={() => setSearch('')}>
              {t('actions.reset')}
            </Button>
          </div>
        )}
      </section>

      <Table<FeeListRow>
        caption={`${t('fees.title')} - ${periodLabel}`}
        columns={columns}
        rows={data?.rows ?? []}
        getRowId={(row) => row.id}
        loading={loading}
        error={error}
        onRetry={() => void load()}
        filtered={isFiltered}
        emptyTitle={dueEmpty ? 'Nothing is due' : t('states.empty')}
        emptyHint={
          dueEmpty
            ? `Everyone has paid for ${periodLabel}, or no fees have started yet.`
            : tab === 'collected'
              ? `No money was received for ${periodLabel} yet.`
              : t('states.emptyHint')
        }
        emptyAction={
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => openReceive(EMPTY_SEED)}>
            {t('fees.receiveTitle')}
          </Button>
        }
        pagination={{ page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage }}
      />

      <Modal
        open={receiveOpen}
        onClose={closeReceive}
        title={t('fees.receiveTitle')}
        description="Choose the member and the months, then receive the money. A receipt is created automatically."
        variant="drawer"
        size="xl"
        closeOnBackdrop={false}
      >
        <FeesForm
          key={formKey}
          initialMemberId={seed.memberId}
          initialMonth={seed.month}
          initialYear={seed.year}
          reactivate={seed.reactivate}
          onSuccess={handleReceived}
          onCancel={closeReceive}
        />
      </Modal>

      <WaiveDialog
        row={waiveRow}
        onClose={() => setWaiveRow(null)}
        onDone={() => {
          setWaiveRow(null);
          void load();
        }}
      />
    </div>
  );
}

export default function FeesPage() {
  return (
    <Suspense
      fallback={
        <div role="status" aria-label="Loading" className="flex flex-col gap-4">
          <span className="skeleton h-10 w-48 rounded-full" />
          <span className="skeleton h-32 rounded-3xl" />
          <span className="skeleton h-64 rounded-3xl" />
        </div>
      }
    >
      <FeesPageContent />
    </Suspense>
  );
}
