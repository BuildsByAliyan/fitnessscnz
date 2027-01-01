'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, BellRing, CalendarClock, CircleCheck, Dumbbell, ImageIcon, Receipt, TriangleAlert, Wallet, Wrench } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { toast } from 'sonner';
import { CHART_COLORS, ChartShell, ChartTooltipCard, formatCompactNumber, useChartAnimation } from '@/components/charts/IncomeChart';
import { StatCard } from '@/components/dashboard/StatCard';
import { GYM_ASSETS_BUCKET, MachineIssueForm, issuePhotoPath, machinePicture } from '@/components/forms/MachineIssueForm';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { MONTH_LABELS_SHORT } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, daysBetween, formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import type { Machine, MaintenanceLog } from '@/types/machine';

/*
 * Machine detail: info, service dates, issue timeline with photos, repair cost per month, mark an issue as fixed
 * and plan the next service. Owners and admins make changes; everyone else can only read.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHART_MONTHS = 12;
const SERVICE_SOON_DAYS = 7;

const CONDITION_VARIANT = { good: 'active', needs_repair: 'expiring', broken: 'unpaid' } as const;

interface PageData {
  machine: Machine;
  logs: MaintenanceLog[];
  /** Log ids that have a photo in storage. */
  photoIds: ReadonlySet<string>;
}

interface MonthBar {
  key: string;
  label: string;
  cost: number;
  repairs: number;
}

/* ------------------------------ Data ------------------------------ */

async function fetchMachine(gymId: string, machineId: string): Promise<PageData | null> {
  const supabase = createClient();

  const [machineResult, logResult, photoResult] = await Promise.all([
    supabase.from('machines').select('*').eq('id', machineId).eq('gym_id', gymId).maybeSingle(),
    supabase
      .from('maintenance_logs')
      .select('*')
      .eq('machine_id', machineId)
      .eq('gym_id', gymId)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1000),
    supabase.storage.from(GYM_ASSETS_BUCKET).list(`${gymId}/machines/${machineId}/issues`, { limit: 1000 }),
  ]);

  if (machineResult.error || logResult.error) throw new Error('load');
  if (!machineResult.data) return null;

  // A failed photo listing only hides the thumbnails; the history itself stays complete.
  const photoIds = new Set<string>();
  for (const file of photoResult.data ?? []) {
    if (file.name.endsWith('.jpg')) photoIds.add(file.name.slice(0, -4));
  }

  return { machine: machineResult.data as Machine, logs: (logResult.data ?? []) as MaintenanceLog[], photoIds };
}

function buildMonths(logs: readonly MaintenanceLog[], today: string): MonthBar[] {
  const [year, month] = today.split('-').map(Number);
  const current = (year ?? 1970) * 12 + ((month ?? 1) - 1);
  const bars: MonthBar[] = [];

  for (let offset = CHART_MONTHS - 1; offset >= 0; offset -= 1) {
    const slot = current - offset;
    const barYear = Math.floor(slot / 12);
    const barMonth = slot % 12;
    bars.push({ key: `${barYear}-${String(barMonth + 1).padStart(2, '0')}`, label: MONTH_LABELS_SHORT[barMonth] ?? '', cost: 0, repairs: 0 });
  }

  for (const log of logs) {
    if (!log.fixed_date) continue;
    const bar = bars.find((item) => log.fixed_date?.startsWith(item.key));
    if (bar) {
      bar.cost += log.repair_cost;
      bar.repairs += 1;
    }
  }
  return bars;
}

/* ------------------------------ Repair cost chart ------------------------------ */

