import { FEATURES } from '@/constants/config';
import { Suspense, cache, type ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  AlertTriangle,
  Banknote,
  CalendarCheck,
  DoorOpen,
  Dumbbell,
  Medal,
  MessageCircle,
  Phone,
  Receipt,
  RefreshCw,
  TrendingUp,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { z } from 'zod';
import { LiveInsideList } from '@/components/attendance/LiveInsideList';
import { AttendanceChart } from '@/components/charts/AttendanceChart';
import { GymVsKarateChart } from '@/components/charts/GymVsKarateChart';
import { IncomeChart, type IncomeChartPoint } from '@/components/charts/IncomeChart';
import { PeakHoursChart } from '@/components/charts/PeakHoursChart';
import { MachineAlerts } from '@/components/dashboard/MachineAlerts';
import { PendingAdmissions, type PendingAdmission } from '@/components/dashboard/PendingAdmissions';
import { MemberAvatar, PendingFeesList, type PendingFeeItem } from '@/components/dashboard/PendingFeesList';
import {
  StatCard,
  WidgetCard,
  WidgetLink,
  WidgetRowsSkeleton,
  type StatCardProps,
  type StatDelta,
} from '@/components/dashboard/StatCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EXPIRING_SOON_DAYS, MONTH_LABELS_LONG } from '@/constants/config';
import { t, type TranslationKey, type TranslationParams } from '@/constants/translations';
import { inactiveDays, isAtRisk, peakHoursFromCounts, type InactivitySettings } from '@/lib/attendance';
import { addMonthsToDay, feeBalance, isOutstanding } from '@/lib/fees';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import {
  buildTelLink,
  buildWhatsAppLink,
  cn,
  daysBetween,
  formatDate,
  getKarachiHour,
  todayKarachi,
} from '@/lib/utils';
import type { DailyAttendancePoint } from '@/types/attendance';
import type { FeeStatus } from '@/types/fee';
import type { MachineAlert, MachineCondition } from '@/types/machine';
import type { MonthlyProfit } from '@/types/expense';
import type { Gender, MemberStatus, MemberType, UserRole } from '@/types/member';

export const metadata: Metadata = { title: 'Dashboard' };

/** The numbers change all the time, so this page is never cached. */
export const dynamic = 'force-dynamic';

/* ============================================================================
   TYPES AND CONSTANTS
   ============================================================================ */

const RANGE_KEYS = ['today', 'week', 'month', 'custom'] as const;
const SECTION_KEYS = ['all', 'gym', 'karate'] as const;

type RangeKey = (typeof RANGE_KEYS)[number];
type SectionFilter = (typeof SECTION_KEYS)[number];
type Translate = (key: TranslationKey, params?: TranslationParams) => string;

/** Longest custom range, in days. */
const MAX_CUSTOM_DAYS = 366;
/** Sparklines show at most this many days. */
const TREND_POINTS = 30;
const MS_PER_DAY = 86_400_000;
const PAGE_SIZE = 1000;
/** Safety limit for paged queries (10,000 rows). */
const MAX_PAGES = 10;
const MONTHS_IN_CHART = 6;

const searchSchema = z.object({
  range: z.enum(RANGE_KEYS).catch('month'),
  // With karate switched off everything is the gym.
  section: z
    .enum(SECTION_KEYS)
    .catch('all')
    .transform((value): SectionFilter => (FEATURES.karate ? value : 'gym')),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
});

type SearchParams = z.infer<typeof searchSchema>;

interface ResolvedRange {
  key: RangeKey;
  /** First and last day of the chosen period, "YYYY-MM-DD" (Asia/Karachi). */
  from: string;
  to: string;
  /** The period just before it, used for the change chips. */
  prevFrom: string;
  prevTo: string;
  days: number;
}

interface DashboardContext {
  gymId: string;
  role: UserRole;
  /** Only the owner sees expenses and profit. */
  isOwner: boolean;
  t: Translate;
  range: ResolvedRange;
  section: SectionFilter;
  today: string;
  /** The current address, so a "Try again" link reloads exactly this view. */
  retryHref: string;
}

/** A query result. `error` is set when the query failed; the details are only written to the server log. */
interface QueryResult<T> {
  data: T;
  error: string | null;
}

/* Small texts that have no key in translations.ts yet (plain English). */
const COPY = {
  vsPrevious: 'vs previous period',
  from: 'From',
  to: 'To',
  period: 'Period',
  section: 'Section',
  groupKey: 'Key numbers',
  groupPeople: 'People',
  groupToday: 'Today and upkeep',
} as const;

/* ============================================================================
   DATE HELPERS (calendar days as "YYYY-MM-DD", no time zones involved)
   ============================================================================ */

function parseDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, date ?? 1));
}

function shiftDay(day: string, delta: number): string {
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function daysInclusive(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / MS_PER_DAY) + 1;
}

function eachDay(from: string, to: string): string[] {
  const result: string[] = [];
  for (let day = from; day <= to && result.length < 800; day = shiftDay(day, 1)) result.push(day);
  return result;
}

