'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banknote, Check, Eye, MessageCircle, Phone, ShieldAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import { BELTS, MEMBER_TYPE_LABELS, PAYMENT_METHODS } from '@/constants/config';
import { t, type TranslationKey } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { admissionAmount, firstMonthAmount, monthlyAmount } from '@/lib/fees';
import { buildTelLink, buildWhatsAppLink, cn, formatDate, formatDateTime, formatPKR, todayKarachi } from '@/lib/utils';
import type { PaymentMethod } from '@/types/fee';
import type { BeltKey, MemberType } from '@/types/member';

/* ------------------------------ Types and constants ------------------------------ */

type AdmissionStatus = 'pending' | 'approved' | 'rejected';

interface PackageBrief {
  id: string;
  name: string;
  type: MemberType;
  price: number;
  duration_months: number;
  /** One-time fee added to the first month. Missing on old data and then counts as 0. */
  admission_fee?: number;
}

interface BatchBrief {
  id: string;
  name: string;
  type: MemberType;
}

/** One row of GET /api/admissions. `form` holds what the applicant typed. */
interface AdmissionItem {
  id: string;
  status: AdmissionStatus;
  created_at: string;
  reviewed_at: string | null;
  reject_reason: string | null;
  photo_url: string | null;
  member_id: string | null;
  roll_no: string | null;
  form: Record<string, unknown>;
  package: PackageBrief | null;
  batch: BatchBrief | null;
}

interface AdmissionsResponse {
  items: AdmissionItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<AdmissionStatus, number>;
  options?: { packages: PackageBrief[]; batches: BatchBrief[] };
}

interface ApproveResponse {
  roll_no?: string;
  member?: { id: string; roll_no: string; name: string };
  fee?: { receipt_no: string; paid: number; months: number } | null;
  welcome?: 'queued' | 'failed';
  warnings?: string[];
}

const PAGE_SIZE = 20;

const TABS: ReadonlyArray<{ key: AdmissionStatus; labelKey: TranslationKey }> = [
  { key: 'pending', labelKey: 'status.admission.pending' },
  { key: 'approved', labelKey: 'status.admission.approved' },
  { key: 'rejected', labelKey: 'status.admission.rejected' },
];

/** Chip colour of every admission status. */
const STATUS_VARIANT: Record<AdmissionStatus, BadgeVariant> = {
  pending: 'partial',
  approved: 'active',
  rejected: 'unpaid',
};

const METHOD_KEYS = {
  cash: 'payment.cash',
  easypaisa: 'payment.easypaisa',
  jazzcash: 'payment.jazzcash',
  bank: 'payment.bank',
} as const satisfies Record<PaymentMethod, TranslationKey>;

/* ------------------------------ Helpers ------------------------------ */

function text(form: Record<string, unknown>, key: string): string {
  const value = form[key];
  return typeof value === 'string' ? value.trim() : '';
}

function applicantType(item: AdmissionItem): MemberType {
  return text(item.form, 'type') === 'karate' ? 'karate' : 'gym';
}

/** "5 min ago", "3 h ago", "2 days ago", then the date. */
function timeAgo(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return formatDate(iso);
}

function Detail({ label, value, wide }: { label: string; value: string | null | undefined; wide?: boolean }) {
  return (
    <div className={cn('rounded-2xl bg-tile px-4 py-3', wide && 'sm:col-span-2')}>
      <dt className="text-[12px] font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium">{value && value.length > 0 ? value : '-'}</dd>
    </div>
  );
}

/* ------------------------------ Approve dialog ------------------------------ */

interface ApproveDialogProps {
  item: AdmissionItem | null;
  packages: readonly PackageBrief[];
  batches: readonly BatchBrief[];
  onClose: () => void;
  onDone: (result: ApproveResponse) => void;
}

