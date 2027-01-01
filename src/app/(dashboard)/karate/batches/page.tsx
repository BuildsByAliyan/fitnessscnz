'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CalendarDays, Clock, MoonStar, Pencil, Plus, Search, UserCog, Users } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { BATCH_AUDIENCES, BATCH_AUDIENCE_LABELS, WEEKDAYS } from '@/constants/config';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, formatClock, todayKarachi } from '@/lib/utils';
import type { Batch, BatchAudience, Weekday } from '@/types/member';

/*
 * Karate batches: create and edit classes, assign students, and see how well each batch attended this month.
 * Owners and admins manage; trainers can look at every batch.
 */

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];
const FETCH_PAGE = 1000;
const MAX_PAGES = 10;
const ID_CHUNK = 80;

/** getUTCDay() order (Sunday first) -> weekday key. */
const DAY_KEYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** English text of this page (the app is English only). */
const TEXT = {
  pageTitle: 'Batches',
  addBatch: 'Add batch',
  editBatch: 'Edit batch',
  audience: 'Audience',
  coach: 'Coach',
  days: 'Days',
  startTime: 'Start time',
  endTime: 'End time',
  save: 'Save',
  cancel: 'Cancel',
  retry: 'Try again',
  loading: 'Loading...',
  endsNextDay: 'Ends next day',
  endsAfterMidnightHint: 'This class passes midnight and ends the next day.',
  sameTimeError: 'End time must be different from the start time',
} as const;

const AUDIENCE_OPTIONS: readonly SelectOption[] = BATCH_AUDIENCES.map((value) => ({ value, label: BATCH_AUDIENCE_LABELS[value] }));

interface Student {
  id: string;
  roll_no: string;
  name: string;
  photo_url: string | null;
  status: string;
  batch_id: string | null;
}

interface Coach {
  id: string;
  full_name: string;
  role: string;
}

interface BatchStats {
  enrolled: number;
  attended: number;
  attendedDays: number;
  sessionsSoFar: number;
  rate: number | null;
}

interface PageData {
  batches: Batch[];
  students: Student[];
  coaches: Coach[];
  stats: Record<string, BatchStats>;
}

/* ------------------------------ Helpers ------------------------------ */

const cap = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

function timeInput(value: string): string {
  return value.slice(0, 5);
}

/** An end time earlier than the start time means the class passes midnight and ends the next day. */
function passesMidnight(startTime: string, endTime: string): boolean {
  return /^\d{2}:\d{2}/.test(startTime) && /^\d{2}:\d{2}/.test(endTime) && timeInput(endTime) < timeInput(startTime);
}

/** Number of dates from the 1st of the month up to today that fall on one of the batch days. */
function sessionsSoFar(days: readonly Weekday[], today: string): number {
  const [year, month, day] = today.split('-').map(Number);
  let count = 0;
  for (let d = 1; d <= (day ?? 1); d += 1) {
    const weekday = DAY_KEYS[new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, d)).getUTCDay()];
    if (weekday && days.includes(weekday)) count += 1;
  }
  return count;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
  return parts;
}

/* ------------------------------ Data ------------------------------ */

async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * FETCH_PAGE;
    const { data, error } = await build(start, start + FETCH_PAGE - 1);
    if (error) throw new Error('load');
    const part = (data ?? []) as T[];
    rows.push(...part);
    if (part.length < FETCH_PAGE) break;
  }
  return rows;
}