function startOfWeek(day: string): string {
  // Weeks start on Monday.
  const weekday = parseDay(day).getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

function startOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function resolveRange(params: SearchParams, today: string): ResolvedRange {
  const key = params.range;
  let from: string;
  let to = today;

  if (key === 'custom') {
    const first = params.from ?? startOfMonth(today);
    const second = params.to ?? today;
    from = first <= second ? first : second;
    to = first <= second ? second : first;
    if (to > today) to = today;
    if (from > to) from = to;
    if (daysInclusive(from, to) > MAX_CUSTOM_DAYS) from = shiftDay(to, -(MAX_CUSTOM_DAYS - 1));
  } else if (key === 'today') {
    from = today;
  } else if (key === 'week') {
    from = startOfWeek(today);
  } else {
    from = startOfMonth(today);
  }

  const days = daysInclusive(from, to);
  // "This month" is compared with the same days of last month; the other periods with the days just before them.
  const prevFrom = key === 'month' ? addMonthsToDay(from, -1) : shiftDay(from, -days);
  const prevTo = key === 'month' ? addMonthsToDay(to, -1) : shiftDay(from, -1);

  return { key, from, to, prevFrom, prevTo, days };
}

/** How many days the attendance chart and the attendance sparkline cover. */
function chartDays(range: ResolvedRange): 7 | 30 {
  return range.days > 7 ? 30 : 7;
}

/** The last `count` calendar months ending with the month of `today`, oldest first. */
function lastMonths(today: string, count: number): Array<{ year: number; month: number }> {
  const [year, month] = today.split('-').map(Number);
  const end = (year ?? 1970) * 12 + ((month ?? 1) - 1);
  return Array.from({ length: count }, (_, index) => {
    const total = end - (count - 1 - index);
    return { year: Math.floor(total / 12), month: (total % 12) + 1 };
  });
}

function buildHref(params: { range: RangeKey; section: SectionFilter; from?: string; to?: string }): string {
  const query = new URLSearchParams();
  query.set('range', params.range);
  if (params.section !== 'all') query.set('section', params.section);
  if (params.range === 'custom' && params.from && params.to) {
    query.set('from', params.from);
    query.set('to', params.to);
  }
  return `/dashboard?${query.toString()}`;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/* ============================================================================
   DATA ACCESS
   Every loader is wrapped in React cache(), so the stat cards, charts and lists share one request.
   All queries run as the logged-in user, so Row Level Security applies.
   ============================================================================ */

interface DbResponse {
  data: unknown[] | null;
  error: { message: string } | null;
}

interface DbCountResponse {
  count: number | null;
  error: { message: string } | null;
}

function ok<T>(data: T): QueryResult<T> {
  return { data, error: null };
}

function failed<T>(scope: string, message: string, data: T): QueryResult<T> {
  console.error(`[dashboard] ${scope}: ${message}`);
  return { data, error: message };
}

/** Reads all pages of a query (Supabase returns at most 1000 rows per request). The query must be ordered. */
async function fetchRows<T>(
  scope: string,
  run: (from: number, to: number) => PromiseLike<DbResponse>,
): Promise<QueryResult<T[]>> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const start = page * PAGE_SIZE;
    const { data, error } = await run(start, start + PAGE_SIZE - 1);
    if (error) return failed(scope, error.message, []);
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
  }
  return ok(rows);
}

async function fetchCount(scope: string, query: PromiseLike<DbCountResponse>): Promise<QueryResult<number>> {
  const { count, error } = await query;
  return error ? failed(scope, error.message, 0) : ok(count ?? 0);
}

interface MemberTypeRef {
  type: MemberType;
}

interface PaidFeeRow {
  paid_amount: number;
  paid_date: string | null;
  member: MemberTypeRef | null;
}

interface ExpenseRow {
  amount: number;
  date: string;
  section: 'gym' | 'karate' | 'general';
}

interface JoinRow {
  join_date: string;
  type: MemberType;
}

interface VisitRow {
  date: string;
  member_id: string;
  member: MemberTypeRef | null;
}

interface OutstandingRow {
  member_id: string;
  month: number;
  year: number;
  amount: number;
  discount: number;
  paid_amount: number;
  status: FeeStatus;
  member: {
    id: string;
    name: string;
    roll_no: string;
    photo_url: string | null;
    phone: string;
    whatsapp: string | null;
    type: MemberType;
    status: MemberStatus;
  } | null;
}

/** Money collected (paid_date) from the previous period up to the end of the chosen period. */
const loadPaidFees = cache(async (gymId: string, from: string, to: string): Promise<QueryResult<PaidFeeRow[]>> => {
  const supabase = await createClient();
  const [monthly, exams] = await Promise.all([
    fetchRows<PaidFeeRow>('paid fees', (start, end) =>
      supabase
        .from('fees')
        .select('id, paid_amount, paid_date, member:members(type)')
        .eq('gym_id', gymId)
        .gt('paid_amount', 0)
        .gte('paid_date', from)
        .lte('paid_date', to)
        .order('id')
        .range(start, end),
    ),
    // Belt exam fees are karate income too.
    fetchRows<{ fee_paid: number; fee_paid_date: string | null }>('belt exam fees', (start, end) =>
      supabase
        .from('belt_exams')
        .select('id, fee_paid, fee_paid_date')
        .eq('gym_id', gymId)
        .gt('fee_paid', 0)
        .gte('fee_paid_date', from)
        .lte('fee_paid_date', to)
        .order('id')
        .range(start, end),
    ),
  ]);
  if (monthly.error) return monthly;
  const examRows = exams.error
    ? []
    : exams.data.map((row): PaidFeeRow => ({ paid_amount: row.fee_paid, paid_date: row.fee_paid_date, member: { type: 'karate' } }));
  return ok([...monthly.data, ...examRows]);
});

const loadExpenses = cache(async (gymId: string, from: string, to: string): Promise<QueryResult<ExpenseRow[]>> => {
  const supabase = await createClient();
  return fetchRows<ExpenseRow>('expenses', (start, end) =>
    supabase
      .from('expenses')
      .select('id, amount, date, section')
      .eq('gym_id', gymId)
      .gte('date', from)
      .lte('date', to)
      .order('id')
      .range(start, end),
  );
});

const loadJoins = cache(async (gymId: string, from: string, to: string): Promise<QueryResult<JoinRow[]>> => {
  const supabase = await createClient();
  return fetchRows<JoinRow>('new members', (start, end) =>
    supabase
      .from('members')
      .select('id, join_date, type')
      .eq('gym_id', gymId)
      .gte('join_date', from)
      .lte('join_date', to)
      .order('id')
      .range(start, end),
  );
});

const loadVisits = cache(async (gymId: string, from: string, to: string): Promise<QueryResult<VisitRow[]>> => {
  const supabase = await createClient();
  return fetchRows<VisitRow>('visits', (start, end) =>
    supabase
      .from('attendance')
      .select('id, date, member_id, member:members(type)')
      .eq('gym_id', gymId)
      .gte('date', from)
      .lte('date', to)
      .order('id')
      .range(start, end),
  );
});

/** Unpaid and partly paid fee rows of everybody who has not left (all months, filtered later). */
const loadOutstanding = cache(async (gymId: string): Promise<QueryResult<OutstandingRow[]>> => {
  const supabase = await createClient();
  return fetchRows<OutstandingRow>('outstanding fees', (start, end) =>
    supabase
      .from('fees')
      .select(
        'id, member_id, month, year, amount, discount, paid_amount, status, member:members(id, name, roll_no, photo_url, phone, whatsapp, type, status)',
      )
      .eq('gym_id', gymId)
      .in('status', ['unpaid', 'partial'])
      .order('id')
      .range(start, end),
  );
});

const loadOpenVisits = cache(async (gymId: string): Promise<QueryResult<Array<{ member: MemberTypeRef | null }>>> => {
  const supabase = await createClient();
  return fetchRows<{ member: MemberTypeRef | null }>('open visits', (start, end) =>
    supabase
      .from('attendance')
      .select('id, member:members(type)')
      .eq('gym_id', gymId)
      .is('check_out_time', null)
      .order('id')
      .range(start, end),
  );
});