function RepairCostChart({ bars }: { bars: readonly MonthBar[] }) {
  const animate = useChartAnimation();
  const total = bars.reduce((sum, bar) => sum + bar.cost, 0);

  const renderTooltip = ({ active, payload }: TooltipContentProps): ReactNode => {
    const bar = payload?.[0]?.payload as MonthBar | undefined;
    if (!active || !bar) return null;
    return (
      <ChartTooltipCard
        title={bar.label}
        rows={[
          { label: 'Repair cost', value: formatPKR(bar.cost), color: CHART_COLORS.lime },
          { label: 'Repairs', value: String(bar.repairs) },
        ]}
      />
    );
  };

  return (
    <ChartShell
      label="Repair cost per month"
      summary={`${formatPKR(total)} spent on repairs in the last ${CHART_MONTHS} months.`}
      height={240}
      isEmpty={total === 0}
      emptyIcon={<Wallet className="size-6" />}
    >
      <BarChart data={bars as MonthBar[]} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeOpacity={0.5} strokeDasharray="3 6" />
        <XAxis dataKey="label" interval={0} axisLine={false} tickLine={false} tickMargin={10} tick={{ fill: CHART_COLORS.muted, fontSize: 12 }} />
        <YAxis
          axisLine={false}
          tickLine={false}
          width={44}
          allowDecimals={false}
          tickFormatter={(value: number) => formatCompactNumber(value)}
          tick={{ fill: CHART_COLORS.muted, fontSize: 12 }}
        />
        <Tooltip cursor={{ fill: 'rgba(255,255,255,0.05)', radius: 6 }} isAnimationActive={false} content={renderTooltip} />
        <Bar dataKey="cost" fill={CHART_COLORS.lime} radius={[6, 6, 0, 0]} isAnimationActive={animate} animationDuration={900} animationEasing="ease-out" />
      </BarChart>
    </ChartShell>
  );
}

/* ------------------------------ Next service dialog ------------------------------ */

function ServiceDialog({ machine, gymId, onClose, onSaved }: { machine: Machine; gymId: string; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState<string>(machine.next_service ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  async function save(value: string | null): Promise<void> {
    if (saving) return;
    if (value !== null) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        setError('Choose the date of the next service');
        return;
      }
      if (machine.last_service && value < machine.last_service) {
        setError(`Choose a date on or after the last service (${formatDate(machine.last_service)})`);
        return;
      }
    }

    setSaving(true);
    setError(null);
    const { error: updateError } = await createClient()
      .from('machines')
      .update({ next_service: value })
      .eq('id', machine.id)
      .eq('gym_id', gymId)
      .select('id')
      .single();

    if (updateError) {
      setSaving(false);
      setError(updateError.code === 'PGRST116' ? 'You are not allowed to change this machine.' : 'Could not save the date. Check your connection and try again.');
      return;
    }

    toast.success(value ? 'Next service saved' : 'Service plan removed');
    onSaved();
    onClose();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void save(date);
  }

  const FORM_ID = 'service-form';

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      label={machine.name}
      title="Schedule next service"
      description={machine.last_service ? `Last serviced on ${formatDate(machine.last_service)}.` : 'This machine has not been serviced yet.'}
      size="sm"
      footer={
        <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {machine.next_service && (
            <Button type="button" variant="ghost" size="md" arrow={false} magnetic={false} onClick={() => void save(null)} disabled={saving}>
              Remove plan
            </Button>
          )}
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="md" arrow={false} magnetic={false} loading={saving}>
            {t('actions.save')}
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={onSubmit} noValidate>
        <Input label="Next service date" type="date" required min={machine.last_service ?? undefined} value={date} onChange={(event) => setDate(event.target.value)} error={error ?? undefined} />
      </form>
    </Modal>
  );
}

/* ------------------------------ Small pieces ------------------------------ */

function InfoItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl bg-tile p-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 font-semibold">{children}</dd>
    </div>
  );
}

function machineAge(purchaseDate: string | null, today: string): string | null {
  if (!purchaseDate) return null;
  const days = daysBetween(purchaseDate, today);
  if (days < 0) return null;
  const months = Math.floor(days / 30.44);
  if (months < 1) return 'Less than a month';
  if (months < 24) return `${months} ${months === 1 ? 'month' : 'months'}`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest === 0 ? `${years} years` : `${years} years ${rest} ${rest === 1 ? 'month' : 'months'}`;
}

