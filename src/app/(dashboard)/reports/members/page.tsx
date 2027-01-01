'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FileSpreadsheet, Lock, TrendingDown, UserCheck, UserMinus, UserPlus, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { toast } from 'sonner';
import { CHART_COLORS, ChartLegend, ChartShell, ChartTooltipCard, useChartAnimation } from '@/components/charts/IncomeChart';
import { StatCard } from '@/components/dashboard/StatCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Select, type SelectOption } from '@/components/ui/Input';
import { MEMBER_STATUS_LABELS, MONTH_LABELS_LONG, MONTH_LABELS_SHORT } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, formatPKR, karachiDateKey, todayKarachi } from '@/lib/utils';
import type { MemberStatus, MemberType } from '@/types/member';

/*
 * Members report (owner only): new admissions per month, retention and churn, active vs inactive members and how
 * the active members are spread over the packages. Churn is worked out from the current member records, so it is
 * an estimate: a member who left and came back is counted as active.
 */

const FETCH_PAGE = 1000;
const MAX_PAGES = 5;
const YEARS_BACK = 5;

type SectionFilter = 'all' | MemberType;

const SECTION_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'Gym and Karate' },
  { value: 'gym', label: 'Gym only' },
  { value: 'karate', label: 'Karate only' },
];

const SECTION_FILE_PART: Record<SectionFilter, string> = { all: '', gym: '-gym', karate: '-karate' };

const STATUS_ORDER: readonly MemberStatus[] = ['active', 'inactive', 'frozen', 'expired', 'left'];
const STATUS_VARIANT = { active: 'active', inactive: 'unpaid', frozen: 'frozen', expired: 'expiring', left: 'outline' } as const;

interface MemberRow {
  id: string;
  type: MemberType;
  status: MemberStatus;
  join_date: string;
  inactive_since: string | null;
  package_id: string | null;
}

interface PackageRow {
  id: string;
  name: string;
  type: MemberType;
  price: number;
}

interface PageData {
  members: MemberRow[];
  packages: PackageRow[];
  /** Karachi dates ("YYYY-MM-DD") of the automatic inactive marks of the year, with the member each one belongs to. */
  autoMarks: Array<{ date: string; memberId: string | null }>;
  truncated: boolean;
}

interface MonthStats {
  month: number;
  gym: number;
  karate: number;
  admissions: number;
  wentInactive: number;
  auto: number;
  base: number;
  churn: number | null;
}

/* ------------------------------ Data ------------------------------ */

async function fetchPage(gymId: string, year: number): Promise<PageData> {
  const supabase = createClient();

  const members: MemberRow[] = [];
  let truncated = true;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * FETCH_PAGE;
    const { data, error } = await supabase
      .from('members')
      .select('id, type, status, join_date, inactive_since, package_id')
      .eq('gym_id', gymId)
      .order('join_date', { ascending: true })
      .order('id', { ascending: true })
      .range(start, start + FETCH_PAGE - 1);
    if (error) throw new Error('members');
    const part = (data ?? []) as MemberRow[];
    members.push(...part);
    if (part.length < FETCH_PAGE) {
      truncated = false;
      break;
    }
  }

  const [packageResult, auditResult] = await Promise.all([
    supabase.from('packages').select('id, name, type, price').eq('gym_id', gymId).order('sort_order', { ascending: true }),
    supabase
      .from('audit_logs')
      .select('created_at, record_id')
      .eq('gym_id', gymId)
      .eq('action', 'member_auto_inactive')
      .gte('created_at', `${year - 1}-12-30T00:00:00Z`)
      .lte('created_at', `${year + 1}-01-02T00:00:00Z`)
      .limit(5000),
  ]);

  const autoMarks: Array<{ date: string; memberId: string | null }> = [];
  for (const row of (auditResult.error ? [] : (auditResult.data ?? [])) as Array<{ created_at: string; record_id: string | null }>) {
    const key = karachiDateKey(row.created_at);
    if (key?.startsWith(`${year}-`)) autoMarks.push({ date: key, memberId: row.record_id });
  }

  return { members, packages: packageResult.error ? [] : ((packageResult.data ?? []) as PackageRow[]), autoMarks, truncated };
}

/* ------------------------------ Helpers ------------------------------ */

const pad = (value: number): string => String(value).padStart(2, '0');