function ApproveDialog({ item, packages, batches, onClose, onDone }: ApproveDialogProps) {
  const today = useMemo(() => todayKarachi(), []);

  const [joinDate, setJoinDate] = useState<string>(today);
  const [packageId, setPackageId] = useState<string>('');
  const [batchId, setBatchId] = useState<string>('');
  const [belt, setBelt] = useState<BeltKey>('white');
  const [receive, setReceive] = useState<boolean>(false);
  const [months, setMonths] = useState<number>(1);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [discountText, setDiscountText] = useState<string>('0');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  // Start every opening with what the applicant asked for.
  useEffect(() => {
    if (!item) return;
    const preferred = text(item.form, 'preferred_join_date');
    setJoinDate(preferred && preferred >= today ? preferred : today);
    setPackageId(text(item.form, 'package_id'));
    setBatchId(text(item.form, 'batch_id'));
    setBelt('white');
    setReceive(false);
    setMonths(1);
    setMethod('cash');
    setDiscountText('0');
    setError(null);
    setSaving(false);
  }, [item, today]);

  const type = item ? applicantType(item) : 'gym';
  const typePackages = useMemo(() => packages.filter((pkg) => pkg.type === type), [packages, type]);
  const typeBatches = useMemo(() => batches.filter((batch) => batch.type === type), [batches, type]);
  const chosen = packages.find((pkg) => pkg.id === packageId) ?? null;

  // Gym: Rs 1,000 first payment = Rs 200 admission + Rs 800 first month. The admission fee is charged once.
  const monthly = chosen ? monthlyAmount(chosen) : 0;
  const admission = chosen ? admissionAmount(chosen) : 0;
  const firstPayment = chosen ? firstMonthAmount(chosen) : 0;
  const maxMonths = chosen?.duration_months ?? 1;
  const safeMonths = Math.min(months, maxMonths);
  const gross = monthly * safeMonths + admission;
  const discount = Math.max(0, Math.floor(Number(discountText) || 0));
  const payable = Math.max(0, gross - discount);

  const packageOptions = useMemo<SelectOption[]>(
    () =>
      typePackages.map((pkg) => ({
        value: pkg.id,
        label: admissionAmount(pkg) > 0 ? `${pkg.name} - ${formatPKR(firstMonthAmount(pkg))} to join` : `${pkg.name} - ${formatPKR(pkg.price)}`,
      })),
    [typePackages],
  );
  const batchOptions = useMemo<SelectOption[]>(() => [{ value: '', label: 'No batch' }, ...typeBatches.map((batch) => ({ value: batch.id, label: batch.name }))], [typeBatches]);
  const monthOptions = useMemo<SelectOption[]>(
    () => Array.from({ length: maxMonths }, (_, index) => ({ value: String(index + 1), label: index === 0 ? '1 month' : `${index + 1} months` })),
    [maxMonths],
  );

  const submit = async (): Promise<void> => {
    if (!item) return;
    if (!packageId) {
      setError('Choose a package.');
      return;
    }
    if (receive && gross - discount < safeMonths) {
      setError('The discount is too large.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/admissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          id: item.id,
          join_date: joinDate,
          package_id: packageId,
          batch_id: batchId,
          ...(type === 'karate' ? { belt } : {}),
          ...(receive ? { receive_fee: { months: safeMonths, method, discount } } : {}),
        }),
      });
      const payload = (await response.json().catch(() => null)) as (ApproveResponse & { error?: unknown }) | null;
      if (!response.ok || !payload) {
        setError(typeof payload?.error === 'string' ? payload.error : 'Could not approve the admission. Please try again.');
        return;
      }
      onDone(payload);
    } catch {
      setError('Could not reach the server. Check your internet connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={item !== null}
      onClose={saving ? () => undefined : onClose}
      title={`${t('admissions.approveTitle')}${item ? `: ${text(item.form, 'name')}` : ''}`}
      description="A member with a new roll number is created, the first fees are added and a welcome message is queued."
      size="md"
      closeOnBackdrop={false}
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} disabled={saving} onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} loading={saving} onClick={() => void submit()}>
            {t('actions.approve')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {error && (
          <p role="alert" className="rounded-2xl border border-danger/50 bg-danger/10 px-4 py-3 text-sm">
            {error}
          </p>
        )}

        <Input label="Joining date" type="date" value={joinDate} onChange={(event) => setJoinDate(event.target.value)} />
        <Select label="Package" options={packageOptions} placeholderOption="Choose a package" value={packageId} onChange={(event) => setPackageId(event.target.value)} />
        {chosen && admission > 0 && (
          <p className="-mt-2 rounded-2xl bg-tile px-4 py-3 text-[13px] text-muted">
            First payment {formatPKR(firstPayment)} = admission {formatPKR(admission)} + first month {formatPKR(monthly)}. Every later month is {formatPKR(monthly)}.
          </p>
        )}
        {typeBatches.length > 0 && <Select label="Batch (optional)" options={batchOptions} value={batchId} onChange={(event) => setBatchId(event.target.value)} />}

        {type === 'karate' && (
          <div>
            <p id="approve-belt" className="mb-2 text-[13px] font-medium text-muted">
              Starting belt
            </p>
            <div role="radiogroup" aria-labelledby="approve-belt" className="flex flex-wrap gap-2">
              {BELTS.map((entry) => (
                <button suppressHydrationWarning
                  key={entry.key}
                  type="button"
                  role="radio"
                  aria-checked={belt === entry.key}
                  onClick={() => setBelt(entry.key)}
                  className={cn(
                    'flex h-10 items-center gap-2 rounded-full border px-3 text-[13px] font-semibold transition-colors duration-300 ease-out-expo',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                    belt === entry.key ? 'border-accent bg-tile' : 'border-border-gray/60 bg-tile hover:border-border-gray',
                  )}
                >
                  <span aria-hidden="true" className="size-3.5 rounded-full border border-border-gray" style={{ backgroundColor: entry.color }} />
                  {entry.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border/40 bg-tile p-4 text-sm">
          <input suppressHydrationWarning
            type="checkbox"
            checked={receive}
            disabled={!chosen || monthly <= 0}
            onChange={(event) => setReceive(event.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-[rgb(var(--accent))]"
          />
          <span>
            <span className="flex items-center gap-2 font-semibold">
              <Banknote className="size-4 text-accent" aria-hidden="true" />
              Receive the fee now
            </span>
            <span className="mt-1 block text-muted">Use this when the applicant pays at the gym while you approve. The money is recorded and a receipt is created.</span>
          </span>
        </label>

        {receive && chosen && (
          <div className="flex flex-col gap-4 rounded-2xl border border-border/40 p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {maxMonths > 1 && <Select label="Months to pay" options={monthOptions} value={String(safeMonths)} onChange={(event) => setMonths(Number(event.target.value))} />}
              <Input
                label="Discount (PKR)"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={discountText}
                onChange={(event) => setDiscountText(event.target.value)}
              />
            </div>

            <div>
              <p id="approve-method" className="mb-2 text-[13px] font-medium text-muted">
                Paid by
              </p>
              <div role="radiogroup" aria-labelledby="approve-method" className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
                {PAYMENT_METHODS.map((option) => (
                  <button suppressHydrationWarning
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={method === option}
                    onClick={() => setMethod(option)}
                    className={cn(
                      'min-h-11 min-w-0 rounded-full border px-3 py-2 text-center text-sm font-semibold leading-tight transition-colors duration-300 ease-out-expo',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      method === option ? 'border-accent bg-accent text-accent-ink' : 'border-border-gray/60 bg-tile text-white hover:border-border-gray',
                    )}
                  >
                    {t(METHOD_KEYS[option])}
                  </button>
                ))}
              </div>
            </div>

            <p className="flex items-center justify-between gap-3 rounded-2xl bg-accent px-4 py-3 text-accent-ink">
              <span className="text-sm font-semibold">Receiving now</span>
              <span className="font-mono text-xl font-semibold tabular-nums">
                {formatPKR(payable)}
              </span>
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------ Reject dialog ------------------------------ */

function RejectDialog({ item, onClose, onDone }: { item: AdmissionItem | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (item) {
      setReason('');
      setError(null);
      setSaving(false);
    }
  }, [item]);

  const submit = async (): Promise<void> => {
    if (!item) return;
    if (reason.trim().length < 3) {
      setError('Please give a reason (at least 3 characters).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/admissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', id: item.id, reason: reason.trim() }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
        setError(typeof payload?.error === 'string' ? payload.error : 'Could not reject the admission. Please try again.');
        return;
      }
      onDone();
    } catch {
      setError('Could not reach the server. Check your internet connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={item !== null}
      onClose={saving ? () => undefined : onClose}
      title={`${t('actions.reject')}${item ? `: ${text(item.form, 'name')}` : ''}`}
      description="The reason is saved with the request. Nothing is sent to the applicant."
      size="sm"
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} disabled={saving} onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" variant="danger" size="md" arrow={false} magnetic={false} loading={saving} onClick={() => void submit()}>
            {t('actions.reject')}
          </Button>
        </div>
      }
    >
      <Input label="Reason" autoComplete="off" maxLength={300} value={reason} error={error ?? undefined} onChange={(event) => setReason(event.target.value)} />
    </Modal>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function AdmissionsPage() {
  const router = useRouter();
  const { role, loading: authLoading } = useAuth();
  const isTrainer = !authLoading && role === 'trainer';

  const [tab, setTab] = useState<AdmissionStatus>('pending');
  const [page, setPage] = useState<number>(1);
  const [data, setData] = useState<AdmissionsResponse | null>(null);
  const [options, setOptions] = useState<{ packages: PackageBrief[]; batches: BatchBrief[] }>({ packages: [], batches: [] });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdmissionItem | null>(null);
  const [approveItem, setApproveItem] = useState<AdmissionItem | null>(null);
  const [rejectItem, setRejectItem] = useState<AdmissionItem | null>(null);

  const requestRef = useRef<number>(0);

  const load = useCallback(async (): Promise<void> => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ status: tab, page: String(page), pageSize: String(PAGE_SIZE), options: '1' });
      const response = await fetch(`/api/admissions?${params.toString()}`, { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as (AdmissionsResponse & { error?: unknown }) | null;
      if (requestId !== requestRef.current) return;

      if (!response.ok || !payload || !Array.isArray(payload.items)) {
        setError(typeof payload?.error === 'string' ? payload.error : 'Could not load the admissions. Check your connection and try again.');
        setLoading(false);
        return;
      }
      setData(payload);
      if (payload.options) setOptions(payload.options);
      setError(null);
      setLoading(false);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not reach the server. Check your internet connection and try again.');
      setLoading(false);
    }
  }, [tab, page]);

  useEffect(() => {
    if (authLoading || isTrainer) return;
    void load();
  }, [authLoading, isTrainer, load]);

  /* ---- Results of the dialogs ---- */

  const handleApproved = (result: ApproveResponse): void => {
    const name = approveItem ? text(approveItem.form, 'name') : '';
    const roll = result.roll_no ?? result.member?.roll_no ?? '';
    const message = t('admissions.approved', { roll });

    const action = result.fee?.receipt_no
      ? { label: t('fees.receipt'), onClick: () => router.push(`/fees/receipt/${encodeURIComponent(result.fee?.receipt_no ?? '')}`) }
      : result.member
        ? { label: 'Member', onClick: () => router.push(`/members/${result.member?.id ?? ''}`) }
        : undefined;
    toast.success(name ? `${name}: ${message}` : message, action ? { action } : undefined);
    for (const warning of result.warnings ?? []) toast.warning(warning);
    if (result.welcome === 'failed') toast.warning('The welcome message could not be queued (no valid phone number).');

    setApproveItem(null);
    setDetail(null);
    void load();
  };

  const handleRejected = (): void => {
    toast.success(t('admissions.rejected'));
    setRejectItem(null);
    setDetail(null);
    void load();
  };

  /* ---- Table ---- */

  const columns = useMemo<TableColumn<AdmissionItem>[]>(
    () => [
      {
        key: 'applicant',
        header: 'Applicant',
        primary: true,
        className: 'min-w-[14rem]',
        cell: (item) => (
          <div className="flex min-w-0 items-center gap-3">
            <MemberAvatar name={text(item.form, 'name') || '-'} photoUrl={item.photo_url} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{text(item.form, 'name') || '-'}</p>
              <p className="font-mono text-[13px] tabular-nums text-muted">
                {text(item.form, 'phone')}
              </p>
            </div>
          </div>
        ),
      },
      {
        key: 'type',
        header: 'Program',
        cell: (item) => <Badge variant="outline">{MEMBER_TYPE_LABELS[applicantType(item)]}</Badge>,
      },
      {
        key: 'status',
        header: 'Status',
        hideOnMobile: true,
        cell: (item) => (
          <Badge variant={STATUS_VARIANT[item.status]} size="sm">
            {t(`status.admission.${item.status}` as TranslationKey)}
          </Badge>
        ),
      },
      {
        key: 'package',
        header: 'Package',
        hideOnMobile: true,
        cell: (item) => (item.package ? `${item.package.name} - ${formatPKR(item.package.price)}` : '-'),
      },
      {
        key: 'when',
        header: tab === 'pending' ? 'Received' : 'Reviewed',
        cell: (item) => (
          <span title={formatDateTime(tab === 'pending' ? item.created_at : (item.reviewed_at ?? item.created_at))}>
            {timeAgo(tab === 'pending' ? item.created_at : (item.reviewed_at ?? item.created_at))}
          </span>
        ),
      },
      ...(tab === 'approved'
        ? [
            {
              key: 'roll',
              header: 'Roll number',
              mono: true,
              cell: (item: AdmissionItem) => item.roll_no ?? '-',
            } satisfies TableColumn<AdmissionItem>,
          ]
        : []),
      ...(tab === 'rejected'
        ? [
            {
              key: 'reason',
              header: 'Reason',
              hideOnMobile: true,
              cell: (item: AdmissionItem) => <span className="line-clamp-2 max-w-xs">{item.reject_reason ?? '-'}</span>,
            } satisfies TableColumn<AdmissionItem>,
          ]
        : []),
      {
        key: 'actions',
        header: 'Quick actions',
        align: 'end',
        mobileLabel: 'Actions',
        cell: (item) => {
          const label = text(item.form, 'name') || 'applicant';
          const tel = buildTelLink(text(item.form, 'phone'));
          const whatsapp = buildWhatsAppLink(text(item.form, 'whatsapp') || text(item.form, 'phone'));
          return (
            <div
              role="group"
              aria-label={`Actions for ${label}`}
              className="flex items-center justify-end gap-1"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                magnetic={false}
                icon={<Eye className="size-4" />}
                aria-label={`View details of ${label}`}
                onClick={() => setDetail(item)}
              />
              {tel && <Button href={tel} variant="ghost" size="sm" iconOnly icon={<Phone className="size-4" />} aria-label={`${t('actions.call')} ${label}`} magnetic={false} />}
              {whatsapp && (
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
              {item.status === 'pending' && (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    arrow={false}
                    magnetic={false}
                    icon={<Check className="size-4" aria-hidden="true" />}
                    onClick={() => setApproveItem(item)}
                  >
                    {t('actions.approve')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    magnetic={false}
                    icon={<X className="size-4" />}
                    aria-label={`${t('actions.reject')} ${label}`}
                    onClick={() => setRejectItem(item)}
                  />
                </>
              )}
            </div>
          );
        },
      },
    ],
    [tab],
  );

  /* Trainers do not handle admissions (the middleware redirects them). */
  if (isTrainer) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
        <ShieldAlert className="size-8 text-accent" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-display">Admissions are handled by the owner and reception</h1>
        <Button href="/attendance" variant="secondary" size="md" arrow={false} magnetic={false}>
          {t('nav.attendance')}
        </Button>
      </div>
    );
  }

  const counts = data?.counts ?? { pending: 0, approved: 0, rejected: 0 };
  const detailForm = detail?.form ?? {};
  const detailType = detail ? applicantType(detail) : 'gym';

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('admissions.title')}</h1>
        <p className="mt-2 text-muted" aria-live="polite">
          {tab === 'pending' ? t('admissions.pendingHint') : `${data?.total ?? 0} ${data?.total === 1 ? 'request' : 'requests'}`}
        </p>
      </header>

      <div role="tablist" aria-label="Admission status" className="grid w-full max-w-xl grid-cols-3 gap-1.5 rounded-full bg-tile p-1.5">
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
                'flex h-11 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo sm:h-10',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
              )}
            >
              {t(entry.labelKey)}
              <span
                className={cn(
                  'min-w-6 rounded-full px-1.5 font-mono text-[12px] tabular-nums',
                  selected ? 'bg-near-black/15' : 'bg-near-black/40',
                  entry.key === 'pending' && counts.pending > 0 && !selected && 'bg-accent text-accent-ink',
                )}
              >
                {counts[entry.key]}
              </span>
            </button>
          );
        })}
      </div>

      <Table<AdmissionItem>
        caption={`${t('admissions.title')} - ${t(TABS.find((entry) => entry.key === tab)?.labelKey ?? 'status.admission.pending')}`}
        columns={columns}
        rows={data?.items ?? []}
        getRowId={(item) => item.id}
        loading={loading}
        error={error}
        onRetry={() => void load()}
        onRowClick={(item) => setDetail(item)}
        emptyTitle={tab === 'pending' ? t('admissions.none') : t('states.empty')}
        emptyHint={tab === 'pending' ? 'New applications from the website appear here.' : t('states.emptyHint')}
        pagination={{ page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage }}
      />

      {/* Details drawer */}
      <Modal
        open={detail !== null && approveItem === null && rejectItem === null}
        onClose={() => setDetail(null)}
        title={detail ? text(detailForm, 'name') || '-' : ''}
        label={detail ? t(`status.admission.${detail.status}` as TranslationKey) : undefined}
        description={detail ? `${t('admissions.receivedOn', { date: formatDateTime(detail.created_at) })}` : undefined}
        variant="drawer"
        size="lg"
        footer={
          detail ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {buildTelLink(text(detailForm, 'phone')) && (
                  <Button
                    href={buildTelLink(text(detailForm, 'phone')) ?? undefined}
                    variant="secondary"
                    size="md"
                    arrow={false}
                    magnetic={false}
                    icon={<Phone className="size-4" aria-hidden="true" />}
                  >
                    {t('actions.call')}
                  </Button>
                )}
                {buildWhatsAppLink(text(detailForm, 'whatsapp') || text(detailForm, 'phone')) && (
                  <Button
                    href={buildWhatsAppLink(text(detailForm, 'whatsapp') || text(detailForm, 'phone')) ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="white"
                    size="md"
                    arrow={false}
                    magnetic={false}
                    icon={<MessageCircle className="size-4" aria-hidden="true" />}
                  >
                    {t('actions.whatsapp')}
                  </Button>
                )}
              </div>
              {detail.status === 'pending' && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="danger" size="md" arrow={false} magnetic={false} onClick={() => setRejectItem(detail)}>
                    {t('actions.reject')}
                  </Button>
                  <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} onClick={() => setApproveItem(detail)}>
                    {t('actions.approve')}
                  </Button>
                </div>
              )}
              {detail.status === 'approved' && detail.member_id && (
                <Button href={`/members/${detail.member_id}`} variant="primary" size="md" arrow={false} magnetic={false}>
                  {detail.roll_no ? `Open ${detail.roll_no}` : 'Open member'}
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {detail && (
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-4">
              <MemberAvatar name={text(detailForm, 'name') || '-'} photoUrl={detail.photo_url} className="size-24 text-2xl" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{MEMBER_TYPE_LABELS[detailType]}</Badge>
                  <Badge variant={STATUS_VARIANT[detail.status]} size="sm">
                    {t(`status.admission.${detail.status}` as TranslationKey)}
                  </Badge>
                </div>
                <p className="mt-2 font-mono text-lg font-semibold tabular-nums">
                  {text(detailForm, 'phone')}
                </p>
                {detail.status === 'approved' && detail.roll_no && <p className="mt-1 font-mono text-sm tabular-nums text-accent">{detail.roll_no}</p>}
              </div>
            </div>

            {detail.status === 'rejected' && detail.reject_reason && (
              <p role="status" className="rounded-2xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
                <span className="font-semibold">Reason: </span>
                {detail.reject_reason}
              </p>
            )}
            {text(detailForm, 'medical_note') && (
              <p role="status" className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
                <span className="font-semibold">Medical note: </span>
                {text(detailForm, 'medical_note')}
              </p>
            )}

            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail
                label="Package"
                value={
                  detail.package
                    ? admissionAmount(detail.package) > 0
                      ? `${detail.package.name} - ${formatPKR(firstMonthAmount(detail.package))} to join, then ${formatPKR(monthlyAmount(detail.package))} a month`
                      : `${detail.package.name} - ${formatPKR(detail.package.price)}`
                    : null
                }
              />
              <Detail label="Batch" value={detail.batch?.name} />
              <Detail label="Preferred start" value={text(detailForm, 'preferred_join_date') ? formatDate(text(detailForm, 'preferred_join_date')) : null} />
              {detailType === 'karate' && <Detail label="Guardian" value={text(detailForm, 'guardian_name')} />}
              <Detail label="WhatsApp" value={text(detailForm, 'whatsapp')} />
              {detailType === 'karate' && (
                <Detail label="Gender" value={text(detailForm, 'gender') ? (text(detailForm, 'gender') === 'female' ? t('terms.female') : t('terms.male')) : null} />
              )}
              <Detail label="Date of birth" value={text(detailForm, 'dob') ? formatDate(text(detailForm, 'dob')) : null} />
              <Detail label="CNIC / B-Form" value={text(detailForm, 'cnic')} />
              <Detail label="Address" value={text(detailForm, 'address')} wide />
              <Detail label="Emergency contact" value={[text(detailForm, 'emergency_contact_name'), text(detailForm, 'emergency_contact_phone')].filter(Boolean).join(' - ')} wide />
              <Detail label="Notes" value={text(detailForm, 'notes')} wide />
            </dl>
          </div>
        )}
      </Modal>

      <ApproveDialog item={approveItem} packages={options.packages} batches={options.batches} onClose={() => setApproveItem(null)} onDone={handleApproved} />
      <RejectDialog item={rejectItem} onClose={() => setRejectItem(null)} onDone={handleRejected} />
    </div>
  );
}