const loadMemberCounts = cache(
  async (gymId: string): Promise<{ gym: QueryResult<number>; karate: QueryResult<number> }> => {
    const supabase = await createClient();
    const active = (type: MemberType) =>
      supabase
        .from('members')
        .select('id', { count: 'exact', head: true })
        .eq('gym_id', gymId)
        .eq('status', 'active')
        .eq('type', type);
    const [gym, karate] = await Promise.all([
      fetchCount('gym members', active('gym')),
      fetchCount('karate students', active('karate')),
    ]);
    return { gym, karate };
  },
);

const loadBrokenCount = cache(async (gymId: string): Promise<QueryResult<number>> => {
  const supabase = await createClient();
  return fetchCount(
    'broken machines',
    supabase.from('machines').select('id', { count: 'exact', head: true }).eq('gym_id', gymId).eq('condition', 'broken'),
  );
});

const loadAutoInactive = cache(
  async (gymId: string, monthStart: string, section: SectionFilter): Promise<QueryResult<number>> => {
    const supabase = await createClient();
    let query = supabase
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('status', 'inactive')
      .gte('inactive_since', monthStart)
      // The nightly job writes "No attendance for N days"; manual changes use other reasons.
      .ilike('inactive_reason', 'No attendance%');
    if (section !== 'all') query = query.eq('type', section);
    return fetchCount('auto-inactive', query);
  },
);

/** Last months of the profit view. Only the owner can read it; for other roles it returns no rows. */
const loadProfitMonths = cache(async (gymId: string, today: string): Promise<QueryResult<MonthlyProfit[]>> => {
  const keys = lastMonths(today, MONTHS_IN_CHART);
  const firstYear = keys[0]?.year ?? Number(today.slice(0, 4));
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('v_monthly_profit')
    .select(
      'year, month, income_gym, income_karate, income_total, expense_gym, expense_karate, expense_general, expense_total, profit_gym, profit_karate, net_profit',
    )
    .eq('gym_id', gymId)
    .gte('year', firstYear);
  if (error) return failed('monthly profit', error.message, []);

  const byKey = new Map<string, MonthlyProfit>();
  for (const row of (data ?? []) as MonthlyProfit[]) byKey.set(`${row.year}-${row.month}`, row);

  // Months without any money still get a (zero) bar, so the chart always shows six months.
  return ok(
    keys.map(
      ({ year, month }): MonthlyProfit =>
        byKey.get(`${year}-${month}`) ?? {
          year,
          month,
          income_gym: 0,
          income_karate: 0,
          income_total: 0,
          expense_gym: 0,
          expense_karate: 0,
          expense_general: 0,
          expense_total: 0,
          profit_gym: 0,
          profit_karate: 0,
          net_profit: 0,
        },
    ),
  );
});

interface PeakHourRow {
  hour: number;
  visits: number;
  gym_visits: number;
  karate_visits: number;
}

const loadPeakHours = cache(async (gymId: string): Promise<QueryResult<PeakHourRow[]>> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('v_peak_hours')
    .select('hour, visits, gym_visits, karate_visits')
    .eq('gym_id', gymId);
  if (error) return failed('peak hours', error.message, []);
  return ok((data ?? []) as PeakHourRow[]);
});

const loadGymName = cache(async (gymId: string): Promise<string | undefined> => {
  const supabase = await createClient();
  const { data } = await supabase.from('gyms').select('name').eq('id', gymId).maybeSingle();
  const name = (data as { name?: string } | null)?.name;
  return name && name.length > 0 ? name : undefined;
});

interface MachineRow {
  id: string;
  name: string;
  condition: MachineCondition;
}

interface OpenLogRow {
  machine_id: string;
  issue: string;
  date: string;
}

/** Machines that are not in good condition, each with its longest-waiting open issue. */
const loadMachineAlerts = cache(async (gymId: string): Promise<QueryResult<MachineAlert[]>> => {
  const supabase = await createClient();
  const [machines, logs] = await Promise.all([
    supabase
      .from('machines')
      .select('id, name, condition')
      .eq('gym_id', gymId)
      .neq('condition', 'good')
      .order('name')
      .limit(200),
    supabase
      .from('maintenance_logs')
      .select('machine_id, issue, date')
      .eq('gym_id', gymId)
      .is('fixed_date', null)
      .order('date', { ascending: true })
      .limit(500),
  ]);
  if (machines.error) return failed('machines', machines.error.message, []);
  if (logs.error) return failed('maintenance logs', logs.error.message, []);

  const oldestOpen = new Map<string, OpenLogRow>();
  for (const log of (logs.data ?? []) as OpenLogRow[]) {
    if (!oldestOpen.has(log.machine_id)) oldestOpen.set(log.machine_id, log);
  }

  return ok(
    ((machines.data ?? []) as MachineRow[]).map((machine): MachineAlert => {
      const log = oldestOpen.get(machine.id);
      return {
        machine_id: machine.id,
        name: machine.name,
        condition: machine.condition,
        issue: log?.issue ?? null,
        reported_date: log?.date ?? null,
      };
    }),
  );
});

interface AdmissionRow {
  id: string;
  applicant_name: string | null;
  applicant_phone: string | null;
  photo_url: string | null;
  created_at: string;
  member_type: string | null;
  gender: string | null;
}

function toGender(value: string | null): Gender | null {
  return value === 'male' || value === 'female' ? value : null;
}

const loadPendingAdmissions = cache(async (gymId: string): Promise<QueryResult<PendingAdmission[]>> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('admissions_online')
    .select('id, applicant_name, applicant_phone, photo_url, created_at, member_type:form_data->>type, gender:form_data->>gender')
    .eq('gym_id', gymId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return failed('pending admissions', error.message, []);

  return ok(
    ((data ?? []) as AdmissionRow[]).map(
      (row): PendingAdmission => ({
        id: row.id,
        name: row.applicant_name ?? '-',
        type: row.member_type === 'karate' ? 'karate' : 'gym',
        // Only karate applicants carry a gender. The gym is for men only and never shows it.
        gender: row.member_type === 'karate' ? toGender(row.gender) : null,
        phone: row.applicant_phone ?? '',
        photo_url: row.photo_url,
        created_at: row.created_at,
      }),
    ),
  );
});

interface ExpiringMember {
  id: string;
  name: string;
  roll_no: string;
  photo_url: string | null;
  type: MemberType;
  expiry_date: string;
}

const loadExpiring = cache(
  async (gymId: string, today: string, section: SectionFilter): Promise<QueryResult<ExpiringMember[]>> => {
    const supabase = await createClient();
    let query = supabase
      .from('members')
      .select('id, name, roll_no, photo_url, type, expiry_date')
      .eq('gym_id', gymId)
      .eq('status', 'active')
      .gte('expiry_date', today)
      .lte('expiry_date', shiftDay(today, EXPIRING_SOON_DAYS))
      .order('expiry_date', { ascending: true })
      .limit(30);
    if (section !== 'all') query = query.eq('type', section);

    const { data, error } = await query;
    if (error) return failed('expiring memberships', error.message, []);
    return ok((data ?? []) as ExpiringMember[]);
  },
);

