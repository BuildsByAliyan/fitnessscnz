'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, CalendarClock, CircleCheck, Dumbbell, Plus, Search, TriangleAlert, Wallet, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { StatCard } from '@/components/dashboard/StatCard';
import {
  MachineIssueForm,
  machinePhotoPath,
  machinePicture,
  removeGymImages,
  uploadGymImage,
  validateImageFile,
} from '@/components/forms/MachineIssueForm';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { FileInput, Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, daysBetween, formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import { MACHINE_CONDITIONS, MACHINE_CONDITION_LABELS, machineSchema, type Machine, type MachineCondition } from '@/types/machine';

/*
 * Machines overview: a card for every machine with its photo and condition, filters, how many are good / need
 * repair / broken, the maintenance cost of this month and the machine that fails most often.
 */

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];
const FETCH_PAGE = 1000;
const MAX_PAGES = 10;
const SERVICE_SOON_DAYS = 7;

interface LogLite {
  id: string;
  machine_id: string;
  issue: string;
  date: string;
  repair_cost: number;
  fixed_date: string | null;
}

interface PageData {
  machines: Machine[];
  logs: LogLite[];
}

type Filter = 'all' | MachineCondition | 'service';

const CONDITION_VARIANT = { good: 'active', needs_repair: 'expiring', broken: 'unpaid' } as const;

const CONDITION_OPTIONS: readonly SelectOption[] = MACHINE_CONDITIONS.map((value) => ({ value, label: MACHINE_CONDITION_LABELS[value] }));

/* ------------------------------ Data ------------------------------ */

async function fetchPage(gymId: string): Promise<PageData> {
  const supabase = createClient();

  const machineResult = await supabase.from('machines').select('*').eq('gym_id', gymId).order('name', { ascending: true }).limit(1000);
  if (machineResult.error) throw new Error('machines');

  const logs: LogLite[] = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * FETCH_PAGE;
    const { data, error } = await supabase
      .from('maintenance_logs')
      .select('id, machine_id, issue, date, repair_cost, fixed_date')
      .eq('gym_id', gymId)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
      .range(start, start + FETCH_PAGE - 1);
    if (error) throw new Error('logs');
    const part = (data ?? []) as LogLite[];
    logs.push(...part);
    if (part.length < FETCH_PAGE) break;
  }

  return { machines: (machineResult.data ?? []) as Machine[], logs };
}

/* ------------------------------ Add machine dialog ------------------------------ */

type AddField = 'name' | 'purchase_date' | 'price' | 'condition' | 'last_service' | 'next_service' | 'notes' | 'photo' | 'form';

interface AddDialogProps {
  gymId: string;
  onClose: () => void;
  onSaved: () => void;
}