async function fetchPage(gymId: string): Promise<PageData> {
  const supabase = createClient();
  const today = todayKarachi();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [batchResult, students, coachResult, attendance] = await Promise.all([
    supabase.from('batches').select('*').eq('gym_id', gymId).eq('type', 'karate').order('start_time', { ascending: true }),
    fetchAll<Student>((from, to) =>
      supabase
        .from('members')
        .select('id, roll_no, name, photo_url, status, batch_id')
        .eq('gym_id', gymId)
        .eq('type', 'karate')
        .order('roll_no', { ascending: true })
        .range(from, to),
    ),
    supabase.from('profiles').select('id, full_name, role').eq('gym_id', gymId).eq('is_active', true).order('full_name', { ascending: true }),
    fetchAll<{ date: string; member_id: string; member: { batch_id: string | null } | Array<{ batch_id: string | null }> | null }>((from, to) =>
      supabase
        .from('attendance')
        .select('date, member_id, member:members!inner(batch_id, type)')
        .eq('gym_id', gymId)
        .eq('member.type', 'karate')
        .gte('date', monthStart)
        .lte('date', today)
        .order('check_in_time', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    ),
  ]);

  if (batchResult.error) throw new Error('batches');
  const batches = (batchResult.data ?? []) as Batch[];
  const coaches = coachResult.error ? [] : ((coachResult.data ?? []) as Coach[]);

  // One entry per student and day, so two visits on the same day count once.
  const seen = new Set<string>();
  const daysByBatch = new Map<string, { days: number; students: Set<string> }>();
  for (const row of attendance) {
    const member = Array.isArray(row.member) ? row.member[0] : row.member;
    const batchId = member?.batch_id;
    if (!batchId) continue;
    const key = `${row.member_id}|${row.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = daysByBatch.get(batchId) ?? { days: 0, students: new Set<string>() };
    entry.days += 1;
    entry.students.add(row.member_id);
    daysByBatch.set(batchId, entry);
  }

  const stats: Record<string, BatchStats> = {};
  for (const batch of batches) {
    const enrolled = students.filter((student) => student.batch_id === batch.id && student.status === 'active').length;
    const entry = daysByBatch.get(batch.id);
    const sessions = sessionsSoFar(batch.days, today);
    const attendedDays = entry?.days ?? 0;
    const possible = enrolled * sessions;
    stats[batch.id] = {
      enrolled,
      attended: entry?.students.size ?? 0,
      attendedDays,
      sessionsSoFar: sessions,
      rate: possible > 0 ? Math.min(100, Math.round((attendedDays / possible) * 100)) : null,
    };
  }

  return { batches, students, coaches, stats };
}

/* ------------------------------ Batch form ------------------------------ */

const batchSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60, 'Name is too long'),
    audience: z.enum(BATCH_AUDIENCES),
    days: z.array(z.enum(WEEKDAYS)).min(1, 'Choose at least one day'),
    start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the start time'),
    end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the end time'),
    coach_id: z.guid().nullable(),
    is_active: z.boolean(),
  })
  .refine((value) => value.end_time !== value.start_time, { path: ['end_time'], message: TEXT.sameTimeError });

type BatchField = 'name' | 'audience' | 'days' | 'start_time' | 'end_time' | 'coach_id' | 'form';
type BatchErrors = Partial<Record<BatchField, string>>;

interface BatchDialogProps {
  batch: Batch | null;
  gymId: string;
  coaches: readonly Coach[];
  onClose: () => void;
  onSaved: () => void;
}

function BatchDialog({ batch, gymId, coaches, onClose, onSaved }: BatchDialogProps) {
  const [name, setName] = useState<string>(batch?.name ?? '');
  const [audience, setAudience] = useState<BatchAudience>(batch?.audience ?? 'mixed');
  const [days, setDays] = useState<Weekday[]>(batch?.days ?? []);
  const [startTime, setStartTime] = useState<string>(batch ? timeInput(batch.start_time) : '17:00');
  const [endTime, setEndTime] = useState<string>(batch ? timeInput(batch.end_time) : '18:00');
  const [coachId, setCoachId] = useState<string>(batch?.coach_id ?? '');
  const [active, setActive] = useState<boolean>(batch?.is_active ?? true);
  const [errors, setErrors] = useState<BatchErrors>({});
  const [saving, setSaving] = useState<boolean>(false);

  const coachOptions = useMemo<SelectOption[]>(
    () => coaches.map((coach) => ({ value: coach.id, label: `${coach.full_name} (${cap(coach.role)})` })),
    [coaches],
  );

  function toggleDay(day: Weekday): void {
    setDays((current) => (current.includes(day) ? current.filter((item) => item !== day) : WEEKDAYS.filter((item) => item === day || current.includes(item))));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;

    const parsed = batchSchema.safeParse({
      name,
      audience,
      days,
      start_time: startTime,
      end_time: endTime,
      coach_id: coachId === '' ? null : coachId,
      is_active: active,
    });

    if (!parsed.success) {
      const next: BatchErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'name' || field === 'audience' || field === 'days' || field === 'start_time' || field === 'end_time' || field === 'coach_id') {
          next[field] ??= issue.message;
        } else {
          next.form ??= issue.message;
        }
      }
      setErrors(next);
      return;
    }

    setErrors({});
    setSaving(true);

    const supabase = createClient();
    const values = parsed.data;
    const query = batch
      ? supabase.from('batches').update(values).eq('id', batch.id).eq('gym_id', gymId)
      : supabase.from('batches').insert({ ...values, gym_id: gymId, type: 'karate' });
    const { error } = await query.select('id').single();

    if (error) {
      setSaving(false);
      setErrors({
        form:
          error.code === 'PGRST116' || error.code === '42501'
            ? 'You are not allowed to change batches.'
            : 'Could not save the batch. Check your connection and try again.',
      });
      return;
    }

    toast.success(batch ? 'Batch updated' : 'Batch created');
    onSaved();
    onClose();
  }

  const FORM_ID = 'batch-form';

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      label={TEXT.pageTitle}
      title={batch ? TEXT.editBatch : TEXT.addBatch}
      size="md"
      footer={
        <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
            {TEXT.cancel}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="md" arrow={false} magnetic={false} loading={saving}>
            {TEXT.save}
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4" noValidate>
        <Input label="Batch name" required value={name} onChange={(event) => setName(event.target.value)} error={errors.name} maxLength={60} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={TEXT.audience}
            options={AUDIENCE_OPTIONS}
            value={audience}
            onChange={(event) => setAudience(event.target.value as BatchAudience)}
            error={errors.audience}
          />
          <Select
            label={TEXT.coach}
            options={coachOptions}
            placeholderOption="No coach yet"
            value={coachId}
            onChange={(event) => setCoachId(event.target.value)}
            error={errors.coach_id}
          />
        </div>

        <fieldset>
          <legend className="mb-2 px-1 text-sm text-muted">{TEXT.days}</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((day) => {
              const selected = days.includes(day);
              return (
                <button suppressHydrationWarning
                  key={day}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleDay(day)}
                  className={cn(
                    'h-10 min-w-14 rounded-full px-4 text-sm font-semibold transition-colors duration-300 ease-out-expo',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                    selected ? 'bg-accent text-accent-ink' : 'bg-tile text-muted hover:text-text',
                  )}
                >
                  {cap(day)}
                </button>
              );
            })}
          </div>
          {errors.days && (
            <p role="alert" className="mt-1.5 px-1 text-[13px] text-danger">
              {errors.days}
            </p>
          )}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={TEXT.startTime} type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} error={errors.start_time} />
          <Input
            label={TEXT.endTime}
            type="time"
            required
            value={endTime}
            onChange={(event) => setEndTime(event.target.value)}
            error={errors.end_time}
            hint={passesMidnight(startTime, endTime) ? TEXT.endsAfterMidnightHint : undefined}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-3 rounded-2xl bg-tile p-3">
          <input suppressHydrationWarning type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} className="size-5 accent-accent" />
          <span>
            <span className="block font-semibold">Batch is running</span>
            <span className="block text-[13px] text-muted">Stopped batches are hidden when adding new students.</span>
          </span>
        </label>

        {errors.form && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {errors.form}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------ Student assignment ------------------------------ */

interface AssignDialogProps {
  batch: Batch;
  gymId: string;
  students: readonly Student[];
  batchNames: ReadonlyMap<string, string>;
  onClose: () => void;
  onSaved: () => void;
}

function AssignDialog({ batch, gymId, students, batchNames, onClose, onSaved }: AssignDialogProps) {
  const initial = useMemo(() => new Set(students.filter((student) => student.batch_id === batch.id).map((student) => student.id)), [students, batch.id]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initial));
  const [search, setSearch] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Active students, plus anyone already in this batch (even if inactive now).
  const candidates = useMemo(
    () => students.filter((student) => student.status === 'active' || initial.has(student.id)),
    [students, initial],
  );
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return candidates;
    return candidates.filter((student) => student.name.toLowerCase().includes(term) || student.roll_no.toLowerCase().includes(term));
  }, [candidates, search]);

  const added = useMemo(() => [...selected].filter((id) => !initial.has(id)), [selected, initial]);
  const removed = useMemo(() => [...initial].filter((id) => !selected.has(id)), [selected, initial]);
  const changed = added.length + removed.length;

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save(): Promise<void> {
    if (saving || changed === 0) return;
    setSaving(true);
    setError(null);

    const supabase = createClient();
    const jobs: Array<{ ids: string[]; batchId: string | null }> = [
      ...chunk(added, ID_CHUNK).map((ids) => ({ ids, batchId: batch.id })),
      ...chunk(removed, ID_CHUNK).map((ids) => ({ ids, batchId: null })),
    ];

    let done = 0;
    for (const job of jobs) {
      const { data, error: updateError } = await supabase
        .from('members')
        .update({ batch_id: job.batchId })
        .in('id', job.ids)
        .eq('gym_id', gymId)
        .select('id');

      if (updateError || (data ?? []).length !== job.ids.length) {
        setSaving(false);
        setError(
          done > 0
            ? 'Some students were moved, but not all. Close this window and check the batch.'
            : 'Could not move the students. You may not be allowed to, or the connection failed.',
        );
        if (done > 0) onSaved();
        return;
      }
      done += job.ids.length;
    }

    toast.success('Students updated');
    onSaved();
    onClose();
  }

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      variant="drawer"
      size="md"
      label="Students"
      title={batch.name}
      description="Tick the students who attend this batch. A student can only be in one batch."
      footer={
        <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted" aria-live="polite">
            {selected.size} in this batch
            {changed > 0 ? ` · ${added.length} added, ${removed.length} removed` : ''}
          </p>
          <div className="flex gap-3">
            <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} loading={saving} disabled={changed === 0} onClick={() => void save()}>
              Save
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Input label="Search students" type="search" leftIcon={<Search />} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or roll number" />

        {error && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {error}
          </p>
        )}

        {shown.length === 0 ? (
          <p className="rounded-3xl bg-tile p-4 text-sm text-muted">{candidates.length === 0 ? 'There are no active karate students yet.' : 'No student matches your search.'}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((student) => {
              const checked = selected.has(student.id);
              const elsewhere = student.batch_id && student.batch_id !== batch.id ? batchNames.get(student.batch_id) : null;
              return (
                <li key={student.id}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-2xl border p-3 transition-colors duration-300 ease-out-expo',
                      checked ? 'border-accent bg-tile' : 'border-transparent bg-tile hover:border-border',
                    )}
                  >
                    <input suppressHydrationWarning type="checkbox" checked={checked} onChange={() => toggle(student.id)} className="size-5 shrink-0 accent-accent" />
                    <MemberAvatar name={student.name} photoUrl={student.photo_url} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{student.name}</span>
                      <span className="block font-mono text-[13px] tabular-nums text-accent">{student.roll_no}</span>
                    </span>
                    {elsewhere && checked === false && <Badge variant="frozen" size="sm">{elsewhere}</Badge>}
                    {elsewhere && checked && <Badge variant="expiring" size="sm">Moves from {elsewhere}</Badge>}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------ Batch card ------------------------------ */

interface BatchCardProps {
  batch: Batch;
  stats: BatchStats;
  coachName: string | null;
  index: number;
  canManage: boolean;
  onEdit: () => void;
  onAssign: () => void;
}

function BatchCard({ batch, stats, coachName, index, canManage, onEdit, onAssign }: BatchCardProps) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.li
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: Math.min(index, 8) * 0.06, ease: EASE_OUT_EXPO }}
      className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-xl font-semibold tracking-display">{batch.name}</h3>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted">
            <Clock className="size-4 shrink-0" aria-hidden="true" />
            <span className="font-mono tabular-nums">
              {formatClock(batch.start_time)} - {formatClock(batch.end_time)}
            </span>
          </p>
          {passesMidnight(batch.start_time, batch.end_time) && (
            <p className="mt-1 flex items-center gap-2 text-[13px] text-muted">
              <MoonStar className="size-4 shrink-0" aria-hidden="true" />
              {TEXT.endsNextDay}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          <Badge variant="outline" size="sm">
            {BATCH_AUDIENCE_LABELS[batch.audience]}
          </Badge>
          {!batch.is_active && (
            <Badge variant="frozen" size="sm">
              Stopped
            </Badge>
          )}
        </div>
      </div>

      <ul className="flex flex-wrap gap-1.5" aria-label="Class days">
        {WEEKDAYS.map((day) => {
          const on = batch.days.includes(day);
          return (
            <li
              key={day}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-semibold',
                on ? 'bg-accent text-accent-ink' : 'bg-tile text-muted-gray opacity-60',
              )}
            >
              {cap(day)}
            </li>
          );
        })}
      </ul>

      <p className="flex items-center gap-2 text-sm text-muted">
        <UserCog className="size-4 shrink-0" aria-hidden="true" />
        <span>Coach:</span>
        <span className="font-semibold text-text">{coachName ?? 'Not assigned'}</span>
      </p>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-tile p-3">
          <p className="font-mono text-2xl font-semibold tabular">{stats.enrolled}</p>
          <p className="text-[13px] text-muted">Students</p>
        </div>
        <div className="rounded-2xl bg-tile p-3">
          <p className="font-mono text-2xl font-semibold tabular">{stats.attended}</p>
          <p className="text-[13px] text-muted">Came this month</p>
        </div>
        <div className="rounded-2xl bg-tile p-3">
          <p className="font-mono text-2xl font-semibold tabular text-accent">{stats.rate === null ? '-' : `${stats.rate}%`}</p>
          <p className="text-[13px] text-muted">Attendance</p>
        </div>
      </div>

      <div>
        <div
          role="progressbar"
          aria-label={`Attendance of ${batch.name} this month`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={stats.rate ?? 0}
          className="h-2 overflow-hidden rounded-full bg-tile"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${stats.rate ?? 0}%` }} />
        </div>
        <p className="mt-2 text-[13px] text-muted">
          {stats.sessionsSoFar === 0
            ? 'No class days have passed yet this month.'
            : `${stats.attendedDays} student-days over ${stats.sessionsSoFar} class ${stats.sessionsSoFar === 1 ? 'day' : 'days'} so far.`}
        </p>
      </div>

      {canManage && (
        <div className="mt-auto flex flex-wrap gap-3 pt-1">
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} icon={<Users className="size-4" aria-hidden="true" />} onClick={onAssign}>
            Students
          </Button>
          <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} icon={<Pencil className="size-4" aria-hidden="true" />} onClick={onEdit}>
            Edit
          </Button>
        </div>
      )}
    </motion.li>
  );
}