/** Spreadsheet programs run text that starts with = + - @ as a formula, so such text gets a leading quote. Plain numbers are left alone. */
function csvCell(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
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

function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/* ------------------------------ Admissions chart ------------------------------ */

function AdmissionsChart({ stats, loading, error, onRetry }: { stats: readonly MonthStats[]; loading: boolean; error: string | null; onRetry: () => void }) {
  const animate = useChartAnimation();
  const total = stats.reduce((sum, item) => sum + item.admissions, 0);
  const bars = stats.map((item) => ({ ...item, label: MONTH_LABELS_SHORT[item.month - 1] ?? '' }));

  const renderTooltip = ({ active, payload }: TooltipContentProps): ReactNode => {
    const bar = payload?.[0]?.payload as (MonthStats & { label: string }) | undefined;
    if (!active || !bar) return null;
    return (
      <ChartTooltipCard
        title={MONTH_LABELS_LONG[bar.month - 1] ?? bar.label}
        rows={[
          { label: 'Gym', value: String(bar.gym), color: CHART_COLORS.lime },
          { label: 'Karate', value: String(bar.karate), color: CHART_COLORS.white },
          { label: 'Total', value: String(bar.admissions) },
        ]}
      />
    );
  };

  return (
    <ChartShell
      label="New admissions per month"
      summary={`${total} new members this year.`}
      height={260}
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={total === 0}
      emptyIcon={<UserPlus className="size-6" />}
      legend={<ChartLegend items={[{ color: CHART_COLORS.lime, label: 'Gym' }, { color: CHART_COLORS.white, label: 'Karate' }]} />}
    >
      <BarChart data={bars} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeOpacity={0.5} strokeDasharray="3 6" />
        <XAxis dataKey="label" interval={0} axisLine={false} tickLine={false} tickMargin={10} tick={{ fill: CHART_COLORS.muted, fontSize: 12 }} />
        <YAxis axisLine={false} tickLine={false} width={32} allowDecimals={false} tick={{ fill: CHART_COLORS.muted, fontSize: 12 }} />
        <Tooltip cursor={{ fill: 'rgba(255,255,255,0.05)', radius: 6 }} isAnimationActive={false} content={renderTooltip} />
        <Bar dataKey="gym" stackId="admissions" fill={CHART_COLORS.lime} isAnimationActive={animate} animationDuration={900} animationEasing="ease-out" />
        <Bar dataKey="karate" stackId="admissions" fill={CHART_COLORS.white} radius={[6, 6, 0, 0]} isAnimationActive={animate} animationDuration={900} animationEasing="ease-out" />
      </BarChart>
    </ChartShell>
  );
}

/* ------------------------------ Bar list ------------------------------ */

interface BarItem {
  key: string;
  label: ReactNode;
  count: number;
}

function BarList({ items, total, empty }: { items: readonly BarItem[]; total: number; empty: string }) {
  const max = items.reduce((top, item) => Math.max(top, item.count), 0);
  if (items.length === 0) return <p className="rounded-2xl bg-tile p-4 text-sm text-muted">{empty}</p>;

  return (
    <ul className="flex flex-col gap-4">
      {items.map((item) => (
        <li key={item.key}>
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-sm">{item.label}</span>
            <span className="shrink-0 font-mono text-sm font-semibold tabular">
              {item.count} <span className="font-normal text-muted">· {percent(item.count, total)}%</span>
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-tile">
            <div className="h-full rounded-full bg-accent" style={{ width: `${max > 0 ? Math.max(2, Math.round((item.count / max) * 100)) : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function MembersReportPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const isOwner = role === 'owner';

  const today = todayKarachi();
  const [todayYear, todayMonth] = today.split('-').map(Number) as [number, number];

  const [year, setYear] = useState<number>(todayYear);
  const [section, setSection] = useState<SectionFilter>('all');
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const requestRef = useRef<number>(0);

  const yearOptions = useMemo<SelectOption[]>(
    () => Array.from({ length: YEARS_BACK }, (_, index) => ({ value: String(todayYear - index), label: String(todayYear - index) })),
    [todayYear],
  );

  const load = useCallback(async (): Promise<void> => {
    if (!gymId || !isOwner) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchPage(gymId, year);
      if (requestId !== requestRef.current) return;
      setData(next);
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load the members report. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId, isOwner, year]);

  useEffect(() => {
    void load();
  }, [load]);

  const allMembers = useMemo<MemberRow[]>(() => data?.members ?? [], [data]);
  const members = useMemo<MemberRow[]>(() => (section === 'all' ? allMembers : allMembers.filter((member) => member.type === section)), [allMembers, section]);

  /* Month by month */
  const stats = useMemo<MonthStats[]>(() => {
    const sectionIds = section === 'all' ? null : new Set(members.map((member) => member.id));
    const autoByMonth = new Map<number, number>();
    for (const mark of data?.autoMarks ?? []) {
      if (sectionIds && (mark.memberId === null || !sectionIds.has(mark.memberId))) continue;
      const month = Number(mark.date.slice(5, 7));
      autoByMonth.set(month, (autoByMonth.get(month) ?? 0) + 1);
    }

    return Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const prefix = `${year}-${pad(month)}`;
      const monthStart = `${prefix}-01`;

      let gym = 0;
      let karate = 0;
      let wentInactive = 0;
      let base = 0;
      for (const member of members) {
        if (member.join_date.startsWith(prefix)) {
          if (member.type === 'gym') gym += 1;
          else karate += 1;
        }
        if (member.inactive_since?.startsWith(prefix)) wentInactive += 1;
        // Members of the start of the month: joined earlier and not yet marked inactive.
        if (member.join_date < monthStart && (member.inactive_since === null || member.inactive_since >= monthStart)) base += 1;
      }

      return {
        month,
        gym,
        karate,
        admissions: gym + karate,
        wentInactive,
        auto: autoByMonth.get(month) ?? 0,
        base,
        churn: base > 0 ? percent(Math.min(wentInactive, base), base) : null,
      };
    });
  }, [members, data, year, section]);

  /* Year figures */
  const summary = useMemo(() => {
    const yearStart = `${year}-01-01`;
    const yearPrefix = `${year}-`;
    let base = 0;
    let lost = 0;
    for (const member of members) {
      if (member.join_date < yearStart && (member.inactive_since === null || member.inactive_since >= yearStart)) {
        base += 1;
        if (member.inactive_since?.startsWith(yearPrefix)) lost += 1;
      }
    }
    return {
      admissions: stats.reduce((sum, item) => sum + item.admissions, 0),
      wentInactive: stats.reduce((sum, item) => sum + item.wentInactive, 0),
      auto: stats.reduce((sum, item) => sum + item.auto, 0),
      retention: base > 0 ? 100 - percent(lost, base) : null,
      base,
    };
  }, [members, stats, year]);

  /* Status and packages (today's picture) */
  const statusCounts = useMemo(() => {
    const counts = new Map<MemberStatus, number>();
    for (const member of members) counts.set(member.status, (counts.get(member.status) ?? 0) + 1);
    return counts;
  }, [members]);

  const activeCount = statusCounts.get('active') ?? 0;
  const inactiveCount = statusCounts.get('inactive') ?? 0;

  const packageItems = useMemo<BarItem[]>(() => {
    const byPackage = new Map<string, number>();
    for (const member of members) {
      if (member.status !== 'active') continue;
      const key = member.package_id ?? '';
      byPackage.set(key, (byPackage.get(key) ?? 0) + 1);
    }
    const known = new Map((data?.packages ?? []).map((item) => [item.id, item] as const));
    return [...byPackage.entries()]
      .map(([key, count]): BarItem => {
        const pack = known.get(key);
        return {
          key: key || 'none',
          count,
          label: pack ? (
            <span className="flex items-center gap-2">
              <span className="truncate font-semibold">{pack.name}</span>
              <Badge variant={pack.type === 'karate' ? 'active' : 'info'} size="sm">
                {pack.type === 'karate' ? 'Karate' : 'Gym'}
              </Badge>
              <span className="hidden font-mono text-[13px] tabular-nums text-muted sm:inline">{formatPKR(pack.price)}</span>
            </span>
          ) : (
            <span className="text-muted">No package</span>
          ),
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [members, data]);

  const statusItems = useMemo<BarItem[]>(
    () =>
      STATUS_ORDER.filter((status) => (statusCounts.get(status) ?? 0) > 0).map((status) => ({
        key: status,
        count: statusCounts.get(status) ?? 0,
        label: (
          <Badge variant={STATUS_VARIANT[status]} size="sm">
            {MEMBER_STATUS_LABELS[status]}
          </Badge>
        ),
      })),
    [statusCounts],
  );

  /** Auth has finished but there is no gym: without this the page would show its skeleton forever. */
  const profileMissing = !authLoading && !gymId;
  const isLoading = !profileMissing && (loading || authLoading || !gymId);
  const loadError = profileMissing ? 'Could not load your account. Check your connection and try again.' : error;
  const hasNoMembers = !isLoading && !loadError && members.length === 0;
  const sectionLabel = SECTION_OPTIONS.find((option) => option.value === section)?.label ?? 'Gym and Karate';

  function exportCsv(): void {
    const lines: string[] = [];
    lines.push(csvCell(`Members report ${year} - ${sectionLabel}`));
    lines.push('');
    lines.push(['Month', 'Gym admissions', 'Karate admissions', 'Total admissions', 'Went inactive', 'Automatic inactive', 'Members at start (est.)', 'Churn %'].map(csvCell).join(','));
    for (const item of stats) {
      lines.push([`${MONTH_LABELS_LONG[item.month - 1]} ${year}`, item.gym, item.karate, item.admissions, item.wentInactive, item.auto, item.base, item.churn ?? ''].map(csvCell).join(','));
    }
    lines.push('');
    lines.push(['Status (today)', 'Members'].map(csvCell).join(','));
    for (const status of STATUS_ORDER) lines.push([MEMBER_STATUS_LABELS[status], statusCounts.get(status) ?? 0].map(csvCell).join(','));
    lines.push('');
    lines.push(['Package (active members)', 'Type', 'Members'].map(csvCell).join(','));
    const known = new Map((data?.packages ?? []).map((item) => [item.id, item] as const));
    const byPackage = new Map<string, number>();
    for (const member of members) {
      if (member.status === 'active') byPackage.set(member.package_id ?? '', (byPackage.get(member.package_id ?? '') ?? 0) + 1);
    }
    for (const [key, count] of [...byPackage.entries()].sort((a, b) => b[1] - a[1])) {
      const pack = known.get(key);
      lines.push([pack?.name ?? 'No package', pack ? (pack.type === 'karate' ? 'Karate' : 'Gym') : '', count].map(csvCell).join(','));
    }

    try {
      saveBlob(new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }), `members-report-${year}${SECTION_FILE_PART[section]}.csv`);
    } catch {
      toast.error('Could not create the file. Please try again.');
    }
  }

  if (!authLoading && role && !isOwner) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-16 text-center">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
          <Lock className="size-7" />
        </span>
        <h1 className="text-2xl font-semibold tracking-display">The members report is for the owner</h1>
        <p className="max-w-md text-muted">Business reports are visible to the owner only.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('nav.memberReport')}</h1>
          <p className="mt-2 max-w-2xl text-muted">How many people joined, how many stayed and how the members are spread over the packages.</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Select label="Section" options={SECTION_OPTIONS} value={section} onChange={(event) => setSection(event.target.value as SectionFilter)} containerClassName="sm:w-48" />
          <Select label="Year" options={yearOptions} value={String(year)} onChange={(event) => setYear(Number(event.target.value))} containerClassName="sm:w-40" />
          <Button
            type="button"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<FileSpreadsheet className="size-4" aria-hidden="true" />}
            disabled={isLoading || Boolean(loadError) || allMembers.length === 0}
            onClick={exportCsv}
          >
            Export CSV (Excel)
          </Button>
        </div>
      </header>

      {loadError && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold text-danger">{loadError}</p>
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => (profileMissing ? window.location.reload() : void load())}>
            {t('actions.retry')}
          </Button>
        </div>
      )}

      {data?.truncated && (
        <p role="status" className="rounded-3xl border border-warning/40 bg-warning/15 px-5 py-3 text-sm font-semibold text-warning">
          There are more members than a report can hold. The numbers use the first {MAX_PAGES * FETCH_PAGE} members.
        </p>
      )}

      {hasNoMembers && (
        <div role="status" className="flex flex-col items-center gap-3 rounded-container border border-dashed border-border/50 bg-surface px-6 py-14 text-center">
          <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-accent/15 text-accent">
            <Users className="size-7" />
          </span>
          <p className="text-lg font-semibold">{section === 'all' ? 'No members yet' : `No ${section === 'gym' ? 'gym' : 'karate'} members yet`}</p>
          <p className="max-w-sm text-sm text-muted">
            {section === 'all' ? 'The report fills in as soon as members are admitted.' : 'Choose Gym and Karate to see everyone, or admit members in this section.'}
          </p>
        </div>
      )}

      {!hasNoMembers && (
        <>
        <section aria-label="Members at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard index={0} label="Active members" value={isLoading || loadError ? null : activeCount} icon={<UserCheck className="size-5" aria-hidden="true" />} highlight hint={isLoading || loadError ? undefined : `${members.length} on the register`} loading={isLoading} />
          <StatCard index={1} label="Inactive members" value={isLoading || loadError ? null : inactiveCount} icon={<UserMinus className="size-5" aria-hidden="true" />} hint="Absent for too long" href="/members/inactive" loading={isLoading} />
          <StatCard index={2} label={`New in ${year}`} value={isLoading || loadError ? null : summary.admissions} icon={<UserPlus className="size-5" aria-hidden="true" />} hint="Admissions this year" loading={isLoading} />
          <StatCard
            index={3}
            label={`Retention ${year}`}
            value={isLoading || loadError ? null : summary.retention}
            suffix="%"
            icon={<TrendingDown className="size-5" aria-hidden="true" />}
            hint={summary.retention === null ? 'No members at the start of the year' : `Of ${summary.base} members at the start`}
            loading={isLoading}
          />
        </section>

        <section aria-labelledby="admissions-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <div>
            <h2 id="admissions-title" className="text-xl font-semibold tracking-display">
              New admissions in {year}
            </h2>
            <p className="mt-1 text-sm text-muted">Members who joined each month, gym and karate together.</p>
          </div>
          <AdmissionsChart stats={stats} loading={isLoading} error={loadError} onRetry={() => (profileMissing ? window.location.reload() : void load())} />
        </section>

        <section aria-labelledby="churn-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <div>
            <h2 id="churn-title" className="text-xl font-semibold tracking-display">
              Retention and churn
            </h2>
            <p className="mt-1 text-sm text-muted">
              Churn is the share of members who went inactive in the month. This is an estimate from the current records. {summary.auto > 0 ? `${summary.auto} of the ${summary.wentInactive} were marked inactive automatically.` : ''}
            </p>
          </div>

          {isLoading ? (
            <div role="status" aria-label={t('states.loading')} className="skeleton h-96" />
          ) : (
            <div className="overflow-x-auto rounded-2xl">
              <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-sm">
                <caption className="sr-only">Admissions, members who went inactive and churn of every month of {year}</caption>
                <thead>
                  <tr className="text-muted">
                    <th scope="col" className="px-4 py-3 text-start font-medium">Month</th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">Joined</th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">Went inactive</th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">Automatic</th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">At start</th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">Churn</th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">Retention</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.map((item) => {
                    const future = year === todayYear && item.month > todayMonth;
                    return (
                      <tr key={item.month} className={cn('hover:bg-tile/60', future && 'opacity-50')}>
                        <th scope="row" className="rounded-s-2xl px-4 py-3 text-start font-semibold">{MONTH_LABELS_LONG[item.month - 1]}</th>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{item.admissions}</td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{item.wentInactive}</td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums text-muted">{item.auto}</td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{item.base}</td>
                        <td className={cn('px-4 py-3 text-end font-mono font-semibold tabular-nums', item.churn !== null && item.churn >= 10 && 'text-danger')}>{item.churn === null ? '-' : `${item.churn}%`}</td>
                        <td className="rounded-e-2xl px-4 py-3 text-end font-mono font-semibold tabular-nums text-accent">{item.churn === null ? '-' : `${100 - item.churn}%`}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <th scope="row" className="border-t border-border/40 px-4 py-3 text-start">Total {year}</th>
                    <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{summary.admissions}</td>
                    <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{summary.wentInactive}</td>
                    <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums text-muted">{summary.auto}</td>
                    <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums text-muted">{summary.base}</td>
                    <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums">{summary.retention === null ? '-' : `${100 - summary.retention}%`}</td>
                    <td className="border-t border-border/40 px-4 py-3 text-end font-mono tabular-nums text-accent">{summary.retention === null ? '-' : `${summary.retention}%`}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <section aria-labelledby="status-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
            <div>
              <h2 id="status-title" className="text-xl font-semibold tracking-display">
                Active vs inactive
              </h2>
              <p className="mt-1 text-sm text-muted">All members by their status today. Gym and karate together.</p>
            </div>
            {isLoading ? <div role="status" aria-label={t('states.loading')} className="skeleton h-48" /> : <BarList items={statusItems} total={members.length} empty="There are no members yet." />}
          </section>

          <section aria-labelledby="package-title" className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
            <div>
              <h2 id="package-title" className="text-xl font-semibold tracking-display">
                Package distribution
              </h2>
              <p className="mt-1 text-sm text-muted">Which packages the active members are on.</p>
            </div>
            {isLoading ? <div role="status" aria-label={t('states.loading')} className="skeleton h-48" /> : <BarList items={packageItems} total={activeCount} empty="There are no active members yet." />}
          </section>
        </div>
        </>
      )}
    </div>
  );
}
