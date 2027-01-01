'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  IdCard,
  MessageCircle,
  Pencil,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  UserRoundX,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { MemberForm } from '@/components/forms/MemberForm';
import { Badge, memberStatusVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import {
  BELTS,
  EXPIRING_SOON_DAYS,
  FEE_STATUS_LABELS,
  GENDER_LABELS,
  MEMBER_STATUS_LABELS,
  MEMBER_TYPE_LABELS,
} from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { inactiveDays, visitCrossesMidnight, visitDurationLabel } from '@/lib/attendance';
import { addMonthsToDay, build12MonthGrid, monthLabelLong, monthLabelShort, nextExpiry, outstandingAmount } from '@/lib/fees';
import { createClient } from '@/lib/supabase/client';
import {
  buildTelLink,
  buildWhatsAppLink,
  cn,
  daysBetween,
  formatClock,
  formatDate,
  formatDuration,
  formatPKR,
  formatTime,
  todayKarachi,
} from '@/lib/utils';
import type { AttendanceRecord } from '@/types/attendance';
import type { FeeCellStatus, FeeMonthCell, FeeRow } from '@/types/fee';
import type { Batch, BeltKey, Member, MemberWithRelations, Package } from '@/types/member';

/* ------------------------------ Constants and types ------------------------------ */

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, guardian_name, phone, whatsapp, cnic, address, dob, gender, emergency_contact_name, emergency_contact_phone, medical_note, photo_url, package_id, batch_id, belt, join_date, expiry_date, status, last_attendance_date, inactive_since, inactive_reason, auto_inactive_exempt, notes, created_at, updated_at';
const MEMBER_SELECT = `${MEMBER_COLUMNS}, package:packages(*), batch:batches(*)`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HEATMAP_WEEKS = 26;
const RECENT_VISITS = 8;

interface BeltExam {
  id: string;
  from_belt: BeltKey;
  to_belt: BeltKey;
  date: string;
  result: 'pass' | 'fail' | 'pending';
  note: string | null;
}

interface ProfileData {
  member: MemberWithRelations;
  fees: FeeRow[];
  attendance: AttendanceRecord[];
  exams: BeltExam[];
  packages: Package[];
  batches: Batch[];
}

type LoadState = { kind: 'loading' } | { kind: 'ready'; data: ProfileData } | { kind: 'missing' } | { kind: 'error' };

/* ------------------------------ Date helpers ------------------------------ */

/** Adds days to a "YYYY-MM-DD" day. */
function addDays(day: string, amount: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + amount)).toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday. */
function mondayIndex(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return (new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, date ?? 1)).getUTCDay() + 6) % 7;
}

function ageInYears(dob: string, today: string): number {
  return Math.max(0, Math.floor(daysBetween(dob, today) / 365.25));
}

/* ------------------------------ Small building blocks ------------------------------ */

function Card({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-3xl border border-border/40 bg-surface p-5 sm:p-6', className)} aria-label={title}>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-display">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function Detail({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className={cn('mt-0.5 break-words font-medium', mono && 'font-mono tabular-nums')}>{children}</dd>
    </div>
  );
}

function BeltChip({ belt }: { belt: BeltKey }) {
  const info = BELTS.find((item) => item.key === belt);
  if (!info) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold"
      style={{ backgroundColor: info.color, color: info.ink }}
    >
      {info.label} belt
    </span>
  );
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite" aria-label="Loading the member">
      <div className="skeleton h-48" />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="skeleton h-72" />
        <div className="skeleton h-72" />
      </div>
      <div className="skeleton h-64" />
    </div>
  );
}

function StatePanel({
  icon,
  title,
  body,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
      <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent [&>svg]:size-7">
        {icon}
      </span>
      <div className="max-w-md">
        <h1 className="text-xl font-semibold tracking-display">{title}</h1>
        <p className="mt-2 text-sm text-muted">{body}</p>
      </div>
      {children}
    </div>
  );
}

/* ------------------------------ Fee grid ------------------------------ */

const CELL_STYLES: Record<FeeCellStatus, string> = {
  paid: 'border-accent/40 bg-accent text-accent-ink',
  unpaid: 'border-danger/60 bg-danger/10 text-text',
  partial: 'border-warning/60 bg-warning/10 text-text',
  waived: 'border-border/40 bg-tile text-muted',
  not_due: 'border-border/30 border-dashed bg-transparent text-muted',
};