function AddMachineDialog({ gymId, onClose, onSaved }: AddDialogProps) {
  const today = todayKarachi();

  const [name, setName] = useState<string>('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [purchaseDate, setPurchaseDate] = useState<string>('');
  const [price, setPrice] = useState<string>('');
  const [condition, setCondition] = useState<string>('good');
  const [lastService, setLastService] = useState<string>('');
  const [nextService, setNextService] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [errors, setErrors] = useState<Partial<Record<AddField, string>>>({});
  const [saving, setSaving] = useState<boolean>(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;

    const parsed = machineSchema.safeParse({
      name,
      purchase_date: purchaseDate,
      price: price.trim() === '' ? undefined : Number(price),
      condition,
      last_service: lastService,
      next_service: nextService,
      notes,
    });

    if (!parsed.success) {
      const next: Partial<Record<AddField, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? 'form') as AddField;
        next[field] ??= issue.message;
      }
      setErrors(next);
      return;
    }

    const values = parsed.data;
    if (values.last_service && values.next_service && values.next_service < values.last_service) {
      setErrors({ next_service: 'The next service must be after the last service' });
      return;
    }
    if (photo) {
      const message = validateImageFile(photo);
      if (message) {
        setErrors({ photo: message });
        return;
      }
    }

    setErrors({});
    setSaving(true);

    const machineId = crypto.randomUUID();
    let photoPath: string | null = null;
    let photoUrl: string | null = null;

    if (photo) {
      photoPath = machinePhotoPath(gymId, machineId);
      try {
        photoUrl = await uploadGymImage(photoPath, photo);
      } catch (caught) {
        setSaving(false);
        setErrors({ form: caught instanceof Error ? caught.message : 'Could not upload the photo.' });
        return;
      }
    }

    const { error } = await createClient()
      .from('machines')
      .insert({
        id: machineId,
        gym_id: gymId,
        name: values.name,
        photo_url: photoUrl,
        purchase_date: values.purchase_date ? values.purchase_date : null,
        price: values.price ?? null,
        condition: values.condition,
        last_service: values.last_service ? values.last_service : null,
        next_service: values.next_service ? values.next_service : null,
        notes: values.notes ? values.notes : null,
      })
      .select('id')
      .single();

    if (error) {
      await removeGymImages(photoPath ? [photoPath] : []);
      setSaving(false);
      setErrors({ form: error.code === '42501' ? 'You are not allowed to add machines.' : 'Could not save the machine. Check your connection and try again.' });
      return;
    }

    toast.success(`${values.name} added`);
    onSaved();
    onClose();
  }

  const FORM_ID = 'add-machine-form';

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      variant="drawer"
      size="md"
      label={t('nav.machines')}
      title={t('machines.addMachine')}
      footer={
        <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="md" arrow={false} magnetic={false} loading={saving}>
            {t('actions.save')}
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4" noValidate>
        <Input label="Machine name" required value={name} onChange={(event) => setName(event.target.value)} error={errors.name} maxLength={100} />

        <FileInput
          label="Photo (optional)"
          accept="image/jpeg,image/png,image/webp"
          error={errors.photo}
          onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Condition" options={CONDITION_OPTIONS} value={condition} onChange={(event) => setCondition(event.target.value)} error={errors.condition} />
          <Input
            label="Price (Rs)"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            error={errors.price}
          />
        </div>

        <Input label="Purchase date" type="date" max={today} value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} error={errors.purchase_date} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Last service" type="date" max={today} value={lastService} onChange={(event) => setLastService(event.target.value)} error={errors.last_service} />
          <Input label="Next service" type="date" value={nextService} onChange={(event) => setNextService(event.target.value)} error={errors.next_service} />
        </div>

        <Textarea label="Notes (optional)" rows={2} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} error={errors.notes} />

        {errors.form && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {errors.form}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------ Machine card ------------------------------ */

interface MachineCardProps {
  machine: Machine;
  openIssue: LogLite | null;
  index: number;
  today: string;
}

function MachineCard({ machine, openIssue, index, today }: MachineCardProps) {
  const reduceMotion = useReducedMotion();

  const nextGap = machine.next_service ? daysBetween(today, machine.next_service) : null;
  const overdue = nextGap !== null && nextGap < 0;
  const soon = nextGap !== null && nextGap >= 0 && nextGap <= SERVICE_SOON_DAYS;
  const picture = machinePicture(machine);

  return (
    <motion.li
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: Math.min(index, 8) * 0.05, ease: EASE_OUT_EXPO }}
    >
      <Link
        href={`/machines/${machine.id}`}
        className={cn(
          'group flex h-full flex-col overflow-hidden rounded-container border border-border/40 bg-surface transition-colors duration-300 ease-out-expo hover:border-accent',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        )}
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-tile">
          {picture ? (
            <Image
              src={picture.src}
              alt=""
              fill
              unoptimized={picture.uploaded}
              sizes="(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"
              className="object-cover transition-transform duration-700 ease-out-expo group-hover:scale-105"
            />
          ) : (
            <span aria-hidden="true" className="flex size-full items-center justify-center text-muted-gray">
              <Dumbbell className="size-12" />
            </span>
          )}
          <div className="absolute start-3 top-3">
            <Badge variant={CONDITION_VARIANT[machine.condition]} dot pulse={machine.condition === 'broken'}>
              {t(`status.machine.${machine.condition}`)}
            </Badge>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-3 p-5">
          <h3 className="truncate text-lg font-semibold tracking-display">{machine.name}</h3>

          {openIssue && (
            <p className="line-clamp-2 flex items-start gap-2 rounded-2xl bg-tile p-3 text-sm" title={openIssue.issue}>
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <span>{openIssue.issue}</span>
            </p>
          )}

          <dl className="mt-auto grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-muted">{t('machines.lastService')}</dt>
              <dd className="font-mono tabular-nums">{machine.last_service ? formatDate(machine.last_service) : '-'}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('machines.nextService')}</dt>
              <dd className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                {machine.next_service ? formatDate(machine.next_service) : '-'}
                {overdue && (
                  <Badge variant="unpaid" size="sm">
                    Overdue
                  </Badge>
                )}
                {soon && (
                  <Badge variant="expiring" size="sm">
                    {nextGap === 0 ? 'Today' : `In ${nextGap} days`}
                  </Badge>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </Link>
    </motion.li>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function MachinesPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const canManage = role === 'owner' || role === 'admin';

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');
  const [filter, setFilter] = useState<Filter>('all');
  const [dialog, setDialog] = useState<'none' | 'add' | 'report'>('none');

  const requestRef = useRef<number>(0);
  const today = todayKarachi();

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchPage(gymId);
      if (requestId !== requestRef.current) return;
      setData(next);
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load the machines. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId]);

  useEffect(() => {
    void load();
  }, [load]);

  const machines = useMemo<Machine[]>(() => data?.machines ?? [], [data]);
  const logs = useMemo<LogLite[]>(() => data?.logs ?? [], [data]);

  const counts = useMemo(() => {
    const result = { good: 0, needs_repair: 0, broken: 0, service: 0 };
    for (const machine of machines) {
      result[machine.condition] += 1;
      if (machine.next_service && daysBetween(today, machine.next_service) <= SERVICE_SOON_DAYS) result.service += 1;
    }
    return result;
  }, [machines, today]);

  const monthPrefix = today.slice(0, 7);
  const monthCost = useMemo(
    () => logs.filter((log) => log.fixed_date?.startsWith(monthPrefix)).reduce((sum, log) => sum + log.repair_cost, 0),
    [logs, monthPrefix],
  );

  /** The machine with the most reported issues; ties go to the one that cost more. */
  const failureProne = useMemo(() => {
    const byMachine = new Map<string, { issues: number; cost: number }>();
    for (const log of logs) {
      const entry = byMachine.get(log.machine_id) ?? { issues: 0, cost: 0 };
      entry.issues += 1;
      entry.cost += log.repair_cost;
      byMachine.set(log.machine_id, entry);
    }
    let best: { machine: Machine; issues: number; cost: number } | null = null;
    for (const machine of machines) {
      const entry = byMachine.get(machine.id);
      if (!entry) continue;
      if (!best || entry.issues > best.issues || (entry.issues === best.issues && entry.cost > best.cost)) {
        best = { machine, ...entry };
      }
    }
    return best;
  }, [logs, machines]);

  /** Newest open issue of each machine (logs arrive newest first). */
  const openIssues = useMemo(() => {
    const map = new Map<string, LogLite>();
    for (const log of logs) {
      if (log.fixed_date === null && !map.has(log.machine_id)) map.set(log.machine_id, log);
    }
    return map;
  }, [logs]);

  const visible = useMemo<Machine[]>(() => {
    const term = search.trim().toLowerCase();
    return machines.filter((machine) => {
      if (filter === 'service') {
        if (!machine.next_service || daysBetween(today, machine.next_service) > SERVICE_SOON_DAYS) return false;
      } else if (filter !== 'all' && machine.condition !== filter) {
        return false;
      }
      return term === '' || machine.name.toLowerCase().includes(term);
    });
  }, [machines, search, filter, today]);

  const isLoading = loading || authLoading || !gymId;
  const isFiltered = filter !== 'all' || search.trim() !== '';

  const filterChips: ReadonlyArray<{ key: Filter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: machines.length },
    { key: 'good', label: MACHINE_CONDITION_LABELS.good, count: counts.good },
    { key: 'needs_repair', label: MACHINE_CONDITION_LABELS.needs_repair, count: counts.needs_repair },
    { key: 'broken', label: MACHINE_CONDITION_LABELS.broken, count: counts.broken },
    { key: 'service', label: 'Service due', count: counts.service },
  ];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('machines.title')}</h1>
          <p className="mt-2 max-w-2xl text-muted">Every machine of the gym, its condition, repairs and next service.</p>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="primary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Plus className="size-4" aria-hidden="true" />}
              disabled={isLoading || Boolean(error)}
              onClick={() => setDialog('add')}
            >
              {t('machines.addMachine')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Wrench className="size-4" aria-hidden="true" />}
              disabled={isLoading || Boolean(error) || machines.length === 0}
              onClick={() => setDialog('report')}
            >
              {t('machines.reportIssue')}
            </Button>
          </div>
        )}
      </header>

      {error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold text-danger">{error}</p>
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}

      <section aria-label="Machines at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          index={0}
          label={MACHINE_CONDITION_LABELS.good}
          value={isLoading || error ? null : counts.good}
          icon={<CircleCheck className="size-5" aria-hidden="true" />}
          highlight
          hint={isLoading || error ? undefined : `${machines.length} machines in total`}
          loading={isLoading}
        />
        <StatCard
          index={1}
          label={MACHINE_CONDITION_LABELS.needs_repair}
          value={isLoading || error ? null : counts.needs_repair}
          icon={<Wrench className="size-5" aria-hidden="true" />}
          hint="Usable, fix is due"
          loading={isLoading}
        />
        <StatCard
          index={2}
          label={MACHINE_CONDITION_LABELS.broken}
          value={isLoading || error ? null : counts.broken}
          icon={<AlertTriangle className="size-5" aria-hidden="true" />}
          hint="Not safe to use"
          loading={isLoading}
        />
        <StatCard
          index={3}
          label="Repairs this month"
          value={isLoading || error ? null : monthCost}
          format="pkr"
          icon={<Wallet className="size-5" aria-hidden="true" />}
          hint="Cost of repairs finished this month"
          loading={isLoading}
        />
      </section>

      {!isLoading && !error && failureProne && (
        <Link
          href={`/machines/${failureProne.machine.id}`}
          className="flex flex-col gap-3 rounded-container border border-border/40 bg-surface p-5 transition-colors duration-300 ease-out-expo hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-row sm:items-center sm:justify-between sm:p-6"
        >
          <div className="flex items-center gap-4">
            <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning">
              <TriangleAlert className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-muted">Most failure-prone machine</p>
              <p className="truncate text-xl font-semibold tracking-display">{failureProne.machine.name}</p>
            </div>
          </div>
          <p className="text-sm text-muted">
            <span className="font-mono text-lg font-semibold tabular text-text">{failureProne.issues}</span> {failureProne.issues === 1 ? 'issue' : 'issues'} reported ·{' '}
            <span className="font-mono text-lg font-semibold tabular text-text">{formatPKR(failureProne.cost)}</span> spent on repairs
          </p>
        </Link>
      )}

      <section aria-label="Filters" className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Machine condition">
          {filterChips.map((chip) => {
            const selected = filter === chip.key;
            return (
              <button suppressHydrationWarning
                key={chip.key}
                type="button"
                aria-pressed={selected}
                onClick={() => setFilter(chip.key)}
                className={cn(
                  'inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  selected ? 'bg-accent text-accent-ink' : 'bg-tile text-muted hover:text-text',
                )}
              >
                {chip.label}
                <span className="font-mono tabular-nums opacity-80">{isLoading ? '-' : chip.count}</span>
              </button>
            );
          })}
        </div>
        <Input label={t('actions.search')} type="search" leftIcon={<Search />} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Machine name" />
        {!isLoading && !error && machines.length > 0 && (
          <p className="text-sm text-muted" aria-live="polite">
            Showing <span className="font-mono tabular-nums text-text">{visible.length}</span> of <span className="font-mono tabular-nums text-text">{machines.length}</span> machines
          </p>
        )}
      </section>

      {isLoading && !error ? (
        <div role="status" aria-label={t('states.loading')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <div key={item} className="skeleton h-80 rounded-container" />
          ))}
        </div>
      ) : !error && visible.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
          <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
            <CalendarClock className="size-7" />
          </span>
          <h2 className="text-xl font-semibold tracking-display">{isFiltered ? 'No machine matches' : 'No machines yet'}</h2>
          <p className="max-w-md text-muted">
            {isFiltered ? 'Try another filter or clear the search.' : canManage ? 'Add your first machine to track its condition, repairs and services.' : 'The owner or reception will add the machines.'}
          </p>
          {isFiltered ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              onClick={() => {
                setFilter('all');
                setSearch('');
              }}
            >
              {t('actions.reset')}
            </Button>
          ) : (
            canManage && (
              <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => setDialog('add')}>
                {t('machines.addMachine')}
              </Button>
            )
          )}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((machine, index) => (
            <MachineCard key={machine.id} machine={machine} openIssue={openIssues.get(machine.id) ?? null} index={index} today={today} />
          ))}
        </ul>
      )}

      {dialog === 'add' && gymId && <AddMachineDialog gymId={gymId} onClose={() => setDialog('none')} onSaved={() => void load()} />}

      <Modal
        open={dialog === 'report' && Boolean(gymId && profile)}
        onClose={() => setDialog('none')}
        label={t('nav.machines')}
        title={t('machines.reportIssue')}
        description="The machine is marked as needs repair or broken until the issue is fixed."
        size="md"
      >
        {gymId && profile && (
          <MachineIssueForm
            mode="report"
            gymId={gymId}
            profileId={profile.id}
            machines={machines}
            onCancel={() => setDialog('none')}
            onSuccess={() => {
              setDialog('none');
              void load();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