interface AtRiskMember {
  id: string;
  name: string;
  roll_no: string;
  photo_url: string | null;
  phone: string;
  whatsapp: string | null;
  type: MemberType;
  status: MemberStatus;
  join_date: string;
  expiry_date: string | null;
  last_attendance_date: string | null;
  auto_inactive_exempt: boolean;
  /** Days since the last visit. */
  absent_days: number;
}

const SETTINGS_COLUMNS =
  'auto_inactive_enabled, inactive_after_days, inactive_warning_days, inactive_final_warning_days, apply_to_gym, apply_to_karate, exempt_paid_members';

/** Members absent for the warning days or more (default 20) who are not inactive yet. Mirrors the auto-inactive rule. */
const loadAtRisk = cache(
  async (gymId: string, today: string, section: SectionFilter): Promise<QueryResult<AtRiskMember[]>> => {
    const supabase = await createClient();

    const settingsResult = await supabase.from('settings').select(SETTINGS_COLUMNS).eq('gym_id', gymId).maybeSingle();
    if (settingsResult.error) return failed('settings', settingsResult.error.message, []);
    const settings = (settingsResult.data ?? undefined) as InactivitySettings | undefined;

    const warningDays = settings?.inactive_warning_days ?? 20;
    const cutoff = shiftDay(today, -warningDays);

    let query = supabase
      .from('members')
      .select(
        'id, name, roll_no, photo_url, phone, whatsapp, type, status, join_date, expiry_date, last_attendance_date, auto_inactive_exempt',
      )
      .eq('gym_id', gymId)
      .eq('status', 'active')
      .eq('auto_inactive_exempt', false)
      .lte('join_date', cutoff)
      .or(`last_attendance_date.is.null,last_attendance_date.lte.${cutoff}`)
      .order('last_attendance_date', { ascending: true, nullsFirst: true })
      .limit(80);
    if (section !== 'all') query = query.eq('type', section);

    const membersResult = await query;
    if (membersResult.error) return failed('at-risk members', membersResult.error.message, []);
    const candidates = (membersResult.data ?? []) as Array<Omit<AtRiskMember, 'absent_days'>>;
    if (candidates.length === 0) return ok([]);

    // A member who paid recently is still in the grace period of the rule, so the last payment date is needed.
    const paidResult = await supabase
      .from('fees')
      .select('member_id, paid_date')
      .eq('gym_id', gymId)
      .in(
        'member_id',
        candidates.map((member) => member.id),
      )
      .in('status', ['paid', 'partial'])
      .not('paid_date', 'is', null)
      .order('paid_date', { ascending: false })
      .limit(PAGE_SIZE);
    if (paidResult.error) return failed('last payments', paidResult.error.message, []);

    const lastPaid = new Map<string, string>();
    for (const row of (paidResult.data ?? []) as Array<{ member_id: string; paid_date: string | null }>) {
      if (row.paid_date && !lastPaid.has(row.member_id)) lastPaid.set(row.member_id, row.paid_date);
    }

    return ok(
      candidates
        .filter((member) => isAtRisk(member, settings, { today, lastPaidDate: lastPaid.get(member.id) ?? null }))
        .map((member): AtRiskMember => ({ ...member, absent_days: inactiveDays(member, today) }))
        .sort((a, b) => b.absent_days - a.absent_days),
    );
  },
);

/* ============================================================================
   CALCULATIONS
   ============================================================================ */

function matchesSection(section: SectionFilter, type: MemberType | null | undefined): boolean {
  return section === 'all' || type === section;
}

/** Percent change against the previous period. Hidden when there is nothing to compare with. */
function buildDelta(current: number, previous: number, goodWhen: 'up' | 'down', label: string): StatDelta | undefined {
  if (previous === 0) return undefined;
  return { percent: ((current - previous) / Math.abs(previous)) * 100, goodWhen, label };
}

/** One value per day of the period (at most the last 30 days) for a sparkline. */
function dailySeries(range: ResolvedRange, byDay: ReadonlyMap<string, number>): number[] {
  return eachDay(range.from, range.to)
    .slice(-TREND_POINTS)
    .map((day) => byDay.get(day) ?? 0);
}

function addToDay(map: Map<string, number>, day: string, amount: number): void {
  map.set(day, (map.get(day) ?? 0) + amount);
}

interface OutstandingSummary {
  items: PendingFeeItem[];
  total: number;
}

/** Members who owe fees for months that have already started, biggest debt first. */
function summariseOutstanding(
  rows: readonly OutstandingRow[],
  today: string,
  section: SectionFilter,
): OutstandingSummary {
  const [year, month] = today.split('-').map(Number);
  const limit = (year ?? 0) * 12 + (month ?? 0);

  const byMember = new Map<string, PendingFeeItem>();
  let total = 0;

  for (const row of rows) {
    const member = row.member;
    if (!member || member.status === 'left') continue;
    if (!matchesSection(section, member.type)) continue;
    if (row.year * 12 + row.month > limit) continue;
    if (!isOutstanding(row)) continue;

    const balance = feeBalance(row);
    if (balance <= 0) continue;

    total += balance;
    const existing = byMember.get(member.id);
    if (existing) {
      existing.months_due += 1;
      existing.amount += balance;
    } else {
      byMember.set(member.id, {
        member_id: member.id,
        name: member.name,
        roll_no: member.roll_no,
        photo_url: member.photo_url,
        phone: member.phone,
        whatsapp: member.whatsapp,
        months_due: 1,
        amount: balance,
      });
    }
  }

  return { items: [...byMember.values()].sort((a, b) => b.amount - a.amount), total };
}

function periodLabel(ctx: DashboardContext): string {
  const { range, t } = ctx;
  if (range.key === 'custom') return `${formatDate(range.from)} - ${formatDate(range.to)}`;
  return t(`dashboard.filters.${range.key}`);
}

/* ============================================================================
   SMALL SERVER PIECES
   ============================================================================ */