function FeeCell({ cell, memberId, admissionNote }: { cell: FeeMonthCell; memberId: string; admissionNote: string | null }) {
  const statusText = cell.status === 'not_due' ? 'Not due' : FEE_STATUS_LABELS[cell.status];
  const detail =
    cell.status === 'unpaid' || cell.status === 'partial'
      ? formatPKR(Math.max(0, cell.amount - cell.discount - cell.paid_amount))
      : cell.status === 'paid'
        ? formatPKR(cell.paid_amount)
        : '';
  const label = `${monthLabelLong(cell.month)} ${cell.year}: ${statusText}${detail ? `, ${detail}` : ''}${admissionNote && cell.fee ? ` (${admissionNote})` : ''}`;
  const body = (
    <>
      <span className="text-[13px] font-semibold tracking-wide">{monthLabelShort(cell.month)}</span>
      <span className="text-[11px] opacity-80">{statusText}</span>
      <span className="font-mono text-[11px] tabular-nums">{detail || ' '}</span>
      {admissionNote && cell.fee ? <span className="text-[10px] leading-tight opacity-80">{admissionNote}</span> : null}
    </>
  );
  const base = cn('flex min-h-[4.5rem] flex-col items-center justify-center gap-0.5 rounded-2xl border px-1 py-2 text-center', CELL_STYLES[cell.status]);

  // Paid and waived months are done; every other month opens the fees screen to receive money.
  if (cell.status === 'paid' || cell.status === 'waived') {
    return (
      <li>
        <div className={base} title={label} aria-label={label} role="img">
          {body}
        </div>
      </li>
    );
  }
  return (
    <li>
      <Link
        href={`/fees?member=${memberId}&month=${cell.month}&year=${cell.year}`}
        title={`${label}. Receive fees`}
        aria-label={`${label}. Receive fees`}
        className={cn(
          base,
          'transition-transform duration-300 ease-out-expo hover:-translate-y-0.5 hover:border-accent',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        )}
      >
        {body}
      </Link>
    </li>
  );
}

function FeeGridCard({
  fees,
  memberId,
  joinDate,
  admissionFee,
}: {
  fees: readonly FeeRow[];
  memberId: string;
  /** Join day "YYYY-MM-DD". The first month (join month) includes the one-time admission fee. */
  joinDate: string;
  admissionFee: number;
}) {
  const currentYear = Number(todayKarachi().slice(0, 4));
  const years = useMemo(() => {
    const set = new Set<number>([currentYear, ...fees.map((fee) => fee.year)]);
    return [...set].sort((a, b) => a - b);
  }, [fees, currentYear]);
  const [year, setYear] = useState<number>(currentYear);

  const grid = useMemo(() => build12MonthGrid(fees, year), [fees, year]);
  const paidInYear = useMemo(() => fees.filter((fee) => fee.year === year).reduce((sum, fee) => sum + fee.paid_amount, 0), [fees, year]);
  const owed = useMemo(() => outstandingAmount(fees), [fees]);
  const index = years.indexOf(year);
  const joinYear = Number(joinDate.slice(0, 4));
  const joinMonth = Number(joinDate.slice(5, 7));

  return (
    <Card
      title={t('members.feesGrid', { year })}
      action={
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            icon={<ChevronLeft className="size-4" />}
            aria-label="Previous year"
            magnetic={false}
            disabled={index <= 0}
            onClick={() => setYear(years[index - 1] ?? year)}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            icon={<ChevronRight className="size-4" />}
            aria-label="Next year"
            magnetic={false}
            disabled={index >= years.length - 1}
            onClick={() => setYear(years[index + 1] ?? year)}
          />
        </div>
      }
    >
      <dl className="mb-4 grid grid-cols-2 gap-3 rounded-3xl bg-tile p-4 text-sm">
        <div>
          <dt className="text-[13px] text-muted">Paid in {year}</dt>
          <dd className="mt-0.5 font-mono font-semibold tabular-nums">{formatPKR(paidInYear)}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-muted">Total due now</dt>
          <dd className={cn('mt-0.5 font-mono font-semibold tabular-nums', owed > 0 && 'text-danger')}>{formatPKR(owed)}</dd>
        </div>
      </dl>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
        {grid.months.map((cell) => (
          <FeeCell
            key={`${cell.year}-${cell.month}`}
            cell={cell}
            memberId={memberId}
            admissionNote={
              admissionFee > 0 && cell.year === joinYear && cell.month === joinMonth ? `incl. ${formatPKR(admissionFee)} admission` : null
            }
          />
        ))}
      </ul>
      <p className="mt-3 text-[13px] text-muted">Tap a month that is not paid to receive fees for it.</p>
    </Card>
  );
}

