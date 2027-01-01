'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Activity, BarChart3, Clock, History, LogIn, LogOut, ScanLine, Users } from 'lucide-react';
import { ScanResultCard } from '@/components/attendance/ScanResultCard';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { StatCard, WidgetCard, WidgetRowsSkeleton, WidgetState } from '@/components/dashboard/StatCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Table, type TableColumn } from '@/components/ui/Table';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { useAttendance, useNow as useTick, type InsideNowLive, type ScanActionResult } from '@/hooks/useAttendance';
import { formatRunningTimer, minutesBetween, sessionLabel, visitCrossesMidnight, visitDurationLabel } from '@/lib/attendance';
import { parseScannedCode } from '@/lib/qr';
import { createClient } from '@/lib/supabase/client';
import { cn, formatDate, formatTime, karachiDateKey } from '@/lib/utils';
import { isSuccessfulScan, type AttendanceWithMember, type ScanResult } from '@/types/attendance';
import type { MemberType } from '@/types/member';

/*
 * Attendance - today overview.
 * Totals of the day, who is inside right now, today's visits and a quick manual IN / OUT box for reception.
 * Everything updates live through useAttendance (realtime + safety poll).
 *
 * "Today" is the Asia/Karachi calendar day. A visit belongs to the day it STARTED: someone who checks in at
 * 11:30 PM and leaves at 12:40 AM stays one visit on the first day. The inside list is not tied to a day, so
 * people who came in before midnight are still listed after midnight until they check out (or the nightly
 * auto check-out closes them).
 */

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

type TypeTab = MemberType | 'all';

const TYPE_TABS: ReadonlyArray<{ key: TypeTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'gym', label: 'Gym' },
  { key: 'karate', label: 'Karate' },
];

type EntryAction = 'in' | 'out' | 'toggle';

/* ------------------------------ Inside now ------------------------------ */

/** Running timer "01:25:09". Only this small element re-renders every second. */
function RunningTimer({ checkIn }: { checkIn: string }) {
  const nowMs = useTick(1000);
  return (
    <span className="font-mono text-base font-semibold tabular text-accent">
      {formatRunningTimer(checkIn, new Date(nowMs))}
    </span>
  );
}

interface InsideRowProps {
  person: InsideNowLive;
  index: number;
  linkProfile: boolean;
  /** Today in Asia/Karachi, "YYYY-MM-DD". A check-in on an earlier day is labelled "yesterday". */
  today: string;
}

function InsideRow({ person, index, linkProfile, today }: InsideRowProps) {
  const reduceMotion = useReducedMotion();
  const startedEarlier = (karachiDateKey(person.check_in_time) ?? today) < today;

  return (
    <motion.li
      layout={reduceMotion ? false : 'position'}
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.45, delay: Math.min(index, 8) * 0.05, ease: EASE_OUT_EXPO }}
      className="flex items-center gap-3 rounded-2xl bg-tile p-3"
    >
      <MemberAvatar name={person.name} photoUrl={person.photo_url} />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {linkProfile ? (
            <Link
              href={`/members/${person.member_id}`}
              className="truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent"
            >
              {person.name}
            </Link>
          ) : (
            <span className="truncate font-semibold">{person.name}</span>
          )}
          <Badge size="sm" variant={person.type === 'karate' ? 'active' : 'info'}>
            {t(person.type === 'karate' ? 'terms.karate' : 'terms.gym')}
          </Badge>
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          <span className="font-mono">{person.roll_no}</span>
          <span aria-hidden="true">·</span>
          <span>
            {t('dashboard.lists.insideSince', { time: formatTime(person.check_in_time) })}
            {startedEarlier ? ' (yesterday)' : ''}
          </span>
        </p>
      </div>

      <RunningTimer checkIn={person.check_in_time} />
    </motion.li>
  );
}