/** Error box with a "Try again" link that reloads the same view. */
function ErrorCard({ ctx, title, className }: { ctx: DashboardContext; title?: string; className?: string }) {
  const { t } = ctx;
  return (
    <div
      role="alert"
      className={cn(
        'surface-dark flex min-w-0 flex-col items-center justify-center gap-3 rounded-container bg-soft-black p-8 text-center text-white',
        className,
      )}
    >
      {title && <p className="text-sm font-medium text-muted">{title}</p>}
      <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-danger/15 text-danger">
        <AlertTriangle className="size-6" />
      </span>
      <p className="font-semibold">{t('states.error')}</p>
      <p className="max-w-xs text-sm text-muted">{t('states.errorHint')}</p>
      <Button href={ctx.retryHref} variant="secondary" size="sm" arrow={false} magnetic={false} icon={<RefreshCw />}>
        {t('actions.retry')}
      </Button>
    </div>
  );
}

/** Slim error line above the stat cards when some numbers could not be loaded. */
function ErrorStrip({ ctx }: { ctx: DashboardContext }) {
  const { t } = ctx;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm"
    >
      <p className="flex items-center gap-2">
        <AlertTriangle className="size-4 shrink-0 text-danger" aria-hidden="true" />
        {t('states.errorHint')}
      </p>
      <Button href={ctx.retryHref} variant="secondary" size="sm" arrow={false} magnetic={false} icon={<RefreshCw />}>
        {t('actions.retry')}
      </Button>
    </div>
  );
}

const PILL_BASE =
  'inline-flex h-9 items-center rounded-full px-4 text-sm font-medium transition-colors duration-300 ease-out-expo focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

