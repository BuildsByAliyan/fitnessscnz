'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Clock, FileSpreadsheet, FileText, Footprints, Hourglass, Users } from 'lucide-react';
import { toast } from 'sonner';
import { PeakHoursChart } from '@/components/charts/PeakHoursChart';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { StatCard, WidgetCard, WidgetRowsSkeleton, WidgetState } from '@/components/dashboard/StatCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Select, type SelectOption } from '@/components/ui/Input';
import { t } from '@/constants/translations';
import { Table, type TableColumn } from '@/components/ui/Table';
import { DEFAULT_SETTINGS, MONTH_LABELS_LONG } from '@/constants/config';
import { useAuth } from '@/hooks/useAuth';
import { aggregatePeakHours, busiestHour, hourLabel, sessionLabel } from '@/lib/attendance';
import { createClient } from '@/lib/supabase/client';
import { formatClock, formatDuration, formatTime, todayKarachi } from '@/lib/utils';
import type { AttendanceMemberBrief, AttendanceRecord, AttendanceWithMember } from '@/types/attendance';
import type { Batch } from '@/types/member';

/*
 * Attendance reports for one month: peak hours, average stay, hours per member, karate attendance per batch and a
 * short inactive-members summary. The month can be exported as a PDF or as a CSV file that opens in Excel.
 */

/* ------------------------------ Constants and types ------------------------------ */

const FETCH_PAGE = 1000;
const MAX_PAGES = 20;
const MONTHS_BACK = 12;

const MEMBER_BRIEF = 'member:members(id, roll_no, name, type, photo_url, belt, batch_id)';
const ATTENDANCE_SELECT = `id, gym_id, member_id, date, check_in_time, check_out_time, duration_minutes, session, method, auto_checkout, marked_by, edited_by, edited_at, created_at, ${MEMBER_BRIEF}`;

interface ReportMember extends AttendanceMemberBrief {
  batch_id: string | null;
}

interface ReportRow extends Omit<AttendanceWithMember, 'member'> {
  member: ReportMember;
}

interface RawRow extends AttendanceRecord {
  member: ReportMember | null;
}

type BatchInfo = Pick<Batch, 'id' | 'name' | 'days' | 'start_time' | 'end_time'>;

interface InactiveSummary {
  inactive: number | null;
  away: number | null;
  wentInactive: number | null;
  warningDays: number;
}

interface ReportData {
  rows: ReportRow[];
  truncated: boolean;
  batches: BatchInfo[];
  enrolledByBatch: Record<string, number>;
  summary: InactiveSummary | null;
}

interface MemberSummary {
  member: ReportMember;
  visits: number;
  days: number;
  minutes: number;
  timedVisits: number;
  autoCount: number;
}

interface BatchSummary {
  id: string;
  name: string;
  schedule: string;
  enrolled: number;
  attended: number;
  visits: number;
}

type ExportKind = 'pdf' | 'csv';

/* ------------------------------ Helpers ------------------------------ */

const pad = (value: number): string => String(value).padStart(2, '0');

function monthOptions(today: string): SelectOption[] {
  const [year, month] = today.split('-').map(Number);
  const current = (year ?? 1970) * 12 + ((month ?? 1) - 1);
  return Array.from({ length: MONTHS_BACK }, (_, index) => {
    const slot = current - index;
    const optionYear = Math.floor(slot / 12);
    const optionMonth = slot % 12;
    return {
      value: `${optionYear}-${pad(optionMonth + 1)}`,
      label: `${MONTH_LABELS_LONG[optionMonth] ?? ''} ${optionYear}`,
    };
  });
}

/** First and last calendar day of a "YYYY-MM" month. */
function monthRange(value: string): { from: string; to: string } {
  const [year, month] = value.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year ?? 1970, month ?? 1, 0)).getUTCDate();
  return { from: `${value}-01`, to: `${value}-${pad(lastDay)}` };
}