interface InsidePanelProps {
  people: readonly InsideNowLive[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  linkProfile: boolean;
  today: string;
}

function InsidePanel({ people, loading, error, onRetry, linkProfile, today }: InsidePanelProps) {
  return (
    <WidgetCard
      title={t('dashboard.lists.liveInside')}
      count={loading || error ? undefined : people.length}
      action={<span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent animate-pulse-lime" />}
    >
      {loading ? (
        <WidgetRowsSkeleton rows={4} />
      ) : error ? (
        <WidgetState tone="error" title={t('states.error')} text={error} onRetry={onRetry} />
      ) : people.length === 0 ? (
        <WidgetState tone="empty" title={t('dashboard.lists.nobodyInside')} />
      ) : (
        <div
          role="region"
          aria-label={t('dashboard.lists.liveInside')}
          tabIndex={0}
          className="-mr-1 max-h-[26rem] overflow-y-auto pr-1 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <ul className="flex flex-col gap-2">
            <AnimatePresence initial={false}>
              {people.map((person, index) => (
                <InsideRow key={person.attendance_id} person={person} index={index} linkProfile={linkProfile} today={today} />
              ))}
            </AnimatePresence>
          </ul>
        </div>
      )}
    </WidgetCard>
  );
}

/* ------------------------------ Quick manual entry ------------------------------ */

interface OpenVisitCheck {
  inside: boolean;
  name: string | null;
}

/** Asks the database (not the screen) whether the member has an open visit, so a stale list can never flip a visit by mistake. */
async function checkOpenVisit(gymId: string, rollNo: string): Promise<OpenVisitCheck | null> {
  const { data, error } = await createClient()
    .from('attendance')
    .select('id, member:members!inner(roll_no, name)')
    .eq('gym_id', gymId)
    .is('check_out_time', null)
    .eq('member.roll_no', rollNo)
    .limit(1);

  if (error) return null;
  const row = (data ?? [])[0] as unknown as { member: { name: string } | Array<{ name: string }> | null } | undefined;
  if (!row) return { inside: false, name: null };
  const member = Array.isArray(row.member) ? row.member[0] : row.member;
  return { inside: true, name: member?.name ?? null };
}

interface QuickEntryProps {
  gymId: string | null;
  scan: (code: string) => Promise<ScanActionResult>;
  scanning: boolean;
  lastScan: ScanResult | null;
  onDismissResult: () => void;
}

function QuickEntry({ gymId, scan, scanning, lastScan, onDismissResult }: QuickEntryProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [roll, setRoll] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<EntryAction | null>(null);

  async function run(action: EntryAction): Promise<void> {
    if (!gymId || busy !== null) return;

    const parsed = parseScannedCode(roll);
    if (!parsed.ok) {
      setError('Enter a roll number like GYM-0007 or KRT-0012.');
      inputRef.current?.focus();
      return;
    }

    setBusy(action);
    setError(null);

    if (action !== 'toggle') {
      const state = await checkOpenVisit(gymId, parsed.rollNo);
      if (state === null) {
        setError('Could not check the member. Check your connection and try again.');
        setBusy(null);
        return;
      }
      if (action === 'in' && state.inside) {
        setError(`${state.name ?? parsed.rollNo} is already inside. Use Check out instead.`);
        setBusy(null);
        return;
      }
      if (action === 'out' && !state.inside) {
        setError(`${parsed.rollNo} is not checked in right now.`);
        setBusy(null);
        return;
      }
    }

    const outcome = await scan(parsed.rollNo);
    setBusy(null);

    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    if (isSuccessfulScan(outcome.result)) {
      setRoll('');
      inputRef.current?.focus();
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run('toggle');
  }

  const disabled = !gymId || busy !== null || scanning;

  return (
    <section
      aria-labelledby="quick-entry-title"
      className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6"
    >
      <div>
        <h2 id="quick-entry-title" className="text-lg font-semibold tracking-display">
          Quick check-in / check-out
        </h2>
        <p className="mt-1 text-sm text-muted">Type the roll number when a card is lost or the scanner is busy.</p>
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
        <Input
          ref={inputRef}
          label={t('scan.manualEntry')}
          placeholder={t('scan.manualPlaceholder')}
          value={roll}
          onChange={(event) => {
            setRoll(event.target.value.toUpperCase());
            if (error) setError(null);
          }}
          error={error ?? undefined}
          hint="Press Enter to switch automatically, or choose a button."
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          className="font-mono"
        />

        <div className="grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant="primary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<LogIn className="size-4" aria-hidden="true" />}
            loading={busy === 'in'}
            disabled={disabled}
            onClick={() => void run('in')}
          >
            {t('attendance.checkIn')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<LogOut className="size-4" aria-hidden="true" />}
            loading={busy === 'out'}
            disabled={disabled}
            onClick={() => void run('out')}
          >
            {t('attendance.checkOut')}
          </Button>
        </div>
        {/* Lets the Enter key submit the form. */}
        <button suppressHydrationWarning type="submit" className="sr-only" tabIndex={-1} disabled={disabled}>
          {t('actions.submit')}
        </button>
      </form>

      <ScanResultCard result={lastScan} onDismiss={onDismissResult} />
    </section>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function AttendanceTodayPage() {
  const { profile, role } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const {
    records,
    inside,
    insideCount,
    staleOpenCount,
    uniqueVisitors,
    date,
    loading,
    error,
    refresh,
    scan,
    scanning,
    lastScan,
    clearLastScan,
  } = useAttendance({ gymId });

  const [tab, setTab] = useState<TypeTab>('all');

  const visibleRecords = useMemo<AttendanceWithMember[]>(
    () => (tab === 'all' ? records : records.filter((record) => record.member.type === tab)),
    [records, tab],
  );
  const visibleInside = useMemo<InsideNowLive[]>(
    () => (tab === 'all' ? inside : inside.filter((person) => person.type === tab)),
    [inside, tab],
  );

  const insideGym = inside.filter((person) => person.type === 'gym').length;
  const insideKarate = insideCount - insideGym;

  /** Average of finished visits. Auto check-outs are left out: the member did not really stay until closing time. */
  const averageStay = useMemo<number | null>(() => {
    const finished = records.filter((record) => record.duration_minutes !== null && !record.auto_checkout);
    if (finished.length === 0) return null;
    const total = finished.reduce((sum, record) => sum + (record.duration_minutes ?? 0), 0);
    return Math.round(total / finished.length);
  }, [records]);

  const now = new Date();
  const isLoading = loading || !gymId;

  const columns: TableColumn<AttendanceWithMember>[] = [
    {
      key: 'member',
      header: 'Member',
      primary: true,
      className: 'min-w-[13rem]',
      sortValue: (record) => record.member.name.toLowerCase(),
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
      key: 'type',
      header: 'Type',
      cell: (record) => <Badge variant="outline">{t(record.member.type === 'karate' ? 'terms.karate' : 'terms.gym')}</Badge>,
    },
    {
      key: 'in',
      header: t('attendance.checkIn'),
      mono: true,
      sortValue: (record) => record.check_in_time,
      cell: (record) => formatTime(record.check_in_time),
    },
    {
      key: 'out',
      header: t('attendance.checkOut'),
      mono: true,
      sortValue: (record) => record.check_out_time ?? '9999',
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
      sortValue: (record) => record.duration_minutes ?? minutesBetween(record.check_in_time, null, now),
      cell: (record) => visitDurationLabel(record, now),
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
      cell: (record) =>
        record.auto_checkout ? (
          <Badge variant="expiring" size="sm">
            {t('attendance.autoCheckout')}
          </Badge>
        ) : record.edited_at ? (
          <Badge variant="frozen" size="sm">
            Corrected
          </Badge>
        ) : (
          <span className="text-muted">-</span>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('attendance.title')}</h1>
          <p className="mt-2 text-muted">
            {t('attendance.today')} · {formatDate(date, 'long')}
          </p>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Each visit is listed on the day it started, so a late check-in that ends after midnight stays on its own day.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            href="/attendance/scan"
            variant="primary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<ScanLine className="size-4" aria-hidden="true" />}
          >
            {t('nav.scan')}
          </Button>
          <Button
            href="/attendance/history"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<History className="size-4" aria-hidden="true" />}
          >
            {t('nav.history')}
          </Button>
          <Button
            href="/attendance/reports"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<BarChart3 className="size-4" aria-hidden="true" />}
          >
            {t('nav.attendanceReports')}
          </Button>
        </div>
      </header>

      <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          index={0}
          label={t('attendance.insideNow')}
          value={isLoading ? null : insideCount}
          icon={<Activity className="size-5" aria-hidden="true" />}
          live
          highlight
          hint={isLoading ? undefined : `${insideGym} gym · ${insideKarate} karate`}
          loading={isLoading}
        />
        <StatCard
          index={1}
          label={t('attendance.totalVisits')}
          value={isLoading ? null : records.length}
          icon={<LogIn className="size-5" aria-hidden="true" />}
          hint="All check-ins today"
          loading={isLoading}
        />
        <StatCard
          index={2}
          label="Members visited"
          value={isLoading ? null : uniqueVisitors}
          icon={<Users className="size-5" aria-hidden="true" />}
          hint="Different people today"
          loading={isLoading}
        />
        <StatCard
          index={3}
          label={t('attendance.averageDuration')}
          value={isLoading ? null : averageStay}
          suffix="min"
          icon={<Clock className="size-5" aria-hidden="true" />}
          hint="Finished visits only"
          loading={isLoading}
        />
      </section>

      {!isLoading && staleOpenCount > 0 ? (
        <p
          role="status"
          className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-text"
        >
          {staleOpenCount === 1
            ? '1 visit from an earlier day is still open. '
            : `${staleOpenCount} visits from earlier days are still open. `}
          They are not counted as inside. The nightly auto check-out closes them, or you can correct them in
          Attendance history.
        </p>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_25rem]">
        {/* On phones this column comes first: reception uses the quick entry and the inside list most. */}
        <div className="order-first flex flex-col gap-6 lg:order-none lg:col-start-2 lg:row-start-1">
          <QuickEntry
            gymId={gymId}
            scan={(code) => scan(code, 'manual')}
            scanning={scanning}
            lastScan={lastScan}
            onDismissResult={clearLastScan}
          />
          <InsidePanel
            people={visibleInside}
            loading={isLoading}
            error={error}
            onRetry={() => void refresh()}
            linkProfile={role !== 'trainer'}
            today={date}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold tracking-display">Today&apos;s visits</h2>
            <div
              role="tablist"
              aria-label="Member type"
              className="grid w-full max-w-xs grid-cols-3 gap-1.5 rounded-full bg-tile p-1.5 sm:w-auto"
            >
              {TYPE_TABS.map((item) => {
                const selected = tab === item.key;
                return (
                  <button suppressHydrationWarning
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(item.key)}
                    className={cn(
                      'h-9 rounded-full px-4 text-sm font-semibold transition-colors duration-300 ease-out-expo',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <Table<AttendanceWithMember>
            caption="Today's visits"
            columns={columns}
            rows={visibleRecords}
            getRowId={(record) => record.id}
            loading={isLoading}
            error={error}
            onRetry={() => void refresh()}
            filtered={tab !== 'all'}
            pageSize={15}
            emptyTitle="No visits yet today"
            emptyHint="Check-ins will appear here the moment a member scans their card at the gate."
          />
        </div>
      </div>
    </div>
  );
}