/** "same day", "1 day" or "N days" between the report and the repair. */
function fixDuration(reported: string, fixed: string | null): string {
  if (!fixed) return '';
  const days = Math.max(0, daysBetween(reported, fixed));
  if (days === 0) return 'same day';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/* ------------------------------ Page ------------------------------ */

type DialogState = { kind: 'none' } | { kind: 'report' } | { kind: 'service' } | { kind: 'fix'; log: MaintenanceLog };

export default function MachineDetailPage() {
  const params = useParams<{ id: string }>();
  const machineId = typeof params?.id === 'string' ? params.id : '';
  const validId = UUID_PATTERN.test(machineId);

  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const canManage = role === 'owner' || role === 'admin';

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });

  const requestRef = useRef<number>(0);
  const today = todayKarachi();

  const load = useCallback(async (): Promise<void> => {
    if (!gymId || !validId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchMachine(gymId, machineId);
      if (requestId !== requestRef.current) return;
      setNotFound(next === null);
      setData(next);
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load this machine. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId, machineId, validId]);

  useEffect(() => {
    void load();
  }, [load]);

  const machine = data?.machine ?? null;
  const logs = useMemo<MaintenanceLog[]>(() => data?.logs ?? [], [data]);

  const stats = useMemo(() => {
    const fixed = logs.filter((log) => log.fixed_date !== null);
    const total = fixed.reduce((sum, log) => sum + log.repair_cost, 0);
    return {
      totalCost: total,
      issues: logs.length,
      open: logs.length - fixed.length,
      averageCost: fixed.length > 0 ? Math.round(total / fixed.length) : null,
    };
  }, [logs]);

  const bars = useMemo(() => buildMonths(logs, today), [logs, today]);

  const photoUrl = useCallback(
    (logId: string): string | null => {
      if (!gymId || !data?.photoIds.has(logId)) return null;
      return createClient().storage.from(GYM_ASSETS_BUCKET).getPublicUrl(issuePhotoPath(gymId, machineId, logId)).data.publicUrl;
    },
    [gymId, machineId, data],
  );

  const isLoading = loading || authLoading || !gymId;

  /* ----- states without a machine ----- */
  if (!validId || notFound) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-16 text-center">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
          <Dumbbell className="size-7" />
        </span>
        <h1 className="text-2xl font-semibold tracking-display">Machine not found</h1>
        <p className="max-w-md text-muted">This machine does not exist, or it was removed.</p>
        <Button href="/machines" variant="secondary" size="md" arrow={false} magnetic={false} icon={<ArrowLeft className="size-4" aria-hidden="true" />}>
          {t('nav.machines')}
        </Button>
      </div>
    );
  }

  if (error && !machine) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="font-semibold text-danger">{error}</p>
        <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => void load()}>
          {t('actions.retry')}
        </Button>
      </div>
    );
  }

  if (isLoading || !machine) {
    return (
      <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-6">
        <div className="skeleton h-14 w-72" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="skeleton h-28" />
          ))}
        </div>
        <div className="skeleton h-80" />
      </div>
    );
  }

  const nextGap = machine.next_service ? daysBetween(today, machine.next_service) : null;
  const overdue = nextGap !== null && nextGap < 0;
  const soon = nextGap !== null && nextGap >= 0 && nextGap <= SERVICE_SOON_DAYS;
  const age = machineAge(machine.purchase_date, today);
  const picture = machinePicture(machine);
  const neverServiced = machine.last_service === null && machine.next_service === null;
  const showReminder = overdue || soon || neverServiced;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/machines" className="inline-flex items-center gap-2 rounded-full text-sm font-medium text-muted transition-colors duration-300 ease-out-expo hover:text-accent">
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('nav.machines')}
        </Link>
      </div>

      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{machine.name}</h1>
            <Badge variant={CONDITION_VARIANT[machine.condition]} dot pulse={machine.condition === 'broken'}>
              {t(`status.machine.${machine.condition}`)}
            </Badge>
          </div>
          {stats.open > 0 && (
            <p className="mt-2 text-sm text-warning" aria-live="polite">
              {stats.open} open {stats.open === 1 ? 'issue' : 'issues'} waiting for a repair.
            </p>
          )}
        </div>
        {canManage && gymId && profile && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} icon={<Wrench className="size-4" aria-hidden="true" />} onClick={() => setDialog({ kind: 'report' })}>
              {t('machines.reportIssue')}
            </Button>
            <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} icon={<CalendarClock className="size-4" aria-hidden="true" />} onClick={() => setDialog({ kind: 'service' })}>
              Schedule service
            </Button>
          </div>
        )}
      </header>

      {showReminder && (
        <section
          aria-label="Service reminder"
          className={cn(
            'flex flex-col gap-3 rounded-3xl border p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5',
            overdue ? 'border-danger/40 bg-danger/15' : soon ? 'border-warning/40 bg-warning/15' : 'border-border/40 bg-surface',
          )}
        >
          <p className="flex items-start gap-3 text-sm sm:text-base">
            <BellRing className={cn('mt-0.5 size-5 shrink-0', overdue ? 'text-danger' : soon ? 'text-warning' : 'text-accent')} aria-hidden="true" />
            <span className="font-semibold">
              {overdue
                ? `Service overdue by ${Math.abs(nextGap ?? 0)} ${Math.abs(nextGap ?? 0) === 1 ? 'day' : 'days'} (was due ${formatDate(machine.next_service)}).`
                : soon
                  ? nextGap === 0
                    ? 'Service is due today.'
                    : `Service is due in ${nextGap} ${nextGap === 1 ? 'day' : 'days'} (${formatDate(machine.next_service)}).`
                  : 'This machine has no service plan yet. Schedule its first check-up.'}
            </span>
          </p>
          {canManage && (
            <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} icon={<CalendarClock className="size-4" aria-hidden="true" />} onClick={() => setDialog({ kind: 'service' })}>
              {machine.next_service ? 'Reschedule' : 'Schedule service'}
            </Button>
          )}
        </section>
      )}

      <section aria-label="Machine at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard index={0} label="Total repair cost" value={stats.totalCost} format="pkr" icon={<Wallet className="size-5" aria-hidden="true" />} highlight hint="All finished repairs" />
        <StatCard index={1} label="Issues reported" value={stats.issues} icon={<TriangleAlert className="size-5" aria-hidden="true" />} hint="Since it was added" />
        <StatCard index={2} label="Open issues" value={stats.open} icon={<Wrench className="size-5" aria-hidden="true" />} hint="Not fixed yet" />
        <StatCard index={3} label="Average repair" value={stats.averageCost} format="pkr" icon={<CircleCheck className="size-5" aria-hidden="true" />} hint="Cost per finished repair" />
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <section aria-label="Machine information" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-tile">
            {picture ? (
              <Image src={picture.src} alt={picture.alt} fill unoptimized={picture.uploaded} sizes="(min-width: 1024px) 22rem, 100vw" className="object-cover" />
            ) : (
              <span aria-hidden="true" className="flex size-full items-center justify-center text-muted-gray">
                <Dumbbell className="size-14" />
              </span>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-3">
            <InfoItem label="Purchased">{machine.purchase_date ? formatDate(machine.purchase_date) : '-'}</InfoItem>
            <InfoItem label="Price">{machine.price !== null ? formatPKR(machine.price) : '-'}</InfoItem>
            <InfoItem label="Age">{age ?? '-'}</InfoItem>
            <InfoItem label={t('machines.lastService')}>{machine.last_service ? formatDate(machine.last_service) : '-'}</InfoItem>
            <div className="col-span-2 rounded-2xl bg-tile p-4">
              <dt className="text-sm text-muted">{t('machines.nextService')}</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2 font-semibold">
                {machine.next_service ? formatDate(machine.next_service) : 'Not planned'}
                {overdue && (
                  <Badge variant="unpaid" size="sm">
                    Overdue by {Math.abs(nextGap ?? 0)} {Math.abs(nextGap ?? 0) === 1 ? 'day' : 'days'}
                  </Badge>
                )}
                {soon && (
                  <Badge variant="expiring" size="sm">
                    {nextGap === 0 ? 'Due today' : `Due in ${nextGap} days`}
                  </Badge>
                )}
              </dd>
            </div>
          </dl>

          {machine.notes && (
            <div className="rounded-2xl bg-tile p-4">
              <p className="text-sm text-muted">Notes</p>
              <p className="mt-1 whitespace-pre-wrap">{machine.notes}</p>
            </div>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="repair-chart-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
            <div>
              <h2 id="repair-chart-title" className="text-xl font-semibold tracking-display">
                Repair cost
              </h2>
              <p className="mt-1 text-sm text-muted">Money spent on repairs of this machine, by the month the repair was finished.</p>
            </div>
            <RepairCostChart bars={bars} />
          </section>

          <section aria-labelledby="issue-timeline-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
            <div>
              <h2 id="issue-timeline-title" className="text-xl font-semibold tracking-display">
                Issue history
              </h2>
              <p className="mt-1 text-sm text-muted">Newest first. A repair cost is saved in the expenses automatically.</p>
            </div>

            {logs.length === 0 ? (
              <p className="rounded-2xl bg-tile p-4 text-sm text-muted">No issues have been reported for this machine. That is good news.</p>
            ) : (
              <ol className="relative flex flex-col gap-6 border-s border-border/40 ps-6">
                {logs.map((log) => {
                  const open = log.fixed_date === null;
                  const photo = photoUrl(log.id);
                  return (
                    <li key={log.id} className="relative">
                      <span aria-hidden="true" className={cn('absolute -start-[1.95rem] top-1.5 size-3 rounded-full', open ? 'bg-warning' : 'bg-accent')} />
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-mono text-[13px] tabular-nums text-muted">{formatDate(log.date)}</p>
                        <Badge variant={open ? 'expiring' : 'active'} size="sm">
                          {open ? 'Open' : 'Fixed'}
                        </Badge>
                      </div>

                      <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start">
                        <div className="min-w-0 flex-1">
                          <p className="whitespace-pre-wrap font-semibold">{log.issue}</p>
                          {!open && (
                            <p className="mt-1 text-sm text-muted">
                              Fixed on {formatDate(log.fixed_date)} ({fixDuration(log.date, log.fixed_date)}) ·{' '}
                              <span className="font-mono tabular-nums text-text">{log.repair_cost > 0 ? formatPKR(log.repair_cost) : 'No cost'}</span>
                            </p>
                          )}
                          {!open && log.repair_cost > 0 && log.expense_id && (
                            <p className="mt-1 inline-flex items-center gap-1.5 text-[13px] text-muted">
                              <Receipt className="size-3.5 text-accent" aria-hidden="true" />
                              Added to expenses
                            </p>
                          )}
                          {open && canManage && (
                            <div className="mt-3">
                              <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} icon={<CircleCheck className="size-4" aria-hidden="true" />} onClick={() => setDialog({ kind: 'fix', log })}>
                                {t('machines.markFixed')}
                              </Button>
                            </div>
                          )}
                        </div>

                        {photo && (
                          <a
                            href={photo}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Open the photo of this issue"
                            className="group relative block size-24 shrink-0 overflow-hidden rounded-2xl bg-tile focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            <Image src={photo} alt="" fill unoptimized sizes="96px" className="object-cover transition-transform duration-500 ease-out-expo group-hover:scale-105" />
                            <span aria-hidden="true" className="absolute bottom-1.5 end-1.5 flex size-6 items-center justify-center rounded-full bg-near-black/70 text-white">
                              <ImageIcon className="size-3.5" />
                            </span>
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>

      <Modal
        open={dialog.kind === 'report' && Boolean(gymId && profile)}
        onClose={() => setDialog({ kind: 'none' })}
        label={machine.name}
        title={t('machines.reportIssue')}
        description={machine.name}
        size="md"
      >
        {gymId && profile && (
          <MachineIssueForm
            mode="report"
            gymId={gymId}
            profileId={profile.id}
            machines={[machine]}
            machineId={machine.id}
            onCancel={() => setDialog({ kind: 'none' })}
            onSuccess={() => {
              setDialog({ kind: 'none' });
              void load();
            }}
          />
        )}
      </Modal>

      <Modal
        open={dialog.kind === 'fix' && Boolean(gymId && profile)}
        onClose={() => setDialog({ kind: 'none' })}
        label={machine.name}
        title="Mark issue as fixed"
        size="md"
      >
        {dialog.kind === 'fix' && gymId && profile && (
          <MachineIssueForm
            key={dialog.log.id}
            mode="fix"
            gymId={gymId}
            profileId={profile.id}
            fix={{ log: dialog.log, machine }}
            onCancel={() => setDialog({ kind: 'none' })}
            onSuccess={() => {
              setDialog({ kind: 'none' });
              void load();
            }}
          />
        )}
      </Modal>

      {dialog.kind === 'service' && gymId && (
        <ServiceDialog machine={machine} gymId={gymId} onClose={() => setDialog({ kind: 'none' })} onSaved={() => void load()} />
      )}
    </div>
  );
}