/* ------------------------------ Page ------------------------------ */

type DialogState = { kind: 'none' } | { kind: 'batch'; batch: Batch | null } | { kind: 'assign'; batch: Batch };

export default function KarateBatchesPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const canManage = role === 'owner' || role === 'admin';

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });

  const requestRef = useRef<number>(0);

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
      setError('Could not load the batches. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId]);

  useEffect(() => {
    void load();
  }, [load]);

  const batchNames = useMemo(() => new Map((data?.batches ?? []).map((batch) => [batch.id, batch.name] as const)), [data]);
  const coachNames = useMemo(() => new Map((data?.coaches ?? []).map((coach) => [coach.id, coach.full_name] as const)), [data]);

  const unassigned = useMemo(
    () => (data?.students ?? []).filter((student) => student.status === 'active' && !student.batch_id).length,
    [data],
  );

  const isLoading = loading || authLoading || !gymId;
  const batches = data?.batches ?? [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{TEXT.pageTitle}</h1>
          <p className="mt-2 max-w-2xl text-muted">Class timings, coaches and the students of every karate batch, with this month&apos;s attendance.</p>
          {!isLoading && !error && unassigned > 0 && (
            <p className="mt-1 text-sm text-warning" aria-live="polite">
              {unassigned} active {unassigned === 1 ? 'student is' : 'students are'} not in any batch.
            </p>
          )}
        </div>
        {canManage && (
          <Button
            type="button"
            variant="primary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => setDialog({ kind: 'batch', batch: null })}
            disabled={isLoading || Boolean(error)}
          >
            {TEXT.addBatch}
          </Button>
        )}
      </header>

      {error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold text-danger">{error}</p>
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => void load()}>
            {TEXT.retry}
          </Button>
        </div>
      )}

      {isLoading && !error ? (
        <div role="status" aria-label={TEXT.loading} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <div key={item} className="skeleton h-80" />
          ))}
        </div>
      ) : !error && batches.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
          <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
            <CalendarDays className="size-7" />
          </span>
          <h2 className="text-xl font-semibold tracking-display">No karate batches yet</h2>
          <p className="max-w-md text-muted">
            {canManage ? 'Create the first batch with its days and timing, then add students to it.' : 'The owner or reception will create the batches.'}
          </p>
          {canManage && (
            <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => setDialog({ kind: 'batch', batch: null })}>
              {TEXT.addBatch}
            </Button>
          )}
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {batches.map((batch, index) => (
            <BatchCard
              key={batch.id}
              batch={batch}
              index={index}
              stats={data?.stats[batch.id] ?? { enrolled: 0, attended: 0, attendedDays: 0, sessionsSoFar: 0, rate: null }}
              coachName={batch.coach_id ? (coachNames.get(batch.coach_id) ?? null) : null}
              canManage={canManage}
              onEdit={() => setDialog({ kind: 'batch', batch })}
              onAssign={() => setDialog({ kind: 'assign', batch })}
            />
          ))}
        </ul>
      )}

      {dialog.kind === 'batch' && gymId && (
        <BatchDialog
          key={dialog.batch?.id ?? 'new'}
          batch={dialog.batch}
          gymId={gymId}
          coaches={data?.coaches ?? []}
          onClose={() => setDialog({ kind: 'none' })}
          onSaved={() => void load()}
        />
      )}

      {dialog.kind === 'assign' && gymId && (
        <AssignDialog
          key={dialog.batch.id}
          batch={dialog.batch}
          gymId={gymId}
          students={data?.students ?? []}
          batchNames={batchNames}
          onClose={() => setDialog({ kind: 'none' })}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
