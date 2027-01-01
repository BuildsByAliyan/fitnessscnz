'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Banknote, CalendarCheck, Check, Landmark, RefreshCw, Search, Smartphone, Tag, Wallet, X } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge, memberStatusVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { MEMBER_STATUS_LABELS, MONTH_LABELS_SHORT, PAYMENT_METHODS } from '@/constants/config';
import { t, type TranslationKey } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { build12MonthGrid, discountFromPercent, feeBalance, monthLabelLong } from '@/lib/fees';
import { createClient } from '@/lib/supabase/client';
import { cn, formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import { receiveFeeSchema, type FeeMonthCell, type FeeRow, type PaymentMethod, type ReceiveFeeInput } from '@/types/fee';
import type { MemberStatus, MemberType } from '@/types/member';

/* ------------------------------ Public API ------------------------------ */

/** What POST /api/fees returns after a payment is saved. */
export interface ReceiveFeesResult {
  receipt_no: string;
  member_id: string;
  member_name: string;
  total_paid: number;
  total_discount: number;
  balance_left: number;
  months: Array<{ month: number; year: number }>;
  reactivated: boolean;
  expiry_date: string | null;
  warning?: string;
}

export interface FeesFormProps {
  /** Member that is already chosen (for example from the member profile). */
  initialMemberId?: string | null;
  /** Month (1-12) and year that start ticked, for example the month tapped in the fee grid. */
  initialMonth?: number | null;
  initialYear?: number | null;
  /** Start with "reactivate this member" switched on (used by the inactive members screen). */
  reactivate?: boolean;
  onSuccess: (result: ReceiveFeesResult) => void;
  onCancel?: () => void;
  className?: string;
}

/* ------------------------------ Types and constants ------------------------------ */

interface MemberOption {
  id: string;
  roll_no: string;
  name: string;
  type: MemberType;
  photo_url: string | null;
  phone: string;
  status: MemberStatus;
}

/** Response of GET /api/fees?scope=member. */
interface MemberFeeResponse {
  member: MemberOption & {
    join_date: string;
    expiry_date: string | null;
    package: { id: string; name: string; price: number; duration_months: number; admission_fee?: number } | null;
  };
  monthly_rate: number;
  /** One-time admission fee of the package. It is part of the join month only (gym: Rs 200 of the first Rs 1,000). */
  admission_fee?: number;
  year: number;
  years: number[];
  fees: Array<FeeRow & { admission_amount?: number }>;
}

/** A month the user ticked. The balance is remembered, so months of other years keep counting after a year switch. */
interface PickedMonth {
  month: number;
  year: number;
  balance: number;
  advance: boolean;
  /** Admission part of the balance (first month only, 0 otherwise). */
  admission: number;
}

const MEMBER_PICK_COLUMNS = 'id, roll_no, name, type, photo_url, phone, status';
const SEARCH_DEBOUNCE_MS = 250;
const MAX_MONTHS = 12;
const MAX_ADVANCE_MONTHS = 12;
const DISCOUNT_PERCENTS = [5, 10] as const;

const METHOD_KEYS = {
  cash: 'payment.cash',
  easypaisa: 'payment.easypaisa',
  jazzcash: 'payment.jazzcash',
  bank: 'payment.bank',
} as const satisfies Record<PaymentMethod, TranslationKey>;

const METHOD_ICONS: Record<PaymentMethod, typeof Banknote> = {
  cash: Banknote,
  easypaisa: Smartphone,
  jazzcash: Smartphone,
  bank: Landmark,
};

type ApiFailure = { error?: unknown; fields?: unknown };

const FIELD_NAMES = ['member_id', 'months', 'amount', 'discount', 'method', 'note'] as const;
type FieldName = (typeof FIELD_NAMES)[number];

/* ------------------------------ Helpers ------------------------------ */

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function pickKey(entry: { month: number; year: number }): string {
  return `${entry.year}-${entry.month}`;
}

function sanitizeSearch(raw: string): string {
  return raw.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

function readFieldErrors(payload: ApiFailure | null): Array<[FieldName, string]> {
  if (!payload || typeof payload.fields !== 'object' || payload.fields === null) return [];
  const known = new Set<string>(FIELD_NAMES);
  return Object.entries(payload.fields as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && known.has(entry[0]))
    .map(([key, message]) => [key as FieldName, message]);
}

/** Number inputs give NaN when empty, and zod words that badly. */
function friendlyNumberError(message: string | undefined): string | undefined {
  if (!message) return undefined;
  return /^invalid input/i.test(message) ? 'Enter a whole number' : message;
}

type CellKind = 'paid' | 'waived' | 'due' | 'advance' | 'unavailable';

interface CellInfo {
  kind: CellKind;
  balance: number;
  upcoming: boolean;
  /** Admission part of `balance`. Only set for a first-month row that has nothing paid or discounted yet. */
  admission: number;
}

/** Admission part of the money still owed on a fee row: only an untouched first-month row can be split in two parts. */
function admissionOf(fee: (FeeRow & { admission_amount?: number }) | null, balance: number): number {
  const part = fee?.admission_amount ?? 0;
  if (!fee || part <= 0 || fee.paid_amount > 0 || fee.discount > 0) return 0;
  return Math.min(part, balance);
}

function describeCell(cell: FeeMonthCell, rate: number): CellInfo {
  const today = todayKarachi();
  const nowIndex = monthIndex(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  const index = monthIndex(cell.year, cell.month);
  const upcoming = index > nowIndex;

  if (cell.status === 'paid') return { kind: 'paid', balance: 0, upcoming, admission: 0 };
  if (cell.status === 'waived') return { kind: 'waived', balance: 0, upcoming, admission: 0 };
  if (cell.fee) {
    const balance = feeBalance(cell.fee);
    return balance > 0
      ? { kind: 'due', balance, upcoming, admission: admissionOf(cell.fee, balance) }
      : { kind: 'paid', balance: 0, upcoming, admission: 0 };
  }
  if (rate <= 0 || index > nowIndex + MAX_ADVANCE_MONTHS) return { kind: 'unavailable', balance: 0, upcoming, admission: 0 };
  return { kind: 'advance', balance: rate, upcoming, admission: 0 };
}

/* ------------------------------ Member picker ------------------------------ */

interface MemberPickerProps {
  gymId: string | null;
  onPick: (member: MemberOption) => void;
  disabled?: boolean;
  error?: string;
}

function MemberPicker({ gymId, onPick, disabled, error }: MemberPickerProps) {
  const [search, setSearch] = useState<string>('');
  const [results, setResults] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(false);
  const debounced = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const requestRef = useRef<number>(0);

  const term = sanitizeSearch(debounced);

  useEffect(() => {
    if (!gymId || term.length === 0) {
      setResults([]);
      setLoading(false);
      setFailed(false);
      return;
    }
    const requestId = ++requestRef.current;
    setLoading(true);
    void createClient()
      .from('members')
      .select(MEMBER_PICK_COLUMNS)
      .eq('gym_id', gymId)
      .neq('status', 'left')
      .or(`name.ilike.%${term}%,roll_no.ilike.%${term}%,phone.ilike.%${term}%`)
      .order('name', { ascending: true })
      .limit(8)
      .then(({ data, error: queryError }) => {
        if (requestId !== requestRef.current) return;
        setFailed(Boolean(queryError));
        setResults(queryError ? [] : ((data ?? []) as unknown as MemberOption[]));
        setLoading(false);
      });
  }, [gymId, term]);

  const showList = search.trim().length > 0;

  return (
    <div className="flex flex-col gap-3">
      <Input
        label="Find member"
        type="search"
        autoComplete="off"
        leftIcon={<Search />}
        value={search}
        disabled={disabled}
        error={error}
        hint="Type a name, roll number or phone number"
        onChange={(event) => setSearch(event.target.value)}
      />

      {showList && (
        <div role="listbox" aria-label="Matching members" className="flex flex-col gap-2">
          {loading && results.length === 0 && (
            <div role="status" aria-label="Searching" className="flex flex-col gap-2">
              {[0, 1].map((row) => (
                <span key={row} className="skeleton h-16 rounded-2xl" />
              ))}
            </div>
          )}

          {!loading && failed && (
            <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-text">
              Could not search members. Check your connection and try again.
            </p>
          )}

          {!loading && !failed && results.length === 0 && debounced === search && (
            <p role="status" className="rounded-2xl bg-tile px-4 py-3 text-sm text-muted">
              No member matches &ldquo;{search.trim()}&rdquo;.
            </p>
          )}

          {results.map((member) => (
            <button suppressHydrationWarning
              key={member.id}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => onPick(member)}
              className={cn(
                'flex w-full items-center gap-3 rounded-2xl bg-tile p-3 text-start transition-colors duration-300 ease-out-expo',
                'hover:bg-border-gray/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              )}
            >
              <MemberAvatar name={member.name} photoUrl={member.photo_url} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{member.name}</span>
                <span className="block font-mono text-[13px] tabular-nums text-accent">{member.roll_no}</span>
              </span>
              <Badge variant={memberStatusVariant(member.status)} dot size="sm">
                {MEMBER_STATUS_LABELS[member.status]}
              </Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Month cell ------------------------------ */

interface MonthCellButtonProps {
  cell: FeeMonthCell;
  info: CellInfo;
  selected: boolean;
  disabledByLimit: boolean;
  onToggle: () => void;
  statusText: { paid: string; waived: string; advance: string; partial: string };
}

function MonthCellButton({ cell, info, selected, disabledByLimit, onToggle, statusText }: MonthCellButtonProps) {
  const selectable = info.kind === 'due' || info.kind === 'advance';
  const blocked = !selectable || (!selected && disabledByLimit);
  const shortLabel = MONTH_LABELS_SHORT[cell.month - 1] ?? '';
  const longLabel = monthLabelLong(cell.month);

  let caption: string;
  if (info.kind === 'paid') caption = statusText.paid;
  else if (info.kind === 'waived') caption = statusText.waived;
  else if (info.kind === 'unavailable') caption = '-';
  else if (info.kind === 'advance') caption = formatPKR(info.balance);
  else caption = cell.status === 'partial' ? `${statusText.partial} ${formatPKR(info.balance)}` : formatPKR(info.balance);

  return (
    <button suppressHydrationWarning
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-disabled={blocked || undefined}
      aria-label={`${longLabel} ${cell.year}, ${caption}`}
      disabled={blocked}
      onClick={onToggle}
      className={cn(
        'relative flex min-h-[4.5rem] flex-col items-start justify-between gap-1 rounded-2xl border px-3 py-2.5 text-start transition-colors duration-300 ease-out-expo',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        selected && 'border-accent bg-accent text-accent-ink',
        !selected && info.kind === 'due' && 'border-danger/40 bg-tile hover:border-accent',
        !selected && info.kind === 'advance' && 'border-border-gray/60 bg-tile hover:border-accent',
        !selected && (info.kind === 'paid' || info.kind === 'waived') && 'border-border-gray/30 bg-tile/60 text-muted',
        !selected && info.kind === 'unavailable' && 'border-border-gray/30 bg-tile/40 text-muted',
        blocked && 'cursor-not-allowed',
        blocked && !selected && (info.kind === 'due' || info.kind === 'advance') && 'opacity-50',
      )}
    >
      <span className="flex w-full items-center justify-between gap-1">
        <span className="text-[13px] font-bold tracking-wide">{shortLabel}</span>
        {selected ? (
          <Check className="size-4" aria-hidden="true" />
        ) : info.kind === 'paid' ? (
          <Check className="size-4 text-accent" aria-hidden="true" />
        ) : null}
      </span>
      <span className="flex flex-col">
        <span className={cn('font-mono text-[12px] tabular-nums', selected ? 'text-accent-ink' : 'text-muted')}>{caption}</span>
        {selectable && info.upcoming && (
          <span className={cn('text-[11px] font-semibold uppercase tracking-wide', selected ? 'text-accent-ink/80' : 'text-muted')}>
            {statusText.advance}
          </span>
        )}
        {selectable && info.admission > 0 && (
          <span className={cn('text-[11px] font-semibold uppercase tracking-wide', selected ? 'text-accent-ink/80' : 'text-accent')}>
            Incl. admission
          </span>
        )}
      </span>
    </button>
  );
}

/* ------------------------------ Form ------------------------------ */

export function FeesForm({
  initialMemberId = null,
  initialMonth = null,
  initialYear = null,
  reactivate = false,
  onSuccess,
  onCancel,
  className,
}: FeesFormProps) {
  const { profile } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const todayYear = useMemo(() => Number(todayKarachi().slice(0, 4)), []);

  const [memberId, setMemberId] = useState<string | null>(initialMemberId);
  const [year, setYear] = useState<number>(initialYear ?? todayYear);
  const [info, setInfo] = useState<MemberFeeResponse | null>(null);
  const [infoLoading, setInfoLoading] = useState<boolean>(Boolean(initialMemberId));
  const [infoError, setInfoError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState<number>(0);

  const [picked, setPicked] = useState<PickedMonth[]>([]);
  const [reactivateMember, setReactivateMember] = useState<boolean>(reactivate);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  const amountTouched = useRef<boolean>(false);
  const initialPickDone = useRef<boolean>(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors, submitCount },
  } = useForm<ReceiveFeeInput>({
    resolver: zodResolver(receiveFeeSchema),
    defaultValues: { member_id: initialMemberId ?? '', months: [], amount: 0, discount: 0, method: 'cash', note: '' },
    mode: 'onTouched',
  });

  const method = watch('method');
  const rawAmount = watch('amount');
  const rawDiscount = watch('discount');

  const amount = Number.isFinite(rawAmount) ? Math.max(0, Math.floor(rawAmount)) : 0;
  const discount = Number.isFinite(rawDiscount) ? Math.max(0, Math.floor(rawDiscount)) : 0;
  const gross = useMemo(() => picked.reduce((sum, entry) => sum + entry.balance, 0), [picked]);
  const payable = Math.max(0, gross - discount);
  const balanceLeft = Math.max(0, gross - discount - amount);

  const statusText = useMemo(
    () => ({ paid: t('status.fee.paid'), waived: t('status.fee.waived'), advance: 'Advance', partial: t('status.fee.partial') }),
    [],
  );

  const member = info?.member ?? null;
  const canReactivate = member?.status === 'inactive' || member?.status === 'expired';

  /* ---- Load the member and the 12-month grid ---- */

  useEffect(() => {
    if (!memberId) {
      setInfo(null);
      setInfoLoading(false);
      return;
    }
    let cancelled = false;
    setInfoLoading(true);
    setInfoError(null);

    void (async () => {
      try {
        const response = await fetch(`/api/fees?scope=member&member=${encodeURIComponent(memberId)}&year=${year}`, { cache: 'no-store' });
        const payload = (await response.json().catch(() => null)) as (MemberFeeResponse & ApiFailure) | null;
        if (cancelled) return;

        if (!response.ok || !payload || !payload.member) {
          setInfoError(typeof payload?.error === 'string' ? payload.error : 'Could not load the fees of this member.');
          setInfoLoading(false);
          return;
        }
        setInfo(payload);
        setInfoLoading(false);
      } catch {
        if (cancelled) return;
        setInfoError('Could not reach the server. Check your internet connection and try again.');
        setInfoLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [memberId, year, reloadKey]);

  const grid = useMemo(() => (info ? build12MonthGrid(info.fees, info.year) : null), [info]);
  const rate = info?.monthly_rate ?? 0;

  /* ---- First selection: the tapped month, or the oldest month that is due ---- */

  useEffect(() => {
    if (!grid || initialPickDone.current) return;
    initialPickDone.current = true;

    const cells = grid.months;
    const wanted = initialMonth && (initialYear ?? todayYear) === grid.year ? cells[initialMonth - 1] : undefined;
    const wantedInfo = wanted ? describeCell(wanted, rate) : null;

    let target: FeeMonthCell | undefined;
    if (wanted && wantedInfo && (wantedInfo.kind === 'due' || wantedInfo.kind === 'advance')) {
      target = wanted;
    } else {
      target = cells.find((cell) => {
        const cellInfo = describeCell(cell, rate);
        return cellInfo.kind === 'due' && !cellInfo.upcoming;
      });
    }
    if (!target) return;

    const targetInfo = describeCell(target, rate);
    setPicked([
      { month: target.month, year: target.year, balance: targetInfo.balance, advance: targetInfo.kind === 'advance', admission: targetInfo.admission },
    ]);
  }, [grid, rate, initialMonth, initialYear, todayYear]);

  /* ---- Keep the form values in step with the picks ---- */

  useEffect(() => {
    setValue(
      'months',
      picked.map((entry) => ({ month: entry.month, year: entry.year })),
      { shouldValidate: submitCount > 0 },
    );
  }, [picked, setValue, submitCount]);

  useEffect(() => {
    setValue('member_id', memberId ?? '', { shouldValidate: submitCount > 0 });
  }, [memberId, setValue, submitCount]);

  // The amount follows what is payable until the cashier types a different amount.
  useEffect(() => {
    if (!amountTouched.current) setValue('amount', payable, { shouldValidate: submitCount > 0 });
  }, [payable, setValue, submitCount]);

  /* ---- Actions ---- */

  const chooseMember = useCallback(
    (member: MemberOption): void => {
      initialPickDone.current = false;
      amountTouched.current = false;
      setPicked([]);
      setInfo(null);
      setInfoError(null);
      setFormError(null);
      setYear(todayYear);
      setReactivateMember(member.status === 'inactive' || member.status === 'expired');
      setMemberId(member.id);
      setValue('discount', 0);
    },
    [setValue, todayYear],
  );

  const clearMember = (): void => {
    initialPickDone.current = true;
    amountTouched.current = false;
    setMemberId(null);
    setInfo(null);
    setPicked([]);
    setFormError(null);
    setValue('discount', 0);
  };

  const toggleMonth = (cell: FeeMonthCell, cellInfo: CellInfo): void => {
    amountTouched.current = false;
    setFormError(null);
    setPicked((current) => {
      const key = pickKey(cell);
      if (current.some((entry) => pickKey(entry) === key)) return current.filter((entry) => pickKey(entry) !== key);
      if (current.length >= MAX_MONTHS) return current;
      return [
        ...current,
        { month: cell.month, year: cell.year, balance: cellInfo.balance, advance: cellInfo.kind === 'advance', admission: cellInfo.admission },
      ];
    });
  };

  const selectAllDue = (): void => {
    if (!grid) return;
    amountTouched.current = false;
    setPicked((current) => {
      const others = current.filter((entry) => entry.year !== grid.year);
      const dueNow: PickedMonth[] = [];
      for (const cell of grid.months) {
        const cellInfo = describeCell(cell, rate);
        if (cellInfo.kind === 'due' && !cellInfo.upcoming) {
          dueNow.push({ month: cell.month, year: cell.year, balance: cellInfo.balance, advance: false, admission: cellInfo.admission });
        }
      }
      return [...others, ...dueNow].slice(0, MAX_MONTHS);
    });
  };

  const clearMonths = (): void => {
    amountTouched.current = false;
    setPicked([]);
  };

  const applyPercent = (percent: number): void => {
    amountTouched.current = false;
    setValue('discount', discountFromPercent(gross, percent), { shouldValidate: submitCount > 0 });
  };

  const clearDiscount = (): void => {
    amountTouched.current = false;
    setValue('discount', 0, { shouldValidate: submitCount > 0 });
  };

  const payFull = (): void => {
    amountTouched.current = false;
    setValue('amount', payable, { shouldValidate: true });
  };

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    setSubmitting(true);
    try {
      const response = await fetch('/api/fees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...values,
          note: values.note?.trim() ? values.note.trim() : undefined,
          reactivate: canReactivate && reactivateMember,
        }),
      });

      let payload: (Partial<ReceiveFeesResult> & ApiFailure) | null = null;
      try {
        payload = (await response.json()) as Partial<ReceiveFeesResult> & ApiFailure;
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.receipt_no) {
        for (const [field, message] of readFieldErrors(payload)) setError(field, { message });
        setFormError(
          typeof payload?.error === 'string' && payload.error.length > 0 ? payload.error : 'Could not save the payment. Please try again.',
        );
        return;
      }

      onSuccess(payload as ReceiveFeesResult);
    } catch {
      setFormError('Could not reach the server. Check your internet connection and try again.');
    } finally {
      setSubmitting(false);
    }
  });

  const pickedKeys = useMemo(() => new Set(picked.map(pickKey)), [picked]);
  const limitReached = picked.length >= MAX_MONTHS;
  const sortedPicked = useMemo(
    () => [...picked].sort((a, b) => monthIndex(a.year, a.month) - monthIndex(b.year, b.month)),
    [picked],
  );
  const discountOnPartial = discount > 0 && amount + discount < gross;
  const canSubmit = Boolean(memberId) && picked.length > 0 && amount > 0 && !submitting && !infoLoading;

  return (
    <form onSubmit={submit} noValidate className={cn('flex flex-col gap-5', className)} aria-busy={submitting}>
      {formError && (
        <div role="alert" className="flex items-start gap-3 rounded-3xl border border-danger/50 bg-danger/10 p-4 text-sm text-text">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
          <p>{formError}</p>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {/* 1. Member */}
          <section aria-labelledby="fees-member-title" className="rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
            <h3 id="fees-member-title" className="mb-4 flex items-center gap-2 text-base font-semibold tracking-display">
              <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[13px] font-bold text-accent-ink">1</span>
              Member
            </h3>

            {!memberId && <MemberPicker gymId={gymId} onPick={chooseMember} disabled={submitting} error={errors.member_id?.message} />}

            {memberId && infoLoading && !member && (
              <div role="status" aria-label={t('states.loading')} className="flex items-center gap-3 rounded-2xl bg-tile p-3">
                <span className="skeleton size-11 rounded-full" />
                <span className="flex flex-1 flex-col gap-2">
                  <span className="skeleton h-4 w-2/5 rounded-full" />
                  <span className="skeleton h-3 w-1/4 rounded-full" />
                </span>
              </div>
            )}

            {memberId && infoError && !member && (
              <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl bg-danger/10 p-4 text-sm">
                <p>{infoError}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    arrow={false}
                    magnetic={false}
                    icon={<RefreshCw className="size-4" aria-hidden="true" />}
                    onClick={() => setReloadKey((key) => key + 1)}
                  >
                    {t('actions.retry')}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={clearMember}>
                    Choose another member
                  </Button>
                </div>
              </div>
            )}

            {member && (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3">
                <MemberAvatar name={member.name} photoUrl={member.photo_url} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{member.name}</p>
                  <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                    <span className="font-mono tabular-nums text-accent">{member.roll_no}</span>
                    <span>{member.package ? `${member.package.name} - ${formatPKR(info?.monthly_rate ?? 0)}/month` : 'No package'}</span>
                    {(info?.admission_fee ?? 0) > 0 && <span>Admission {formatPKR(info?.admission_fee ?? 0)} (first month only)</span>}
                  </p>
                </div>
                <Badge variant={memberStatusVariant(member.status)} dot size="sm">
                  {MEMBER_STATUS_LABELS[member.status]}
                </Badge>
                {!initialMemberId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    icon={<X className="size-4" />}
                    aria-label="Choose another member"
                    magnetic={false}
                    onClick={clearMember}
                  />
                )}
              </div>
            )}

            {member && canReactivate && (
              <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">
                <input suppressHydrationWarning
                  type="checkbox"
                  checked={reactivateMember}
                  onChange={(event) => setReactivateMember(event.target.checked)}
                  className="mt-0.5 size-5 shrink-0 accent-[rgb(var(--accent))]"
                />
                <span>
                  <span className="block font-semibold">Reactivate this member</span>
                  <span className="block text-muted">
                    The member is {MEMBER_STATUS_LABELS[member.status].toLowerCase()}. Receiving fees can bring them back to active with the same roll number.
                  </span>
                </span>
              </label>
            )}
          </section>

          {/* 2. Months */}
          <section
            aria-labelledby="fees-months-title"
            className={cn('rounded-3xl border border-border/40 bg-surface p-4 sm:p-5', !memberId && 'opacity-60')}
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 id="fees-months-title" className="flex items-center gap-2 text-base font-semibold tracking-display">
                <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[13px] font-bold text-accent-ink">2</span>
                {t('fees.selectMonths')}
              </h3>
              {info && info.years.length > 1 && (
                <div role="group" aria-label="Fees year" className="flex flex-wrap gap-1.5 rounded-full bg-tile p-1">
                  {info.years.map((optionYear) => (
                    <button suppressHydrationWarning
                      key={optionYear}
                      type="button"
                      aria-pressed={year === optionYear}
                      onClick={() => setYear(optionYear)}
                      className={cn(
                        'h-10 rounded-full px-3 font-mono text-[13px] font-semibold tabular-nums transition-colors duration-300 ease-out-expo sm:h-8',
                        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                        year === optionYear ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                      )}
                    >
                      {optionYear}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!memberId && <p className="text-sm text-muted">Choose a member to see the months.</p>}

            {memberId && infoLoading && !grid && (
              <div role="status" aria-label={t('states.loading')} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {Array.from({ length: 12 }, (_, index) => (
                  <span key={index} className="skeleton h-[4.5rem] rounded-2xl" />
                ))}
              </div>
            )}

            {grid && (
              <>
                <div
                  role="group"
                  aria-label={`${t('fees.selectMonths')} ${grid.year}`}
                  aria-busy={infoLoading}
                  className={cn('grid grid-cols-3 gap-2 transition-opacity duration-300 sm:grid-cols-4', infoLoading && 'opacity-50')}
                >
                  {grid.months.map((cell) => {
                    const cellInfo = describeCell(cell, rate);
                    return (
                      <MonthCellButton
                        key={cell.month}
                        cell={cell}
                        info={cellInfo}
                        selected={pickedKeys.has(pickKey(cell))}
                        disabledByLimit={limitReached}
                        statusText={statusText}
                        onToggle={() => toggleMonth(cell, cellInfo)}
                      />
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-muted">
                    {rate > 0 ? 'Months with no fee yet can be paid in advance at the package rate.' : 'This member has no package, so only existing fee months can be paid.'}
                  </p>
                  <div className="flex gap-2">
                    <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={selectAllDue}>
                      Select all due
                    </Button>
                    {picked.length > 0 && (
                      <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={clearMonths}>
                        {t('actions.reset')}
                      </Button>
                    )}
                  </div>
                </div>
              </>
            )}

            {memberId && infoError && member && (
              <p role="alert" className="mt-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm">
                {infoError}
              </p>
            )}

            {errors.months?.message && (
              <p role="alert" className="mt-3 text-sm font-medium text-danger">
                {errors.months.message}
              </p>
            )}
          </section>

          {/* 3. Payment */}
          <section
            aria-labelledby="fees-payment-title"
            className={cn('rounded-3xl border border-border/40 bg-surface p-4 sm:p-5', picked.length === 0 && 'opacity-60')}
          >
            <h3 id="fees-payment-title" className="mb-4 flex items-center gap-2 text-base font-semibold tracking-display">
              <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[13px] font-bold text-accent-ink">3</span>
              Payment
            </h3>

            <div className="flex flex-col gap-4">
              <div>
                <p id="fees-method-label" className="mb-2 text-[13px] font-medium text-muted">
                  Paid by
                </p>
                <div role="radiogroup" aria-labelledby="fees-method-label" className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
                  {PAYMENT_METHODS.map((option) => {
                    const selected = method === option;
                    const Icon = METHOD_ICONS[option];
                    return (
                      <button suppressHydrationWarning
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={submitting}
                        onClick={() => setValue('method', option, { shouldValidate: true, shouldDirty: true })}
                        className={cn(
                          'flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-full border px-3 py-2 text-center text-sm font-semibold leading-tight transition-colors duration-300 ease-out-expo',
                          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                          selected ? 'border-accent bg-accent text-accent-ink' : 'border-border-gray/60 bg-tile text-white hover:border-border-gray',
                        )}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 break-words">{t(METHOD_KEYS[option])}</span>
                      </button>
                    );
                  })}
                </div>
                {errors.method?.message && <p className="mt-2 text-sm font-medium text-danger">{errors.method.message}</p>}
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
                <Input
                  label="Discount (PKR)"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  leftIcon={<Tag />}
                  disabled={picked.length === 0 || submitting}
                  error={friendlyNumberError(errors.discount?.message)}
                  {...register('discount', {
                    valueAsNumber: true,
                    onChange: () => {
                      amountTouched.current = false;
                    },
                  })}
                />
                <Input
                  label={`${t('fees.paidAmount')} now (PKR)`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  leftIcon={<Wallet />}
                  disabled={picked.length === 0 || submitting}
                  error={friendlyNumberError(errors.amount?.message)}
                  hint={amount > 0 && amount < payable ? 'Part payment: the rest stays due.' : undefined}
                  {...register('amount', {
                    valueAsNumber: true,
                    onChange: () => {
                      amountTouched.current = true;
                    },
                  })}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {DISCOUNT_PERCENTS.map((percent) => (
                  <button suppressHydrationWarning
                    key={percent}
                    type="button"
                    disabled={gross <= 0 || submitting}
                    onClick={() => applyPercent(percent)}
                    className={cn(
                      'h-11 rounded-full border border-border-gray/60 bg-tile px-4 text-[13px] font-semibold transition-colors duration-300 ease-out-expo sm:h-9',
                      'hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      'disabled:cursor-not-allowed disabled:opacity-50',
                    )}
                  >
                    {percent}% off
                  </button>
                ))}
                {discount > 0 && (
                  <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={clearDiscount}>
                    No discount
                  </Button>
                )}
                {amountTouched.current && amount !== payable && payable > 0 && (
                  <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={payFull}>
                    Pay full {formatPKR(payable)}
                  </Button>
                )}
              </div>

              {discountOnPartial && (
                <p role="status" className="rounded-2xl bg-warning/10 px-4 py-3 text-sm">
                  A discount can only be given when the selected months are paid in full.
                </p>
              )}

              <Input
                label="Note (optional)"
                maxLength={300}
                autoComplete="off"
                disabled={picked.length === 0 || submitting}
                error={errors.note?.message}
                {...register('note')}
              />
            </div>
          </section>
        </div>

        {/* Summary */}
        <aside aria-label="Summary" className="lg:sticky lg:top-24 lg:self-start">
          <div className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
            <h3 className="flex items-center gap-2 text-base font-semibold tracking-display">
              <CalendarCheck className="size-5 text-accent" aria-hidden="true" />
              Summary
            </h3>

            {member ? (
              <p className="text-sm">
                <span className="font-semibold">{member.name}</span>
                <span className="ms-2 font-mono text-[13px] tabular-nums text-accent">{member.roll_no}</span>
              </p>
            ) : (
              <p className="text-sm text-muted">No member chosen yet.</p>
            )}

            {sortedPicked.length > 0 ? (
              <ul className="flex flex-col gap-1.5" aria-label="Selected months">
                {sortedPicked.map((entry) => (
                  <li key={pickKey(entry)} className="flex flex-col gap-0.5 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span>
                        {monthLabelLong(entry.month)} {entry.year}
                        {entry.advance && <span className="ms-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Advance</span>}
                      </span>
                      <span className="font-mono tabular-nums">{formatPKR(entry.balance)}</span>
                    </div>
                    {entry.admission > 0 && (
                      <p className="font-mono text-[12px] tabular-nums text-muted">
                        Admission {formatPKR(entry.admission)} + Monthly {formatPKR(entry.balance - entry.admission)} = {formatPKR(entry.balance)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Tick the months to receive.</p>
            )}

            <dl className="flex flex-col gap-2 border-t border-border/40 pt-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Subtotal</dt>
                <dd className="font-mono tabular-nums">{formatPKR(gross)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Discount</dt>
                <dd className="font-mono tabular-nums">{discount > 0 ? `- ${formatPKR(discount)}` : formatPKR(0)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">{t('fees.payable')}</dt>
                <dd className="font-mono tabular-nums">{formatPKR(payable)}</dd>
              </div>
              {balanceLeft > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">{t('fees.balance')} after payment</dt>
                  <dd className="font-mono tabular-nums text-warning">{formatPKR(balanceLeft)}</dd>
                </div>
              )}
            </dl>

            <div className="rounded-2xl bg-accent p-4 text-accent-ink">
              <p className="text-[13px] font-semibold uppercase tracking-wide">Receiving now</p>
              <p className="mt-1 font-mono text-3xl font-semibold tabular-nums">{formatPKR(amount)}</p>
              <p className="mt-1 text-[13px]">{t(METHOD_KEYS[method])}</p>
            </div>

            {member?.expiry_date && (
              <p className="text-[13px] text-muted">
                Membership valid till <span className="font-mono tabular-nums text-text">{formatDate(member.expiry_date)}</span>. It is extended automatically when a month is paid in full.
              </p>
            )}

            <div className="flex flex-col gap-2">
              <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting} disabled={!canSubmit}>
                {amount > 0 ? `Receive ${formatPKR(amount)}` : t('actions.receiveFees')}
              </Button>
              {onCancel && (
                <Button type="button" variant="ghost" size="md" fullWidth arrow={false} magnetic={false} disabled={submitting} onClick={onCancel}>
                  {t('actions.cancel')}
                </Button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </form>
  );
}
