'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Pencil, Search, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type SortState, type TableColumn } from '@/components/ui/Table';
import { ATTENDANCE_METHODS, SESSIONS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { minutesBetween, sessionForTime, sessionLabel, visitCrossesMidnight } from '@/lib/attendance';
import { createClient } from '@/lib/supabase/client';
import { cn, formatDate, formatDuration, formatTime, getKarachiParts, karachiDateKey, todayKarachi } from '@/lib/utils';
import {
  attendanceEditSchema,
  type AttendanceMemberBrief,
  type AttendanceRecord,
  type AttendanceWithMember,
} from '@/types/attendance';

/*
 * Attendance history and corrections.
 * Filter visits by date, member, method, session and auto check-out. Owners and admins can correct the times of a
 * visit; every correction needs a reason and is written to audit_logs (and rolled back if that write fails).
 *
 * A visit is listed on the Karachi day it STARTED. A check-in at 11:30 PM with a check-out at 12:40 AM is ONE visit
 * of 70 minutes on the first day; its check-out cell is marked "next day".
 */

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;
const MAX_MEMBER_MATCHES = 100;

/** Asia/Karachi has no daylight saving time, so its offset never changes. */
const KARACHI_OFFSET = '+05:00';

const MEMBER_BRIEF = 'member:members(id, roll_no, name, type, photo_url, belt)';
const ATTENDANCE_SELECT = `id, gym_id, member_id, date, check_in_time, check_out_time, duration_minutes, session, method, auto_checkout, marked_by, edited_by, edited_at, created_at, ${MEMBER_BRIEF}`;

/** Table column key -> database column used for server-side sorting. */
const SORT_COLUMNS: Record<string, string> = {
  in: 'check_in_time',
  duration: 'duration_minutes',
};

type AutoFilter = 'all' | 'only' | 'exclude';

interface AttendanceRow extends AttendanceRecord {
  member: AttendanceMemberBrief | null;
}

const METHOD_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'All methods' },
  ...ATTENDANCE_METHODS.map((method) => ({
    value: method,
    label: method === 'qr' ? 'QR scan' : method === 'roll' ? 'Roll number' : 'Manual',
  })),
];

/** The gym is closed in the afternoon, so that session is not offered as a normal filter. */
const SESSION_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'All sessions' },
  ...SESSIONS.filter((session) => session.gymOpen).map((session) => ({ value: session.key, label: session.label })),
];

const AUTO_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'All visits' },
  { value: 'only', label: 'Auto check-out only' },
  { value: 'exclude', label: 'Without auto check-out' },
];

/* ------------------------------ Helpers ------------------------------ */

/** "YYYY-MM-DD" moved by a number of days (calendar arithmetic, no time zones involved). */
function shiftDate(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const moved = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return moved.toISOString().slice(0, 10);
}

/** Removes characters that have a meaning inside a PostgREST filter expression. */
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

/** "HH:MM" of a moment in Asia/Karachi, for <input type="time">. */
function karachiTimeValue(iso: string | null): string {
  const parts = getKarachiParts(iso);
  if (!parts) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}

/**
 * The Karachi day of a check-out typed as a clock time. A visit never lasts a whole day, so a check-out that is
 * earlier on the clock than the check-in happened after midnight, on the day after the visit started.
 */
function checkOutDay(visitDate: string, inTime: string, outTime: string): string {
  return outTime < inTime ? shiftDate(visitDate, 1) : visitDate;
}

/** Joins a Karachi calendar day and a "HH:MM" clock time into an ISO string with the +05:00 offset. */
function karachiIso(dateKey: string, hhmm: string): string {
  return `${dateKey}T${hhmm}:00${KARACHI_OFFSET}`;
}

function sameMoment(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return new Date(a).getTime() === new Date(b).getTime();
}

interface DatePreset {
  key: string;
  label: string;
  days: number;
}

const PRESETS: readonly DatePreset[] = [
  { key: 'today', label: 'Today', days: 1 },
  { key: 'week', label: 'Last 7 days', days: 7 },
  { key: 'month', label: 'Last 30 days', days: 30 },
];

/* ------------------------------ Correction dialog ------------------------------ */

interface FieldErrors {
  check_in_time?: string;
  check_out_time?: string;
  reason?: string;
  form?: string;
}

interface EditDialogProps {
  visit: AttendanceWithMember;
  gymId: string;
  profileId: string;
  onClose: () => void;
  onSaved: () => void;
}