function FilterPills<T extends string>({
  label,
  items,
  active,
}: {
  label: string;
  items: ReadonlyArray<{ key: T; label: string; href: string }>;
  active: T;
}) {
  return (
    <nav aria-label={label}>
      <ul className="inline-flex flex-wrap items-center gap-1 rounded-full bg-tile p-1">
        {items.map((item) => {
          const isActive = item.key === active;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                scroll={false}
                aria-current={isActive ? 'true' : undefined}
                className={cn(PILL_BASE, isActive ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text')}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const DATE_INPUT =
  'h-11 rounded-input border border-border/40 bg-tile px-4 text-sm text-text outline-none transition-colors duration-300 ease-out-expo focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent dark:[color-scheme:dark]';

function DashboardHeader({ ctx, firstName }: { ctx: DashboardContext; firstName: string }) {
  const { t, range, section, today } = ctx;

  const hour = getKarachiHour(new Date()) ?? 12;
  const greeting = t(
    hour < 12 ? 'dashboard.greeting.morning' : hour < 17 ? 'dashboard.greeting.afternoon' : 'dashboard.greeting.evening',
  );

  const rangeItems = RANGE_KEYS.map((key) => ({
    key,
    label: t(`dashboard.filters.${key}`),
    href: buildHref({ range: key, section, from: range.from, to: range.to }),
  }));
  const sectionItems = SECTION_KEYS.map((key) => ({
    key,
    label: t(`dashboard.filters.${key}`),
    href: buildHref({ range: range.key, section: key, from: range.from, to: range.to }),
  }));

  return (
    <header className="flex flex-col gap-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">
          {greeting}
          {firstName ? `, ${firstName}` : ''}
        </h1>
        <p className="mt-2 text-muted">{t('dashboard.subtitle')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <FilterPills label={COPY.period} items={rangeItems} active={range.key} />
        {FEATURES.karate ? <FilterPills label={COPY.section} items={sectionItems} active={section} /> : null}
      </div>

      {range.key === 'custom' && (
        <form action="/dashboard" method="get" className="flex flex-wrap items-end gap-3">
          <input suppressHydrationWarning type="hidden" name="range" value="custom" />
          {section !== 'all' && <input suppressHydrationWarning type="hidden" name="section" value={section} />}
          <label className="flex flex-col gap-1.5 text-[13px] text-muted">
            {COPY.from}
            <input suppressHydrationWarning type="date" name="from" required max={today} defaultValue={range.from} className={DATE_INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-muted">
            {COPY.to}
            <input suppressHydrationWarning type="date" name="to" required max={today} defaultValue={range.to} className={DATE_INPUT} />
          </label>
          <Button type="submit" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('actions.apply')}
          </Button>
        </form>
      )}
    </header>
  );
}

/** Entrance animation of a whole block (the keyframes live in the dashboard layout). */
function Reveal({ delay, children, className }: { delay: number; children: ReactNode; className?: string }) {
  return (
    <div className={cn('gymora-page-in', className)} style={{ animationDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/* ============================================================================
   STATS
   ============================================================================ */

type StatGroupKey = 'key' | 'people' | 'today';

/** Which group each stat belongs to, in display order. Key numbers come first. */
const STAT_GROUPS: Record<StatGroupKey, readonly TranslationKey[]> = {
  key: [
    'dashboard.stats.income',
    'dashboard.stats.expenses',
    'dashboard.stats.netProfit',
    'dashboard.stats.insideNow',
    'dashboard.stats.pendingFees',
  ],
  people: [
    'dashboard.stats.totalMembers',
    'dashboard.stats.gymMembers',
    'dashboard.stats.karateStudents',
    'dashboard.stats.newAdmissions',
  ],
  today: ['dashboard.stats.todayAttendance', 'dashboard.stats.brokenMachines', 'dashboard.stats.autoInactive'],
};

const GROUP_ORDER: readonly StatGroupKey[] = ['key', 'people', 'today'];

const GROUP_TITLES: Record<StatGroupKey, string> = {
  key: COPY.groupKey,
  people: COPY.groupPeople,
  today: COPY.groupToday,
};

/** Grid of one group. The owner has five key numbers, other roles three. */
function groupGridClass(group: StatGroupKey, isOwner: boolean): string {
  if (group === 'key') {
    return cn('grid gap-3 sm:grid-cols-2 lg:grid-cols-3', isOwner ? 'xl:grid-cols-5' : 'xl:grid-cols-3');
  }
  if (group === 'people') return 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4';
  return 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3';
}

/** Splits cards into their groups, keeping the order listed in STAT_GROUPS. Cards the owner cannot see are skipped. */
function groupStatCards<T extends { label: string }>(cards: readonly T[]): Array<{ group: StatGroupKey; cards: T[] }> {
  return GROUP_ORDER.map((group) => ({
    group,
    cards: STAT_GROUPS[group]
      .map((key) => cards.find((card) => card.label === t(key)))
      .filter((card): card is T => card !== undefined),
  })).filter((entry) => entry.cards.length > 0);
}

function StatGroup({ group, children, isOwner }: { group: StatGroupKey; children: ReactNode; isOwner: boolean }) {
  return (
    <section aria-label={GROUP_TITLES[group]} className="flex flex-col gap-3">
      <h2 className="text-xs font-medium uppercase tracking-[0.18em] text-muted">{GROUP_TITLES[group]}</h2>
      <div className={groupGridClass(group, isOwner)}>{children}</div>
    </section>
  );
}

function StatsFallback({ ctx }: { ctx: DashboardContext }) {
  const { isOwner } = ctx;
  const ownerOnly = new Set<string>([t('dashboard.stats.expenses'), t('dashboard.stats.netProfit')]);
  const labels = GROUP_ORDER.flatMap((group) => STAT_GROUPS[group].map((key) => t(key))).filter(
    (label) => isOwner || !ownerOnly.has(label),
  );
  const groups = groupStatCards(labels.map((label) => ({ label })));
  let index = 0;
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      {groups.map(({ group, cards }) => (
        <StatGroup key={group} group={group} isOwner={isOwner}>
          {cards.map((card) => (
            <StatCard key={card.label} label={card.label} value={null} loading index={index++} />
          ))}
        </StatGroup>
      ))}
    </div>
  );
}

async function StatsSection({ ctx }: { ctx: DashboardContext }) {
  const { gymId, range, section, isOwner, today, t } = ctx;
  const trendDays = chartDays(range);
  const visitsFrom = shiftDay(today, -(trendDays - 1));
  const vsPrevious = COPY.vsPrevious;
  const period = periodLabel(ctx);

  const [counts, paid, expenses, joins, visits, outstanding, open, broken, autoInactive] = await Promise.all([
    loadMemberCounts(gymId),
    loadPaidFees(gymId, range.prevFrom, range.to),
    isOwner ? loadExpenses(gymId, range.prevFrom, range.to) : Promise.resolve(ok<ExpenseRow[]>([])),
    loadJoins(gymId, range.prevFrom, range.to),
    loadVisits(gymId, visitsFrom, today),
    loadOutstanding(gymId),
    loadOpenVisits(gymId),
    loadBrokenCount(gymId),
    loadAutoInactive(gymId, startOfMonth(today), section),
  ]);

  const inCurrent = (day: string): boolean => day >= range.from && day <= range.to;
  const inPrevious = (day: string): boolean => day >= range.prevFrom && day <= range.prevTo;

  // Income
  let income = 0;
  let incomePrev = 0;
  const incomeByDay = new Map<string, number>();
  for (const row of paid.data) {
    if (!row.paid_date || !matchesSection(section, row.member?.type)) continue;
    if (inCurrent(row.paid_date)) {
      income += row.paid_amount;
      addToDay(incomeByDay, row.paid_date, row.paid_amount);
    } else if (inPrevious(row.paid_date)) {
      incomePrev += row.paid_amount;
    }
  }

  // Expenses (owner only). "General" expenses belong to neither section, so they only count for "All".
  let expense = 0;
  let expensePrev = 0;
  const expenseByDay = new Map<string, number>();
  for (const row of expenses.data) {
    if (section !== 'all' && row.section !== section) continue;
    if (inCurrent(row.date)) {
      expense += row.amount;
      addToDay(expenseByDay, row.date, row.amount);
    } else if (inPrevious(row.date)) {
      expensePrev += row.amount;
    }
  }

  const netByDay = new Map<string, number>();
  for (const day of eachDay(range.from, range.to).slice(-TREND_POINTS)) {
    netByDay.set(day, (incomeByDay.get(day) ?? 0) - (expenseByDay.get(day) ?? 0));
  }

  // New admissions
  let joined = 0;
  let joinedPrev = 0;
  const joinedByDay = new Map<string, number>();
  for (const row of joins.data) {
    if (!matchesSection(section, row.type)) continue;
    if (inCurrent(row.join_date)) {
      joined += 1;
      addToDay(joinedByDay, row.join_date, 1);
    } else if (inPrevious(row.join_date)) {
      joinedPrev += 1;
    }
  }

  // Attendance today and the last seven days. A visit belongs to the day of its CHECK-IN (attendance.date),
  // so a session that runs past midnight stays on the day it started.
  const visitsByDay = new Map<string, number>();
  const todayVisitors = new Set<string>();
  let todayVisits = 0;
  for (const row of visits.data) {
    if (!matchesSection(section, row.member?.type)) continue;
    addToDay(visitsByDay, row.date, 1);
    if (row.date === today) {
      todayVisits += 1;
      todayVisitors.add(row.member_id);
    }
  }
  const attendanceTrend = eachDay(shiftDay(today, -6), today).map((day) => visitsByDay.get(day) ?? 0);

  const pending = summariseOutstanding(outstanding.data, today, section);
  // Inside now = every open visit (no check-out yet), whatever day it started on, so people who are
  // still training after midnight are counted until they check out or the 01:00 auto check-out runs.
  const insideNow = open.data.filter((row) => matchesSection(section, row.member?.type)).length;

  const totalMembers = counts.gym.error || counts.karate.error ? null : counts.gym.data + counts.karate.data;
  const allErrors = [
    counts.gym.error,
    counts.karate.error,
    paid.error,
    expenses.error,
    joins.error,
    visits.error,
    outstanding.error,
    open.error,
    broken.error,
    autoInactive.error,
  ];
  const hasError = allErrors.some((error) => error !== null);

  const orNull = (error: string | null, value: number): number | null => (error ? null : value);

  const cards: StatCardProps[] = [
    {
      label: t('dashboard.stats.totalMembers'),
      value: totalMembers,
      icon: <Users />,
      href: '/members',
    },
    {
      label: t('dashboard.stats.gymMembers'),
      value: orNull(counts.gym.error, counts.gym.data),
      icon: <Dumbbell />,
      href: '/members',
    },
    ...(FEATURES.karate
      ? [
          {
            label: t('dashboard.stats.karateStudents'),
            value: orNull(counts.karate.error, counts.karate.data),
            icon: <Medal />,
            href: '/members',
          },
        ]
      : []),
    {
      label: t('dashboard.stats.newAdmissions'),
      value: orNull(joins.error, joined),
      icon: <UserPlus />,
      href: '/members',
      hint: period,
      delta: joins.error ? undefined : buildDelta(joined, joinedPrev, 'up', vsPrevious),
      trend: dailySeries(range, joinedByDay),
    },
    {
      label: t('dashboard.stats.income'),
      value: orNull(paid.error, income),
      icon: <Banknote />,
      format: 'pkr',
      href: '/fees',
      hint: period,
      highlight: !isOwner,
      delta: paid.error ? undefined : buildDelta(income, incomePrev, 'up', vsPrevious),
      trend: dailySeries(range, incomeByDay),
    },
    ...(isOwner
      ? [
          {
            label: t('dashboard.stats.expenses'),
            value: orNull(expenses.error, expense),
            icon: <Receipt />,
            format: 'pkr',
            href: '/expenses',
            hint: period,
            delta: expenses.error ? undefined : buildDelta(expense, expensePrev, 'down', vsPrevious),
            trend: dailySeries(range, expenseByDay),
          } satisfies StatCardProps,
          {
            label: t('dashboard.stats.netProfit'),
            value: paid.error || expenses.error ? null : income - expense,
            icon: <TrendingUp />,
            format: 'pkr',
            href: '/reports/profit',
            hint: period,
            highlight: true,
            delta:
              paid.error || expenses.error
                ? undefined
                : buildDelta(income - expense, incomePrev - expensePrev, 'up', vsPrevious),
            trend: dailySeries(range, netByDay),
          } satisfies StatCardProps,
        ]
      : []),
    {
      label: t('dashboard.stats.pendingFees'),
      value: orNull(outstanding.error, pending.total),
      icon: <Wallet />,
      format: 'pkr',
      href: '/fees',
      hint: `${pending.items.length} ${t('members.title')}`,
    },
    {
      label: t('dashboard.stats.todayAttendance'),
      value: orNull(visits.error, todayVisitors.size),
      icon: <CalendarCheck />,
      href: '/attendance',
      hint: `${todayVisits} ${t('dashboard.charts.visits')}`,
      trend: attendanceTrend,
    },
    {
      label: t('dashboard.stats.insideNow'),
      value: orNull(open.error, insideNow),
      icon: <DoorOpen />,
      href: '/attendance',
      live: true,
    },
    {
      label: t('dashboard.stats.brokenMachines'),
      value: orNull(broken.error, broken.data),
      icon: <Wrench />,
      href: '/machines',
    },
    {
      label: t('dashboard.stats.autoInactive'),
      value: orNull(autoInactive.error, autoInactive.data),
      icon: <UserMinus />,
      href: '/members/inactive',
    },
  ];

  const groups = groupStatCards(cards);
  let index = 0;

  return (
    <div className="flex flex-col gap-6">
      {hasError && <ErrorStrip ctx={ctx} />}
      {groups.map(({ group, cards: groupCards }) => (
        <StatGroup key={group} group={group} isOwner={isOwner}>
          {groupCards.map((card) => (
            <StatCard key={card.label} {...card} index={index++} />
          ))}
        </StatGroup>
      ))}
    </div>
  );
}

/* ============================================================================
   CHARTS
   ============================================================================ */

function ChartsFallback({ ctx }: { ctx: DashboardContext }) {
  const { isOwner, range } = ctx;
  return (
    <div className="grid gap-4 lg:grid-cols-3" aria-busy="true">
      {isOwner && (
        <>
          <IncomeChart data={[]} loading className="lg:col-span-2" />
          <GymVsKarateChart gym={0} karate={0} loading />
        </>
      )}
      <AttendanceChart data={[]} range={chartDays(range)} loading className="lg:col-span-2" />
      <PeakHoursChart data={[]} loading />
    </div>
  );
}

function buildIncomePoints(months: readonly MonthlyProfit[], section: SectionFilter): IncomeChartPoint[] {
  return months.map((entry): IncomeChartPoint => {
    const full = MONTH_LABELS_LONG[entry.month - 1] ?? MONTH_LABELS_LONG[0];
    return {
      label: full.slice(0, 3),
      fullLabel: `${full} ${entry.year}`,
      income: section === 'gym' ? entry.income_gym : section === 'karate' ? entry.income_karate : entry.income_total,
      expense: section === 'gym' ? entry.expense_gym : section === 'karate' ? entry.expense_karate : entry.expense_total,
    };
  });
}

async function ChartsSection({ ctx }: { ctx: DashboardContext }) {
  const { gymId, section, isOwner, today, t } = ctx;
  const days = chartDays(ctx.range);

  const [profit, peak, visits] = await Promise.all([
    isOwner ? loadProfitMonths(gymId, today) : Promise.resolve(ok<MonthlyProfit[]>([])),
    loadPeakHours(gymId),
    loadVisits(gymId, shiftDay(today, -(days - 1)), today),
  ]);

  // Daily attendance: visits per day, split into gym and karate.
  const byDay = new Map<string, { gym: number; karate: number }>();
  for (const row of visits.data) {
    const type = row.member?.type;
    if (!type || !matchesSection(section, type)) continue;
    const bucket = byDay.get(row.date) ?? { gym: 0, karate: 0 };
    bucket[type] += 1;
    byDay.set(row.date, bucket);
  }
  const attendancePoints: DailyAttendancePoint[] = [...byDay.entries()].map(([date, value]) => ({
    date,
    gym: value.gym,
    karate: value.karate,
    total: value.gym + value.karate,
  }));

  // Peak hours of the last 90 days.
  const peakPoints = peakHoursFromCounts(
    peak.data.map((row) => ({
      hour: row.hour,
      count: section === 'gym' ? row.gym_visits : section === 'karate' ? row.karate_visits : row.visits,
    })),
  );

  const currentMonth = profit.data[profit.data.length - 1];

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {isOwner &&
        (profit.error ? (
          <ErrorCard ctx={ctx} title={t('dashboard.charts.incomeVsExpense')} className="lg:col-span-3" />
        ) : (
          <>
            <IncomeChart data={buildIncomePoints(profit.data, section)} className={FEATURES.karate ? 'lg:col-span-2' : 'lg:col-span-3'} />
            {FEATURES.karate ? (
              <GymVsKarateChart gym={currentMonth?.profit_gym ?? 0} karate={currentMonth?.profit_karate ?? 0} />
            ) : null}
          </>
        ))}

      {visits.error ? (
        <ErrorCard ctx={ctx} title={t('dashboard.charts.dailyAttendance')} className="lg:col-span-2" />
      ) : (
        <AttendanceChart data={attendancePoints} range={days} endDate={today} className="lg:col-span-2" />
      )}

      {peak.error ? (
        <ErrorCard ctx={ctx} title={t('dashboard.charts.peakHours')} />
      ) : (
        <PeakHoursChart data={peakPoints} />
      )}
    </div>
  );
}

/* ============================================================================
   LISTS
   ============================================================================ */

const LIST_GRID = 'grid gap-4 lg:grid-cols-2';

function ListsFallback({ ctx }: { ctx: DashboardContext }) {
  const { t } = ctx;
  const titles = [
    t('dashboard.lists.pendingAdmissions'),
    t('dashboard.lists.feesDue'),
    t('dashboard.lists.expiring'),
    t('dashboard.lists.atRisk'),
    t('dashboard.lists.machineAlerts'),
  ];
  return (
    <>
      {titles.map((title) => (
        <WidgetCard key={title} title={title}>
          <WidgetRowsSkeleton rows={3} />
        </WidgetCard>
      ))}
    </>
  );
}

const LIST_LIMIT = 5;

function ExpiringList({ ctx, members }: { ctx: DashboardContext; members: readonly ExpiringMember[] }) {
  const { t, today } = ctx;
  const visible = members.slice(0, LIST_LIMIT);

  return (
    <WidgetCard title={t('dashboard.lists.expiring')} count={members.length} action={<WidgetLink href="/members" />}>
      {visible.length === 0 ? (
        <EmptyState ctx={ctx} />
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((member) => {
            const left = daysBetween(today, member.expiry_date);
            return (
              <li key={member.id} className="flex items-center gap-3 rounded-2xl bg-tile p-3">
                <MemberAvatar name={member.name} photoUrl={member.photo_url} />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/members/${member.id}`}
                    className="block truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {member.name}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                    <span className="font-mono">{member.roll_no}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dashboard.lists.expiresOn', { date: formatDate(member.expiry_date) })}</span>
                  </p>
                </div>
                <Badge variant="expiring" size="sm" dot>
                  {left <= 0 ? t('terms.today') : `${left} ${t('terms.days')}`}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
    </WidgetCard>
  );
}

function AtRiskList({ ctx, members }: { ctx: DashboardContext; members: readonly AtRiskMember[] }) {
  const { t } = ctx;
  const visible = members.slice(0, LIST_LIMIT);

  return (
    <WidgetCard title={t('dashboard.lists.atRisk')} count={members.length} action={<WidgetLink href="/members/at-risk" />}>
      {visible.length === 0 ? (
        <EmptyState ctx={ctx} />
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((member) => {
            const tel = buildTelLink(member.phone);
            const whatsapp = buildWhatsAppLink(member.whatsapp || member.phone);
            return (
              <li key={member.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3 sm:flex-nowrap">
                <MemberAvatar name={member.name} photoUrl={member.photo_url} />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/members/${member.id}`}
                    className="block truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {member.name}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                    <span className="font-mono">{member.roll_no}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dashboard.lists.daysAbsent', { days: member.absent_days })}</span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    iconOnly
                    size="sm"
                    variant="secondary"
                    icon={<Phone />}
                    aria-label={`${t('actions.call')}: ${member.name}`}
                    href={tel ?? undefined}
                    disabled={tel === null}
                    magnetic={false}
                  />
                  <Button
                    iconOnly
                    size="sm"
                    variant="secondary"
                    icon={<MessageCircle />}
                    aria-label={`${t('actions.whatsapp')}: ${member.name}`}
                    href={whatsapp ?? undefined}
                    target="_blank"
                    disabled={whatsapp === null}
                    magnetic={false}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </WidgetCard>
  );
}

function EmptyState({ ctx }: { ctx: DashboardContext }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-tile px-4 py-8 text-center">
      <p className="font-semibold">{ctx.t('dashboard.lists.allClear')}</p>
    </div>
  );
}

async function ListsSection({ ctx }: { ctx: DashboardContext }) {
  const { gymId, section, today } = ctx;

  const [admissions, outstanding, expiring, atRisk, alerts, gymName] = await Promise.all([
    loadPendingAdmissions(gymId),
    loadOutstanding(gymId),
    loadExpiring(gymId, today, section),
    loadAtRisk(gymId, today, section),
    loadMachineAlerts(gymId),
    loadGymName(gymId),
  ]);

  const pendingAdmissions = admissions.data.filter((item) => matchesSection(section, item.type));
  const feesDue = summariseOutstanding(outstanding.data, today, section).items;
  const titleOf = (key: TranslationKey): string => ctx.t(key);

  return (
    <>
      {admissions.error ? (
        <ErrorCard ctx={ctx} title={titleOf('dashboard.lists.pendingAdmissions')} />
      ) : (
        <PendingAdmissions items={pendingAdmissions} />
      )}

      {outstanding.error ? (
        <ErrorCard ctx={ctx} title={titleOf('dashboard.lists.feesDue')} />
      ) : (
        <PendingFeesList items={feesDue} gymName={gymName} />
      )}

      {expiring.error ? (
        <ErrorCard ctx={ctx} title={titleOf('dashboard.lists.expiring')} />
      ) : (
        <ExpiringList ctx={ctx} members={expiring.data} />
      )}

      {atRisk.error ? (
        <ErrorCard ctx={ctx} title={titleOf('dashboard.lists.atRisk')} />
      ) : (
        <AtRiskList ctx={ctx} members={atRisk.data} />
      )}

      {alerts.error ? (
        <ErrorCard ctx={ctx} title={titleOf('dashboard.lists.machineAlerts')} />
      ) : (
        <MachineAlerts alerts={alerts.data} />
      )}
    </>
  );
}

/* ============================================================================
   PAGE
   ============================================================================ */

interface DashboardPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const current = await getCurrentProfile();
  if (!current) redirect('/login');
  // Trainers only work with their own batch attendance.
  if (current.role === 'trainer') redirect('/attendance');

  const raw = await searchParams;
  const params = searchSchema.parse({
    range: firstValue(raw.range),
    section: firstValue(raw.section),
    from: firstValue(raw.from),
    to: firstValue(raw.to),
  });

  const today = todayKarachi();
  const range = resolveRange(params, today);

  const ctx: DashboardContext = {
    gymId: current.gym_id,
    role: current.role,
    isOwner: current.role === 'owner',
    t,
    range,
    section: params.section,
    today,
    retryHref: buildHref({ range: range.key, section: params.section, from: range.from, to: range.to }),
  };

  const firstName = current.profile.full_name.trim().split(/\s+/)[0] ?? '';
  // A new key shows the skeletons again when a filter changes.
  const viewKey = `${range.key}:${range.from}:${range.to}:${params.section}`;

  return (
    <div className="flex flex-col gap-8">
      <DashboardHeader ctx={ctx} firstName={firstName} />

      <Reveal delay={0}>
        <Suspense key={`stats:${viewKey}`} fallback={<StatsFallback ctx={ctx} />}>
          <StatsSection ctx={ctx} />
        </Suspense>
      </Reveal>

      <Reveal delay={120}>
        <Suspense key={`charts:${viewKey}`} fallback={<ChartsFallback ctx={ctx} />}>
          <ChartsSection ctx={ctx} />
        </Suspense>
      </Reveal>

      <Reveal delay={240}>
        <div className={LIST_GRID}>
          <LiveInsideList gymId={ctx.gymId} section={params.section} />
          <Suspense key={`lists:${viewKey}`} fallback={<ListsFallback ctx={ctx} />}>
            <ListsSection ctx={ctx} />
          </Suspense>
        </div>
      </Reveal>
    </div>
  );
}