/* ------------------------------ Attendance ------------------------------ */

function heatClass(count: number): string {
  if (count <= 0) return 'bg-tile';
  if (count === 1) return 'bg-accent/45';
  if (count === 2) return 'bg-accent/75';
  return 'bg-accent';
}

function AttendanceCard({ attendance, member }: { attendance: readonly AttendanceRecord[]; member: Member }) {
  const today = todayKarachi();

  const heat = useMemo(() => {
    const counts = new Map<string, number>();
    for (const visit of attendance) counts.set(visit.date, (counts.get(visit.date) ?? 0) + 1);

    const start = addDays(today, -mondayIndex(today) - (HEATMAP_WEEKS - 1) * 7);
    const cells = Array.from({ length: HEATMAP_WEEKS * 7 }, (_, offset) => {
      const day = addDays(start, offset);
      return { day, count: counts.get(day) ?? 0, future: day > today };
    });
    const total = cells.reduce((sum, cell) => sum + cell.count, 0);
    const last30Start = addDays(today, -29);
    const last30 = cells.filter((cell) => cell.day >= last30Start).reduce((sum, cell) => sum + cell.count, 0);
    return { cells, total, last30 };
  }, [attendance, today]);

  const averageMinutes = useMemo(() => {
    const done = attendance.filter((visit) => visit.duration_minutes !== null);
    if (done.length === 0) return null;
    return Math.round(done.reduce((sum, visit) => sum + (visit.duration_minutes ?? 0), 0) / done.length);
  }, [attendance]);

  const recent = attendance.slice(0, RECENT_VISITS);
  const absent = inactiveDays(member, today);

  return (
    <Card title="Attendance" className="lg:col-span-2">
      <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Visits (last 30 days)', value: String(heat.last30) },
          { label: `Visits (${HEATMAP_WEEKS} weeks)`, value: String(heat.total) },
          { label: 'Average stay', value: averageMinutes === null ? '-' : formatDuration(averageMinutes) },
          {
            label: 'Days since last visit',
            value: member.last_attendance_date ? String(absent) : 'Never came',
          },
        ].map((item) => (
          <div key={item.label} className="rounded-3xl bg-tile p-4">
            <dt className="text-[13px] text-muted">{item.label}</dt>
            <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums">{item.value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-6 xl:grid-cols-[auto_1fr]">
        <div>
          <div className="overflow-x-auto pb-2">
            <div
              role="img"
              aria-label={`Attendance heatmap: ${heat.total} visits in the last ${HEATMAP_WEEKS} weeks`}
              className="grid w-max grid-flow-col grid-rows-7 gap-1"
            >
              {heat.cells.map((cell) => (
                <span
                  key={cell.day}
                  title={cell.future ? undefined : `${formatDate(cell.day)}: ${cell.count} ${cell.count === 1 ? 'visit' : 'visits'}`}
                  className={cn('size-3.5 rounded-[4px]', cell.future ? 'bg-transparent' : heatClass(cell.count))}
                />
              ))}
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[12px] text-muted" aria-hidden="true">
            Less
            {[0, 1, 2, 3].map((level) => (
              <span key={level} className={cn('size-3 rounded-[3px]', heatClass(level))} />
            ))}
            More
          </div>
        </div>

        <div className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold">Last visits</h3>
          {recent.length === 0 ? (
            <p className="rounded-3xl bg-tile p-4 text-sm text-muted">No visits yet. Visits appear here after the first card scan.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border/30">
              {recent.map((visit) => {
                // Inside now = an open visit that started in the last 12 hours, even if it started yesterday (a session past midnight).
                const inside =
                  visit.check_out_time === null && new Date(visit.check_in_time).getTime() > Date.now() - 12 * 3_600_000;
                const nextDay = visitCrossesMidnight(visit.check_in_time, visit.check_out_time);
                return (
                  <li key={visit.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
                    <span className="font-medium">{formatDate(visit.date)}</span>
                    <span className="font-mono tabular-nums text-muted">
                      {formatTime(visit.check_in_time)} - {visit.check_out_time ? formatTime(visit.check_out_time) : '...'}
                      {nextDay ? <span className="ml-1.5 text-[12px]">(next day)</span> : null}
                    </span>
                    <span className="flex items-center gap-2">
                      {inside ? (
                        <Badge variant="active" size="sm" dot pulse>
                          Inside now
                        </Badge>
                      ) : (
                        <span className="font-mono tabular-nums">{visitDurationLabel(visit)}</span>
                      )}
                      {visit.auto_checkout && (
                        <Badge variant="outline" size="sm">
                          Auto
                        </Badge>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------ Belt history ------------------------------ */

const EXAM_VARIANT = { pass: 'active', fail: 'unpaid', pending: 'frozen' } as const;
const EXAM_LABEL = { pass: 'Passed', fail: 'Failed', pending: 'Pending' } as const;

function BeltCard({ member, exams }: { member: Member; exams: readonly BeltExam[] }) {
  return (
    <Card title="Belt history" action={member.belt ? <BeltChip belt={member.belt} /> : undefined}>
      {exams.length === 0 ? (
        <p className="rounded-3xl bg-tile p-4 text-sm text-muted">No belt exams recorded yet.</p>
      ) : (
        <ol className="relative flex flex-col gap-4 border-l border-border/40 pl-5">
          {exams.map((exam) => (
            <li key={exam.id} className="relative">
              <span aria-hidden="true" className="absolute -left-[1.65rem] top-1.5 size-2.5 rounded-full bg-accent" />
              <p className="font-mono text-[13px] tabular-nums text-muted">{formatDate(exam.date)}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <BeltChip belt={exam.from_belt} />
                <span aria-hidden="true">&rarr;</span>
                <BeltChip belt={exam.to_belt} />
                <Badge variant={EXAM_VARIANT[exam.result]} size="sm">
                  {EXAM_LABEL[exam.result]}
                </Badge>
              </div>
              {exam.note && <p className="mt-1 text-sm text-muted">{exam.note}</p>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function MemberProfilePage() {
  const params = useParams<{ id: string }>();
  const memberId = params.id;
  const { profile, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = useState<boolean>(false);
  const [editOpen, setEditOpen] = useState<boolean>(false);
  const [freezeOpen, setFreezeOpen] = useState<boolean>(false);
  const [exemptOpen, setExemptOpen] = useState<boolean>(false);
  const [reactivateOpen, setReactivateOpen] = useState<boolean>(false);
  const [newExpiry, setNewExpiry] = useState<string>('');

  const load = useCallback(
    async (quiet = false): Promise<void> => {
      if (!gymId) return;
      if (!UUID_PATTERN.test(memberId)) {
        setState({ kind: 'missing' });
        return;
      }
      if (!quiet) setState({ kind: 'loading' });

      const supabase = createClient();
      const heatStart = addDays(todayKarachi(), -HEATMAP_WEEKS * 7);

      const memberResult = await supabase
        .from('members')
        .select(MEMBER_SELECT)
        .eq('id', memberId)
        .eq('gym_id', gymId)
        .maybeSingle();

      if (memberResult.error) {
        setState({ kind: 'error' });
        return;
      }
      if (!memberResult.data) {
        setState({ kind: 'missing' });
        return;
      }
      const member = memberResult.data as unknown as MemberWithRelations;

      const [feesResult, attendanceResult, examsResult, packagesResult, batchesResult] = await Promise.all([
        supabase.from('fees').select('*').eq('member_id', memberId).eq('gym_id', gymId).order('year').order('month'),
        supabase
          .from('attendance')
          .select('*')
          .eq('member_id', memberId)
          .eq('gym_id', gymId)
          .gte('date', heatStart)
          .order('check_in_time', { ascending: false })
          .limit(2000),
        member.type === 'karate'
          ? supabase
              .from('belt_exams')
              .select('id, from_belt, to_belt, date, result, note')
              .eq('member_id', memberId)
              .eq('gym_id', gymId)
              .order('date', { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        supabase.from('packages').select('*').eq('gym_id', gymId).eq('type', member.type).order('sort_order'),
        supabase.from('batches').select('*').eq('gym_id', gymId).eq('type', member.type).order('start_time'),
      ]);

      if (feesResult.error || attendanceResult.error || examsResult.error || packagesResult.error || batchesResult.error) {
        setState({ kind: 'error' });
        return;
      }

      setState({
        kind: 'ready',
        data: {
          member,
          fees: (feesResult.data ?? []) as FeeRow[],
          attendance: (attendanceResult.data ?? []) as AttendanceRecord[],
          exams: (examsResult.data ?? []) as BeltExam[],
          packages: (packagesResult.data ?? []) as Package[],
          batches: (batchesResult.data ?? []) as Batch[],
        },
      });
    },
    [gymId, memberId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** Sends one change to PATCH /api/members. Returns true when it was saved. */
  const sendChange = async (body: Record<string, unknown>, successMessage: string): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await fetch('/api/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: memberId, ...body }),
      });
      let payload: { error?: unknown } | null = null;
      try {
        payload = (await response.json()) as { error?: unknown };
      } catch {
        payload = null;
      }
      if (!response.ok) {
        toast.error(typeof payload?.error === 'string' ? payload.error : 'Could not save the change. Please try again.');
        return false;
      }
      toast.success(successMessage);
      await load(true);
      return true;
    } catch {
      toast.error('Could not reach the server. Check your internet connection.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const backLink = (
    <Link
      href="/members"
      className="inline-flex w-fit items-center gap-2 rounded-full text-sm text-muted transition-colors hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t('members.title')}
    </Link>
  );

  if (authLoading || state.kind === 'loading') {
    return (
      <div className="flex flex-col gap-5">
        {backLink}
        <PageSkeleton />
      </div>
    );
  }

  if (state.kind === 'missing') {
    return (
      <div className="flex flex-col gap-5">
        {backLink}
        <StatePanel icon={<UserRoundX />} title="Member not found" body="This member does not exist, or it belongs to another gym.">
          <Button href="/members" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('members.title')}
          </Button>
        </StatePanel>
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div className="flex flex-col gap-5">
        {backLink}
        <StatePanel icon={<RefreshCw />} title={t('states.error')} body={t('states.errorHint')}>
          <Button type="button" variant="primary" size="md" onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </StatePanel>
      </div>
    );
  }

  const { member, fees, attendance, exams, packages, batches } = state.data;
  const today = todayKarachi();
  const daysLeft = member.expiry_date ? daysBetween(today, member.expiry_date) : null;
  const expiringSoon = member.status === 'active' && daysLeft !== null && daysLeft >= 0 && daysLeft <= EXPIRING_SOON_DAYS;
  const owes = outstandingAmount(fees) > 0;
  const canFreeze = member.status === 'active' || member.status === 'frozen';
  const canReactivate = member.status === 'inactive' || member.status === 'expired';
  const tel = buildTelLink(member.phone);
  const whatsapp = buildWhatsAppLink(member.whatsapp ?? member.phone);
  const defaultExpiry = member.package ? nextExpiry(member.package, today) : addMonthsToDay(today, 1);

  const openReactivate = (): void => {
    setNewExpiry(defaultExpiry);
    setReactivateOpen(true);
  };

  return (
    <div className="flex flex-col gap-5">
      {backLink}

      {/* Header */}
      <header className="rounded-4xl border border-border/40 bg-surface p-5 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col items-start gap-5 sm:flex-row sm:items-center">
            <MemberAvatar name={member.name} photoUrl={member.photo_url} className="size-24 text-2xl sm:size-28" />
            <div className="min-w-0">
              <p className="font-mono text-2xl font-semibold tabular-nums text-accent">{member.roll_no}</p>
              <h1 className="mt-1 break-words text-3xl font-semibold tracking-display sm:text-4xl">{member.name}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Badge variant="outline">{MEMBER_TYPE_LABELS[member.type]}</Badge>
                <Badge variant={memberStatusVariant(member.status)} dot>
                  {MEMBER_STATUS_LABELS[member.status]}
                </Badge>
                {expiringSoon && <Badge variant="expiring">Expires in {daysLeft} days</Badge>}
                {member.status === 'active' && daysLeft !== null && daysLeft < 0 && <Badge variant="inactive">Membership expired</Badge>}
                {owes && <Badge variant="unpaid">Fees due</Badge>}
                {member.auto_inactive_exempt && (
                  <Badge variant="info" dot>
                    {t('members.exempt')}
                  </Badge>
                )}
                {member.belt && <BeltChip belt={member.belt} />}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {tel && (
                  <Button href={tel} variant="secondary" size="sm" arrow={false} magnetic={false} icon={<Phone className="size-4" aria-hidden="true" />}>
                    {member.phone}
                  </Button>
                )}
                {whatsapp && (
                  <Button
                    href={whatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="secondary"
                    size="sm"
                    arrow={false}
                    magnetic={false}
                    icon={<MessageCircle className="size-4" aria-hidden="true" />}
                  >
                    {t('actions.whatsapp')}
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 lg:max-w-md lg:justify-end">
            <Button href={`/members/${member.id}/card`} variant="primary" size="md" icon={<IdCard className="size-4" aria-hidden="true" />}>
              {t('members.printCard')}
            </Button>
            <Button
              href={`/fees?member=${member.id}`}
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Wallet className="size-4" aria-hidden="true" />}
            >
              {t('actions.receiveFees')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Pencil className="size-4" aria-hidden="true" />}
              onClick={() => setEditOpen(true)}
            >
              {t('actions.edit')}
            </Button>
            {canFreeze && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                arrow={false}
                magnetic={false}
                disabled={busy}
                icon={<Snowflake className="size-4" aria-hidden="true" />}
                onClick={() => setFreezeOpen(true)}
              >
                {member.status === 'frozen' ? 'Unfreeze' : 'Freeze'}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              disabled={busy}
              icon={member.auto_inactive_exempt ? <ShieldAlert className="size-4" aria-hidden="true" /> : <ShieldCheck className="size-4" aria-hidden="true" />}
              onClick={() => setExemptOpen(true)}
            >
              {member.auto_inactive_exempt ? 'Remove exemption' : t('actions.markExempt')}
            </Button>
            {canReactivate && (
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={busy}
                onClick={openReactivate}
              >
                {t('actions.reactivate')}
              </Button>
            )}
          </div>
        </div>

        {member.status === 'inactive' && (
          <p className="mt-5 rounded-3xl bg-tile p-4 text-sm text-muted">
            Inactive since {formatDate(member.inactive_since)}
            {member.inactive_reason ? `. Reason: ${member.inactive_reason}` : ''}. The roll number and all history are kept.
          </p>
        )}
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Details */}
        <Card title="Details">
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Detail label="Package">
              {member.package ? `${member.package.name} (${formatPKR(member.package.price)})` : '-'}
            </Detail>
            <Detail label="Batch">
              {member.batch ? `${member.batch.name} (${formatClock(member.batch.start_time)} - ${formatClock(member.batch.end_time)})` : '-'}
            </Detail>
            <Detail label="Joined" mono>
              {formatDate(member.join_date)}
            </Detail>
            <Detail label="Expiry" mono>
              {formatDate(member.expiry_date)}
              {daysLeft !== null && <span className="ml-2 text-[13px] text-muted">{daysLeft >= 0 ? `${daysLeft} days left` : `${-daysLeft} days ago`}</span>}
            </Detail>
            <Detail label={t('members.lastVisit')} mono>
              {member.last_attendance_date ? formatDate(member.last_attendance_date) : t('members.never')}
            </Detail>
            <Detail label="Phone" mono>
              {member.phone}
            </Detail>
            <Detail label="WhatsApp" mono>
              {member.whatsapp ?? '-'}
            </Detail>
            <Detail label="CNIC / B-Form" mono>
              {member.cnic ?? '-'}
            </Detail>
            <Detail label="Date of birth">
              {member.dob ? `${formatDate(member.dob)} (${ageInYears(member.dob, today)} years)` : '-'}
            </Detail>
            <Detail label="Gender">{member.gender ? GENDER_LABELS[member.gender] : '-'}</Detail>
            {member.type === 'karate' && <Detail label="Guardian">{member.guardian_name ?? '-'}</Detail>}
            <Detail label="Emergency contact">
              {member.emergency_contact_name || member.emergency_contact_phone
                ? [member.emergency_contact_name, member.emergency_contact_phone].filter(Boolean).join(' - ')
                : '-'}
            </Detail>
            <div className="sm:col-span-2">
              <Detail label="Address">{member.address ?? '-'}</Detail>
            </div>
          </dl>
        </Card>

        <FeeGridCard fees={fees} memberId={member.id} joinDate={member.join_date} admissionFee={member.package?.admission_fee ?? 0} />

        <AttendanceCard attendance={attendance} member={member} />

        {member.type === 'karate' && <BeltCard member={member} exams={exams} />}

        <Card title="Notes" className={member.type === 'karate' ? undefined : 'lg:col-span-2'}>
          <dl className="flex flex-col gap-4">
            <Detail label="Medical note">{member.medical_note ?? 'None'}</Detail>
            <Detail label="Internal note (staff only)">{member.notes ?? 'None'}</Detail>
          </dl>
        </Card>
      </div>

      {/* Edit */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} size="xl" label={t('members.profile')} title={`${t('actions.edit')}: ${member.name}`}>
        <MemberForm
          key={member.updated_at}
          mode="edit"
          gymId={member.gym_id}
          packages={packages}
          batches={batches}
          member={member}
          onSuccess={() => {
            setEditOpen(false);
            void load(true);
          }}
          onCancel={() => setEditOpen(false)}
        />
      </Modal>

      {/* Freeze / unfreeze */}
      <ConfirmModal
        open={freezeOpen}
        onClose={() => setFreezeOpen(false)}
        loading={busy}
        title={member.status === 'frozen' ? `Unfreeze ${member.name}?` : `Freeze ${member.name}?`}
        description={
          member.status === 'frozen'
            ? 'The member becomes active again and monthly fees continue.'
            : 'A frozen membership is paused: no monthly fees are created and the auto-inactive rule skips this member.'
        }
        confirmLabel={member.status === 'frozen' ? 'Unfreeze' : 'Freeze'}
        onConfirm={async () => {
          const next = member.status === 'frozen' ? 'active' : 'frozen';
          const saved = await sendChange({ action: 'status', status: next }, next === 'frozen' ? 'The membership was frozen.' : 'The membership is active again.');
          if (saved) setFreezeOpen(false);
        }}
      />

      {/* Auto-inactive exemption */}
      <ConfirmModal
        open={exemptOpen}
        onClose={() => setExemptOpen(false)}
        loading={busy}
        title={member.auto_inactive_exempt ? `Remove the exemption for ${member.name}?` : `Exempt ${member.name} from auto-inactive?`}
        description={
          member.auto_inactive_exempt
            ? 'The auto-inactive rule will apply to this member again.'
            : 'The auto-inactive rule will skip this member, even after a long absence.'
        }
        confirmLabel={member.auto_inactive_exempt ? 'Remove exemption' : t('actions.markExempt')}
        onConfirm={async () => {
          const saved = await sendChange(
            { action: 'exempt', exempt: !member.auto_inactive_exempt },
            member.auto_inactive_exempt ? 'The exemption was removed.' : 'The member is now exempt from auto-inactive.',
          );
          if (saved) setExemptOpen(false);
        }}
      />

      {/* Reactivate */}
      <Modal
        open={reactivateOpen}
        onClose={() => setReactivateOpen(false)}
        size="md"
        label={t('actions.reactivate')}
        title={t('members.reactivateTitle')}
        description={t('members.reactivateHint')}
        footer={
          <div className="flex w-full flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} disabled={busy} onClick={() => setReactivateOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              loading={busy}
              disabled={!/^\d{4}-\d{2}-\d{2}$/.test(newExpiry) || newExpiry < today}
              onClick={async () => {
                const saved = await sendChange({ action: 'reactivate', expiry_date: newExpiry }, `${member.name} is active again.`);
                if (saved) setReactivateOpen(false);
              }}
            >
              {t('actions.reactivate')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <Input
            label="New expiry date"
            type="date"
            min={today}
            value={newExpiry}
            onChange={(event) => setNewExpiry(event.target.value)}
            hint={`Suggested: ${formatDate(defaultExpiry)} (one full package from today).`}
          />
          <p className="rounded-3xl bg-tile p-4 text-sm text-muted">
            After reactivating, use <span className="font-semibold text-text">{t('actions.receiveFees')}</span> to collect this month&apos;s fee.
            {` The roll number ${member.roll_no} stays with ${member.name}.`}
          </p>
        </div>
      </Modal>
    </div>
  );
}