function EditVisitDialog({ visit, gymId, profileId, onClose, onSaved }: EditDialogProps) {
  const originalIn = karachiTimeValue(visit.check_in_time);
  const originalOut = karachiTimeValue(visit.check_out_time);

  const [inTime, setInTime] = useState<string>(originalIn);
  const [outTime, setOutTime] = useState<string>(originalOut);
  const [reason, setReason] = useState<string>('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState<boolean>(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;

    if (!inTime) {
      setErrors({ check_in_time: 'Enter the check-in time' });
      return;
    }

    // An untouched time keeps its exact stored value (including seconds).
    const inDate = karachiDateKey(visit.check_in_time) ?? visit.date;
    const nextIn = inTime === originalIn ? visit.check_in_time : karachiIso(inDate, inTime);
    const nextOut =
      outTime === ''
        ? null
        : outTime === originalOut
          ? visit.check_out_time
          : karachiIso(checkOutDay(inDate, inTime, outTime), outTime);

    if (sameMoment(nextIn, visit.check_in_time) && sameMoment(nextOut, visit.check_out_time)) {
      setErrors({ form: 'Change at least one time before saving.' });
      return;
    }

    const parsed = attendanceEditSchema.safeParse({
      attendance_id: visit.id,
      check_in_time: nextIn,
      check_out_time: nextOut,
      reason,
    });

    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'check_in_time' || field === 'check_out_time' || field === 'reason') {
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

    const edit = parsed.data;
    const supabase = createClient();

    const before = {
      check_in_time: visit.check_in_time,
      check_out_time: visit.check_out_time,
      duration_minutes: visit.duration_minutes,
      session: visit.session,
      auto_checkout: visit.auto_checkout,
    };
    const after = {
      check_in_time: edit.check_in_time,
      check_out_time: edit.check_out_time,
      duration_minutes: edit.check_out_time ? minutesBetween(edit.check_in_time, edit.check_out_time) : null,
      session: sessionForTime(edit.check_in_time),
      // A time set by a person is no longer an automatic closing-time check-out.
      auto_checkout: sameMoment(edit.check_out_time, visit.check_out_time) ? visit.auto_checkout : false,
    };

    const { error: updateError } = await supabase
      .from('attendance')
      .update({ ...after, edited_by: profileId, edited_at: new Date().toISOString() })
      .eq('id', visit.id)
      .eq('gym_id', gymId)
      .select('id')
      .single();

    if (updateError) {
      setSaving(false);
      if (updateError.code === '23505') {
        setErrors({ form: 'This member already has another open visit, so this visit cannot be reopened.' });
      } else if (updateError.code === 'PGRST116') {
        setErrors({ form: 'You are not allowed to correct this visit, or it no longer exists.' });
      } else {
        setErrors({ form: 'Could not save the correction. Check your connection and try again.' });
      }
      return;
    }

    const { error: auditError } = await supabase.from('audit_logs').insert({
      gym_id: gymId,
      user_id: profileId,
      actor: 'user',
      action: 'attendance_edit',
      table_name: 'attendance',
      record_id: visit.id,
      old_value: before,
      new_value: { ...after, reason: edit.reason },
    });

    if (auditError) {
      // No change may stay without a log entry: put the visit back as it was.
      await supabase
        .from('attendance')
        .update({ ...before, edited_by: visit.edited_by, edited_at: visit.edited_at })
        .eq('id', visit.id)
        .eq('gym_id', gymId);
      setSaving(false);
      setErrors({ form: 'The audit log could not be written, so the correction was cancelled. Please try again.' });
      return;
    }

    toast.success('Visit corrected and saved in the audit log');
    onSaved();
    onClose();
  }

  const FORM_ID = 'edit-visit-form';

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      label={t('attendance.edit')}
      title={visit.member.name}
      description={`${visit.member.roll_no} · ${formatDate(visit.date, 'long')}`}
      size="md"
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
        <p className="flex items-start gap-2 rounded-2xl bg-tile p-3 text-sm text-muted">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
          <span>{t('attendance.editHint')} Times are in Pakistan time.</span>
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label={t('attendance.checkIn')}
            type="time"
            required
            value={inTime}
            onChange={(event) => setInTime(event.target.value)}
            error={errors.check_in_time}
          />
          <Input
            label={t('attendance.checkOut')}
            type="time"
            value={outTime}
            onChange={(event) => setOutTime(event.target.value)}
            error={errors.check_out_time}
            hint={
              outTime !== '' && inTime !== '' && outTime < inTime
                ? 'Earlier than the check-in, so this counts as the next day (after midnight).'
                : 'Leave empty if the member is still inside. After midnight counts as the next day.'
            }
          />
        </div>

        <Textarea
          label="Reason for the correction"
          required
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          error={errors.reason}
          hint="For example: member forgot to scan out."
        />

        {errors.form && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {errors.form}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function AttendanceHistoryPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const canEdit = role === 'owner' || role === 'admin';

  const today = todayKarachi();

  const [from, setFrom] = useState<string>(() => shiftDate(todayKarachi(), -6));
  const [to, setTo] = useState<string>(() => todayKarachi());
  const [search, setSearch] = useState<string>('');
  const [method, setMethod] = useState<string>('all');
  const [session, setSession] = useState<string>('all');
  const [autoFilter, setAutoFilter] = useState<AutoFilter>('all');
  const [page, setPage] = useState<number>(1);
  const [sort, setSort] = useState<SortState | null>(null);

  const [rows, setRows] = useState<AttendanceWithMember[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<AttendanceWithMember | null>(null);

  const requestRef = useRef<number>(0);
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);

  const rangeError = !from || !to ? 'Choose both dates' : from > to ? 'The end date must be on or after the start date' : null;

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    if (rangeError) {
      requestRef.current += 1;
      setRows([]);
      setTotal(0);
      setError(null);
      setLoading(false);
      return;
    }

    const requestId = ++requestRef.current;
    setLoading(true);
    const supabase = createClient();

    // Member filter: find the matching members first, then filter the visits by their ids.
    let memberIds: string[] | null = null;
    const term = sanitizeSearch(debouncedSearch);
    if (term) {
      const { data: found, error: memberError } = await supabase
        .from('members')
        .select('id')
        .eq('gym_id', gymId)
        .or(`name.ilike.%${term}%,roll_no.ilike.%${term}%`)
        .limit(MAX_MEMBER_MATCHES);

      if (requestId !== requestRef.current) return;
      if (memberError) {
        setError('Could not search members. Check your connection and try again.');
        setLoading(false);
        return;
      }
      memberIds = ((found ?? []) as Array<{ id: string }>).map((member) => member.id);
      if (memberIds.length === 0) {
        setRows([]);
        setTotal(0);
        setError(null);
        setLoading(false);
        return;
      }
    }

    let query = supabase
      .from('attendance')
      .select(ATTENDANCE_SELECT, { count: 'exact' })
      .eq('gym_id', gymId)
      .gte('date', from)
      .lte('date', to);

    if (memberIds) query = query.in('member_id', memberIds);
    if (method !== 'all') query = query.eq('method', method);
    if (session !== 'all') query = query.eq('session', session);
    if (autoFilter === 'only') query = query.eq('auto_checkout', true);
    if (autoFilter === 'exclude') query = query.eq('auto_checkout', false);

    const sortColumn = sort ? SORT_COLUMNS[sort.key] : undefined;
    if (sort && sortColumn) {
      query = query.order(sortColumn, { ascending: sort.direction === 'asc', nullsFirst: false });
    } else {
      query = query.order('check_in_time', { ascending: false });
    }

    const start = (page - 1) * PAGE_SIZE;
    const { data, count, error: queryError } = await query.order('id', { ascending: true }).range(start, start + PAGE_SIZE - 1);

    // A newer request has started: drop this answer.
    if (requestId !== requestRef.current) return;

    if (queryError) {
      setError('Could not load the attendance history. Check your connection and try again.');
      setLoading(false);
      return;
    }

    const loaded = ((data ?? []) as unknown as AttendanceRow[]).filter((row): row is AttendanceWithMember => row.member !== null);
    setRows(loaded);
    setTotal(count ?? 0);
    setError(null);
    setLoading(false);
  }, [gymId, from, to, rangeError, debouncedSearch, method, session, autoFilter, sort, page]);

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

  const isFiltered = search.trim().length > 0 || method !== 'all' || session !== 'all' || autoFilter !== 'all';

  function applyPreset(days: number): void {
    setFrom(shiftDate(today, -(days - 1)));
    setTo(today);
    setPage(1);
  }

  function resetFilters(): void {
    setSearch('');
    setMethod('all');
    setSession('all');
    setAutoFilter('all');
    applyPreset(7);
  }

  const columns: TableColumn<AttendanceWithMember>[] = [
    {
      key: 'date',
      header: 'Visit date',
      mono: true,
      cell: (record) => formatDate(record.date),
    },
    {
      key: 'member',
      header: 'Member',
      primary: true,
      className: 'min-w-[13rem]',
      cell: (record) => (
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar name={record.member.name} photoUrl={record.member.photo_url} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{record.member.name}</p>
            <p className="font-mono text-[13px] tabular-nums text-accent">{record.member.roll_no}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'in',
      header: t('attendance.checkIn'),
      mono: true,
      sortable: true,
      cell: (record) => formatTime(record.check_in_time),
    },
    {
      key: 'out',
      header: t('attendance.checkOut'),
      mono: true,
      cell: (record) =>
        record.check_out_time ? (
          <span className="inline-flex flex-wrap items-baseline gap-x-2">
            {formatTime(record.check_out_time)}
            {visitCrossesMidnight(record.check_in_time, record.check_out_time) ? (
              <span className="font-sans text-xs font-medium text-muted">next day</span>
            ) : null}
          </span>
        ) : (
          <Badge variant="active" size="sm" dot pulse>
            {t('status.attendance.insideNow')}
          </Badge>
        ),
    },
    {
      key: 'duration',
      header: t('attendance.duration'),
      mono: true,
      sortable: true,
      cell: (record) => (record.duration_minutes !== null ? formatDuration(record.duration_minutes) : '-'),
    },
    {
      key: 'session',
      header: t('attendance.session'),
      hideOnMobile: true,
      cell: (record) => sessionLabel(record.session),
    },
    {
      key: 'method',
      header: t('attendance.method'),
      hideOnMobile: true,
      cell: (record) => <span className="text-muted">{t(`attendance.methods.${record.method}`)}</span>,
    },
    {
      key: 'flags',
      header: 'Note',
      mobileLabel: 'Note',
      cell: (record) => (
        <div className="flex flex-wrap gap-1.5">
          {record.auto_checkout && (
            <Badge variant="expiring" size="sm">
              {t('attendance.autoCheckout')}
            </Badge>
          )}
          {record.edited_at && (
            <Badge variant="frozen" size="sm">
              Corrected
            </Badge>
          )}
          {!record.auto_checkout && !record.edited_at && <span className="text-muted">-</span>}
        </div>
      ),
    },
    ...(canEdit
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'end',
            mobileLabel: 'Actions',
            cell: (record: AttendanceWithMember) => (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                icon={<Pencil className="size-4" aria-hidden="true" />}
                aria-label={`${t('attendance.edit')}: ${record.member.name}`}
                magnetic={false}
                onClick={() => setEditing(record)}
              />
            ),
          } satisfies TableColumn<AttendanceWithMember>,
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('nav.history')}</h1>
        <p className="mt-2 max-w-2xl text-muted">
          {canEdit
            ? 'Every visit of the chosen days. If a member forgot to scan, correct the time here. Each correction needs a reason and is saved in the audit log.'
            : 'Every visit of the chosen days.'}
        </p>
        <p className="mt-1 text-sm text-muted" aria-live="polite">
          {loading && rows.length === 0 ? t('states.loading') : `${total} ${total === 1 ? 'visit' : 'visits'}${isFiltered ? ' match your filters' : ''}`}
        </p>
      </header>

      <section aria-label="Filters" className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick date ranges">
          {PRESETS.map((preset) => {
            const active = to === today && from === shiftDate(today, -(preset.days - 1));
            return (
              <button suppressHydrationWarning
                key={preset.key}
                type="button"
                aria-pressed={active}
                onClick={() => applyPreset(preset.days)}
                className={cn(
                  'h-10 rounded-full px-5 text-sm font-semibold transition-colors duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  active ? 'bg-accent text-accent-ink' : 'bg-tile text-muted hover:text-text',
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Input
            label="From"
            type="date"
            value={from}
            max={today}
            onChange={(event) => {
              setFrom(event.target.value);
              setPage(1);
            }}
          />
          <Input
            label="To"
            type="date"
            value={to}
            max={today}
            error={rangeError ?? undefined}
            onChange={(event) => {
              setTo(event.target.value);
              setPage(1);
            }}
          />
          <Input
            label="Member"
            type="search"
            leftIcon={<Search />}
            value={search}
            placeholder="Name or roll number"
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            label={t('attendance.method')}
            options={METHOD_FILTER_OPTIONS}
            value={method}
            onChange={(event) => {
              setMethod(event.target.value);
              setPage(1);
            }}
          />
          <Select
            label={t('attendance.session')}
            options={SESSION_FILTER_OPTIONS}
            value={session}
            onChange={(event) => {
              setSession(event.target.value);
              setPage(1);
            }}
          />
          <Select
            label={t('attendance.autoCheckout')}
            options={AUTO_FILTER_OPTIONS}
            value={autoFilter}
            onChange={(event) => {
              setAutoFilter(event.target.value as AutoFilter);
              setPage(1);
            }}
          />
        </div>

        {(isFiltered || from !== shiftDate(today, -6) || to !== today) && (
          <div>
            <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={resetFilters}>
              {t('actions.reset')}
            </Button>
          </div>
        )}
      </section>

      <Table<AttendanceWithMember>
        caption={t('nav.history')}
        columns={columns}
        rows={rows}
        getRowId={(record) => record.id}
        loading={loading || authLoading}
        error={error}
        onRetry={() => void load()}
        filtered={isFiltered}
        emptyTitle="No visits found"
        emptyHint="There are no visits in these days. Try a longer date range."
        pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
        sort={sort}
        onSortChange={(next) => {
          setSort(next);
          setPage(1);
        }}
      />

      {editing && gymId && profile && (
        <EditVisitDialog
          key={editing.id}
          visit={editing}
          gymId={gymId}
          profileId={profile.id}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