function shiftDate(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days)).toISOString().slice(0, 10);
}

/** Finished visits that really ended at the door. Auto check-outs are left out of hours and averages. */
function isTimed(row: Pick<AttendanceRecord, 'duration_minutes' | 'auto_checkout'>): boolean {
  return row.duration_minutes !== null && !row.auto_checkout;
}

function weekdayText(days: readonly string[]): string {
  return days.map((day) => day.charAt(0).toUpperCase() + day.slice(1)).join(', ');
}

/** A cell for a CSV file. Text that starts like a spreadsheet formula gets a leading apostrophe. */
function csvCell(value: string | number | null): string {
  let text = value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv(rows: readonly ReportRow[]): string {
  const header = ['Date', 'Roll no', 'Name', 'Type', 'Check-in', 'Check-out', 'Duration (minutes)', 'Session', 'Method', 'Auto check-out'];
  const lines = rows.map((row) =>
    [
      row.date,
      row.member.roll_no,
      row.member.name,
      row.member.type === 'karate' ? 'Karate' : 'Gym',
      formatTime(row.check_in_time),
      row.check_out_time ? formatTime(row.check_out_time) : '',
      row.duration_minutes,
      sessionLabel(row.session),
      row.method,
      row.auto_checkout ? 'Yes' : 'No',
    ]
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

/** Reads every visit of the period, a thousand at a time (the database never returns more per request). */
async function fetchVisits(gymId: string, from: string, to: string): Promise<{ rows: ReportRow[]; truncated: boolean }> {
  const supabase = createClient();
  const rows: ReportRow[] = [];

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * FETCH_PAGE;
    const { data, error } = await supabase
      .from('attendance')
      .select(ATTENDANCE_SELECT)
      .eq('gym_id', gymId)
      .gte('date', from)
      .lte('date', to)
      .order('check_in_time', { ascending: true })
      .order('id', { ascending: true })
      .range(start, start + FETCH_PAGE - 1);

    if (error) throw new Error('visits');

    const chunk = (data ?? []) as unknown as RawRow[];
    for (const row of chunk) {
      if (row.member) rows.push(row as ReportRow);
    }
    if (chunk.length < FETCH_PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function fetchKarateContext(gymId: string): Promise<{ batches: BatchInfo[]; enrolledByBatch: Record<string, number> }> {
  const supabase = createClient();
  const [batchResult, memberResult] = await Promise.all([
    supabase.from('batches').select('id, name, days, start_time, end_time').eq('gym_id', gymId).eq('type', 'karate').order('name', { ascending: true }),
    supabase.from('members').select('id, batch_id').eq('gym_id', gymId).eq('type', 'karate').eq('status', 'active').limit(1000),
  ]);

  const enrolledByBatch: Record<string, number> = {};
  for (const member of (memberResult.data ?? []) as Array<{ id: string; batch_id: string | null }>) {
    const key = member.batch_id ?? '';
    enrolledByBatch[key] = (enrolledByBatch[key] ?? 0) + 1;
  }

  return { batches: batchResult.error ? [] : ((batchResult.data ?? []) as unknown as BatchInfo[]), enrolledByBatch };
}

async function fetchInactiveSummary(gymId: string, from: string, to: string): Promise<InactiveSummary> {
  const supabase = createClient();

  const { data: settingsRow } = await supabase
    .from('settings')
    .select('inactive_warning_days')
    .eq('gym_id', gymId)
    .maybeSingle();
  const warningDays = (settingsRow as { inactive_warning_days?: number } | null)?.inactive_warning_days ?? DEFAULT_SETTINGS.inactive_warning_days;
  const cut = shiftDate(todayKarachi(), -warningDays);

  const [inactive, away, wentInactive] = await Promise.all([
    supabase.from('members').select('id', { count: 'exact', head: true }).eq('gym_id', gymId).eq('status', 'inactive'),
    supabase
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('status', 'active')
      .eq('auto_inactive_exempt', false)
      .or(`last_attendance_date.lte.${cut},and(last_attendance_date.is.null,join_date.lte.${cut})`),
    supabase
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('status', 'inactive')
      .gte('inactive_since', from)
      .lte('inactive_since', to),
  ]);

  return {
    inactive: inactive.error ? null : (inactive.count ?? 0),
    away: away.error ? null : (away.count ?? 0),
    wentInactive: wentInactive.error ? null : (wentInactive.count ?? 0),
    warningDays,
  };
}

/* ------------------------------ Inactive summary card ------------------------------ */

function SummaryLine({ label, value, hint, href }: { label: string; value: number | null; hint: string; href?: string }) {
  const body = (
    <>
      <div className="min-w-0">
        <p className="font-semibold">{label}</p>
        <p className="mt-0.5 text-[13px] text-muted">{hint}</p>
      </div>
      <span className="font-mono text-3xl font-semibold tabular text-accent">{value === null ? '-' : value}</span>
    </>
  );
  const className = 'flex items-center justify-between gap-4 rounded-2xl bg-tile p-4';

  return href ? (
    <Link
      href={href}
      className={`${className} transition-colors duration-300 ease-out-expo hover:bg-dark-gray focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

function InactiveSummaryCard({ summary, loading, error, onRetry }: { summary: InactiveSummary | null; loading: boolean; error: string | null; onRetry: () => void }) {

  return (
    <WidgetCard
      title="Inactive members"
      action={
        <Link
          href="/members/inactive"
          className="inline-flex shrink-0 items-center gap-1 rounded-full text-sm font-medium text-muted transition-colors duration-300 ease-out-expo hover:text-accent"
        >
          {t('actions.viewAll')}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      }
    >
      {loading ? (
        <WidgetRowsSkeleton rows={3} />
      ) : error ? (
        <WidgetState tone="error" title={t('states.error')} text={error} onRetry={onRetry} />
      ) : summary === null ? (
        <WidgetState tone="empty" title={t('states.empty')} text="The summary could not be loaded." />
      ) : (
        <div className="flex flex-col gap-3">
          <SummaryLine label="Inactive now" value={summary.inactive} hint="Left the active list" href="/members/inactive" />
          <SummaryLine
            label="Away and at risk"
            value={summary.away}
            hint={`Active, but absent ${summary.warningDays}+ days`}
            href="/members/at-risk"
          />
          <SummaryLine label="Went inactive this month" value={summary.wentInactive} hint="Still inactive today" />
        </div>
      )}
    </WidgetCard>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function AttendanceReportsPage() {
  const { profile, role, gym, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const showInactive = role === 'owner' || role === 'admin';

  const today = todayKarachi();
  const months = useMemo(() => monthOptions(today), [today]);
  const [month, setMonth] = useState<string>(() => monthOptions(todayKarachi())[0]?.value ?? todayKarachi().slice(0, 7));
  const { from, to } = useMemo(() => monthRange(month), [month]);

  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);

  const requestRef = useRef<number>(0);

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);

    try {
      const [visits, karate, summary] = await Promise.all([
        fetchVisits(gymId, from, to),
        fetchKarateContext(gymId).catch(() => ({ batches: [] as BatchInfo[], enrolledByBatch: {} as Record<string, number> })),
        showInactive ? fetchInactiveSummary(gymId, from, to).catch(() => null) : Promise.resolve(null),
      ]);

      // A newer request has started: drop this answer.
      if (requestId !== requestRef.current) return;

      setData({
        rows: visits.rows,
        truncated: visits.truncated,
        batches: karate.batches,
        enrolledByBatch: karate.enrolledByBatch,
        summary,
      });
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load the report. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId, from, to, showInactive]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo<ReportRow[]>(() => data?.rows ?? [], [data]);
  const isLoading = loading || authLoading || !gymId;

  /* Headline numbers */
  const totals = useMemo(() => {
    const timed = rows.filter(isTimed);
    const minutes = timed.reduce((sum, row) => sum + (row.duration_minutes ?? 0), 0);
    return {
      visits: rows.length,
      members: new Set(rows.map((row) => row.member_id)).size,
      averageMinutes: timed.length > 0 ? Math.round(minutes / timed.length) : null,
      hours: Math.round(minutes / 60),
    };
  }, [rows]);

  /* Peak hours */
  const peakPoints = useMemo(() => aggregatePeakHours(rows.map((row) => row.check_in_time)), [rows]);
  const busiest = useMemo(() => busiestHour(peakPoints), [peakPoints]);

  /* Member-wise hours */
  const memberSummaries = useMemo<MemberSummary[]>(() => {
    const byMember = new Map<string, MemberSummary & { dates: Set<string> }>();
    for (const row of rows) {
      let entry = byMember.get(row.member_id);
      if (!entry) {
        entry = { member: row.member, visits: 0, days: 0, minutes: 0, timedVisits: 0, autoCount: 0, dates: new Set<string>() };
        byMember.set(row.member_id, entry);
      }
      entry.visits += 1;
      entry.dates.add(row.date);
      if (row.auto_checkout) entry.autoCount += 1;
      if (isTimed(row)) {
        entry.minutes += row.duration_minutes ?? 0;
        entry.timedVisits += 1;
      }
    }
    return Array.from(byMember.values(), ({ dates, ...summary }) => ({ ...summary, days: dates.size }));
  }, [rows]);

  /* Karate attendance per batch */
  const batchSummaries = useMemo<BatchSummary[]>(() => {
    if (!data) return [];
    const karateRows = rows.filter((row) => row.member.type === 'karate');
    const visitsByBatch = new Map<string, { visits: number; students: Set<string> }>();
    for (const row of karateRows) {
      const key = row.member.batch_id ?? '';
      const entry = visitsByBatch.get(key) ?? { visits: 0, students: new Set<string>() };
      entry.visits += 1;
      entry.students.add(row.member_id);
      visitsByBatch.set(key, entry);
    }

    const list: BatchSummary[] = data.batches.map((batch) => ({
      id: batch.id,
      name: batch.name,
      schedule: `${weekdayText(batch.days)} · ${formatClock(batch.start_time)} - ${formatClock(batch.end_time)}`,
      enrolled: data.enrolledByBatch[batch.id] ?? 0,
      attended: visitsByBatch.get(batch.id)?.students.size ?? 0,
      visits: visitsByBatch.get(batch.id)?.visits ?? 0,
    }));

    const unassigned = visitsByBatch.get('');
    const unassignedEnrolled = data.enrolledByBatch[''] ?? 0;
    if (unassigned || unassignedEnrolled > 0) {
      list.push({
        id: 'none',
        name: 'No batch',
        schedule: 'Students without a batch',
        enrolled: unassignedEnrolled,
        attended: unassigned?.students.size ?? 0,
        visits: unassigned?.visits ?? 0,
      });
    }
    return list;
  }, [data, rows]);

  /* Exports */
  async function exportPdf(): Promise<void> {
    if (!gym || exporting) return;
    setExporting('pdf');
    try {
      const { buildAttendanceReportDocument, downloadPdf } = await import('@/lib/pdf');
      await downloadPdf((options) => buildAttendanceReportDocument({ gym, from, to, rows }, options), `attendance-${from}-to-${to}.pdf`);
    } catch {
      toast.error('Could not create the PDF. Please try again.');
    } finally {
      setExporting(null);
    }
  }

  function exportCsv(): void {
    if (exporting) return;
    setExporting('csv');
    try {
      // The byte order mark makes Excel read the file as UTF-8, so member names with special characters stay readable.
      const blob = new Blob([`\uFEFF${buildCsv(rows)}`], { type: 'text/csv;charset=utf-8' });
      saveBlob(blob, `attendance-${from}-to-${to}.csv`);
    } catch {
      toast.error('Could not create the file. Please try again.');
    } finally {
      setExporting(null);
    }
  }

  /* Table columns */
  const memberColumns: TableColumn<MemberSummary>[] = [
    {
      key: 'member',
      header: 'Member',
      primary: true,
      className: 'min-w-[13rem]',
      sortValue: (item) => item.member.name.toLowerCase(),
      cell: (item) => (
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar name={item.member.name} photoUrl={item.member.photo_url} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{item.member.name}</p>
            <p className="font-mono text-[13px] tabular-nums text-accent">{item.member.roll_no}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      cell: (item) => <Badge variant="outline">{t(item.member.type === 'karate' ? 'terms.karate' : 'terms.gym')}</Badge>,
    },
    { key: 'days', header: 'Days visited', mono: true, sortValue: (item) => item.days, cell: (item) => item.days },
    { key: 'visits', header: t('attendance.visits'), mono: true, sortValue: (item) => item.visits, cell: (item) => item.visits },
    {
      key: 'hours',
      header: 'Total time',
      mono: true,
      sortValue: (item) => item.minutes,
      cell: (item) => (item.timedVisits > 0 ? formatDuration(item.minutes) : '-'),
    },
    {
      key: 'average',
      header: t('attendance.averageDuration'),
      mono: true,
      hideOnMobile: true,
      sortValue: (item) => (item.timedVisits > 0 ? item.minutes / item.timedVisits : -1),
      cell: (item) => (item.timedVisits > 0 ? formatDuration(Math.round(item.minutes / item.timedVisits)) : '-'),
    },
    {
      key: 'auto',
      header: t('attendance.autoCheckout'),
      mono: true,
      hideOnMobile: true,
      sortValue: (item) => item.autoCount,
      cell: (item) => (item.autoCount > 0 ? item.autoCount : '-'),
    },
  ];

  const batchColumns: TableColumn<BatchSummary>[] = [
    {
      key: 'batch',
      header: 'Batch',
      primary: true,
      className: 'min-w-[14rem]',
      sortValue: (item) => item.name.toLowerCase(),
      cell: (item) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{item.name}</p>
          <p className="text-[13px] text-muted">{item.schedule}</p>
        </div>
      ),
    },
    { key: 'enrolled', header: 'Students', mono: true, sortValue: (item) => item.enrolled, cell: (item) => item.enrolled },
    { key: 'attended', header: 'Came this month', mono: true, sortValue: (item) => item.attended, cell: (item) => item.attended },
    { key: 'visits', header: t('attendance.visits'), mono: true, sortValue: (item) => item.visits, cell: (item) => item.visits },
    {
      key: 'average',
      header: 'Visits per student',
      mono: true,
      sortValue: (item) => (item.enrolled > 0 ? item.visits / item.enrolled : -1),
      cell: (item) => (item.enrolled > 0 ? (item.visits / item.enrolled).toFixed(1) : '-'),
    },
  ];

  const noVisits = !isLoading && !error && rows.length === 0;
  const exportDisabled = isLoading || Boolean(error) || rows.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('nav.attendanceReports')}</h1>
          <p className="mt-2 max-w-2xl text-muted">
            Who comes, when they come and how long they stay. Hours do not count auto check-outs, because those members did not stay until closing time.
          </p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Select
            label="Month"
            options={months}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            containerClassName="sm:w-60"
          />
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<FileText className="size-4" aria-hidden="true" />}
              loading={exporting === 'pdf'}
              disabled={exportDisabled || !gym || exporting !== null}
              onClick={() => void exportPdf()}
            >
              {t('reports.exportPdf')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<FileSpreadsheet className="size-4" aria-hidden="true" />}
              loading={exporting === 'csv'}
              disabled={exportDisabled || exporting !== null}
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

      {data?.truncated && (
        <p role="status" className="rounded-3xl border border-warning/40 bg-warning/15 px-5 py-3 text-sm font-semibold text-warning">
          This month has more visits than a report can hold. The numbers below use the first {MAX_PAGES * FETCH_PAGE} visits.
        </p>
      )}

      <section aria-label="Month at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          index={0}
          label={t('attendance.totalVisits')}
          value={isLoading || error ? null : totals.visits}
          icon={<Footprints className="size-5" aria-hidden="true" />}
          highlight
          hint="Check-ins this month"
          loading={isLoading}
        />
        <StatCard
          index={1}
          label="Members visited"
          value={isLoading || error ? null : totals.members}
          icon={<Users className="size-5" aria-hidden="true" />}
          hint="Different people"
          loading={isLoading}
        />
        <StatCard
          index={2}
          label={t('attendance.averageDuration')}
          value={isLoading || error ? null : totals.averageMinutes}
          suffix="min"
          icon={<Clock className="size-5" aria-hidden="true" />}
          hint="Per finished visit"
          loading={isLoading}
        />
        <StatCard
          index={3}
          label="Hours trained"
          value={isLoading || error ? null : totals.hours}
          suffix="h"
          icon={<Hourglass className="size-5" aria-hidden="true" />}
          hint="All members together"
          loading={isLoading}
        />
      </section>

      {noVisits && (
        <p role="status" className="rounded-3xl border border-border/40 bg-surface px-5 py-4 text-muted">
          There are no visits in this month yet. The charts and tables below fill up as members scan their cards.
        </p>
      )}

      <div className={showInactive ? 'grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]' : 'grid gap-6'}>
        <div className="flex min-w-0 flex-col gap-3">
          <PeakHoursChart data={peakPoints} loading={isLoading} error={error} onRetry={() => void load()} />
          {!isLoading && !error && busiest && (
            <p className="px-1 text-sm text-muted">
              Busiest hour: <span className="font-semibold text-text">{hourLabel(busiest.hour)} - {hourLabel(busiest.hour + 1)}</span> with{' '}
              <span className="font-mono tabular-nums">{busiest.count}</span> check-ins.
            </p>
          )}
        </div>
        {showInactive && <InactiveSummaryCard summary={data?.summary ?? null} loading={isLoading} error={error} onRetry={() => void load()} />}
      </div>

      <section aria-labelledby="batch-report-title" className="flex flex-col gap-3">
        <div>
          <h2 id="batch-report-title" className="text-xl font-semibold tracking-display">
            Karate attendance by batch
          </h2>
          <p className="mt-1 text-sm text-muted">How often the students of each batch came this month.</p>
        </div>
        <Table<BatchSummary>
          caption="Karate attendance by batch"
          columns={batchColumns}
          rows={batchSummaries}
          getRowId={(item) => item.id}
          loading={isLoading}
          error={error}
          onRetry={() => void load()}
          emptyTitle="No karate batches yet"
          emptyHint="Create a batch in the Karate section and add students to it. Their attendance will show up here."
          pageSize={10}
          mobileMode="cards"
        />
      </section>

      <section aria-labelledby="member-report-title" className="flex flex-col gap-3">
        <div>
          <h2 id="member-report-title" className="text-xl font-semibold tracking-display">
            Time spent by each member
          </h2>
          <p className="mt-1 text-sm text-muted">Visits, days and total workout time of every member who came this month.</p>
        </div>
        <Table<MemberSummary>
          caption="Time spent by each member"
          columns={memberColumns}
          rows={memberSummaries}
          getRowId={(item) => item.member.id}
          loading={isLoading}
          error={error}
          onRetry={() => void load()}
          emptyTitle="No visits this month"
          emptyHint="Members who check in this month will be listed here with their total time."
          pageSize={15}
          defaultSort={{ key: 'hours', direction: 'desc' }}
        />
      </section>
    </div>
  );
}
