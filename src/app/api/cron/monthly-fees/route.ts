import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_SETTINGS } from '@/constants/config';
import { feeBalance, monthLabelLong } from '@/lib/fees';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import { createAdminClient, getCurrentProfile } from '@/lib/supabase/server';
import { formatDate, formatPKR, normalizePkPhone, todayKarachi } from '@/lib/utils';

/*
 * Monthly fees job
 *   GET or POST /api/cron/monthly-fees               daily run (Authorization: Bearer <CRON_SECRET>)
 *   GET or POST /api/cron/monthly-fees?force=1       ignore the calendar: create this month's fees and send the reminders now
 *   GET or POST /api/cron/monthly-fees?dry_run=1     preview only, nothing is created or queued
 *
 * Vercel runs it every day (see vercel.json). For every gym, in the gym's own time zone:
 *   1. On the 1st of the month: calls the database function create_monthly_fees, which adds one unpaid fee row
 *      for every ACTIVE member with a package (inactive, frozen, expired and left members are skipped). The amount is
 *      package price / duration_months. The one-time admission fee is never added here: it belongs to the join month
 *      and is already part of that member's first fee row. The function skips members who already have a row, so a
 *      second run adds nothing.
 *   2. On the reminder day (fee due day minus "fee_reminder_days_before", never before the 1st): writes one
 *      English "fee reminder" message to notifications_log for every active member who still owes this month's fee.
 *      The message has a dedupe_key (one per member and month), so nobody is messaged twice.
 *   3. Writes a summary row to audit_logs.
 *
 * Messages are saved with status "queued". lib/whatsapp.ts sends or opens them; staff can also send
 * reminders from the fees screen. The dry run also works for a logged-in owner or admin (no secret needed) and only for their own gym.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/* ------------------------------ Types ------------------------------ */

interface GymRow {
  id: string;
  name: string;
  timezone: string | null;
}

interface FeeSettings {
  fee_due_day: number;
  fee_reminder_days_before: number;
}

type ReminderResult = 'to_send' | 'queued' | 'failed' | 'already_sent';

interface ReminderReport {
  member_id: string;
  name: string;
  balance: number;
  earlier_dues: number;
  notification: ReminderResult;
}

interface GymReport {
  gym_id: string;
  gym_name: string;
  /** The gym's calendar day the job worked with, "YYYY-MM-DD". */
  date: string;
  error: string | null;
  fees: {
    ran: boolean;
    /** Why the step did not run, or null. */
    skipped: string | null;
    /** Rows created (or, in a dry run, rows that would be created). */
    created: number;
  };
  reminders: {
    ran: boolean;
    skipped: string | null;
    /** Date the fee is due, "YYYY-MM-DD". */
    due_date: string;
    /** Date the reminders go out, "YYYY-MM-DD". */
    reminder_date: string;
    candidates: number;
    queued: number;
    already_sent: number;
    failed: number;
    members: ReminderReport[];
  };
}

interface ReminderMember {
  id: string;
  name: string;
  phone: string;
  whatsapp: string | null;
}

interface ReminderFeeRow {
  member_id: string;
  amount: number;
  discount: number;
  paid_amount: number;
  status: 'unpaid' | 'partial';
  members: ReminderMember | ReminderMember[] | null;
}

interface PlannedReminder {
  report: ReminderReport;
  member_id: string;
  phone: string | null;
  dedupe_key: string;
  message: string;
}

/* ------------------------------ Constants ------------------------------ */

const PAGE = 1000;
const MAX_ROWS = 20_000;
const ID_CHUNK = 100;

/* ------------------------------ Helpers ------------------------------ */

function json(status: number, body: Record<string, unknown>): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(source: Record<string, unknown>, key: string, fallback: number): number {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

function isTruthyFlag(value: string | null): boolean {
  return value === '1' || value === 'true';
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** True when the request carries "Authorization: Bearer <CRON_SECRET>" (constant-time comparison). */
function hasValidCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Today's calendar day ("YYYY-MM-DD") in the gym's own time zone. */
function todayInZone(timeZone: string | null): string {
  if (!timeZone) return todayKarachi();
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return todayKarachi();
  }
}

/** Moves a "YYYY-MM-DD" day by whole days (negative = earlier). */
function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const moved = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + delta));
  return moved.toISOString().slice(0, 10);
}

/** Last day of a month, "YYYY-MM-DD". */
function lastDayOfMonth(year: number, month: number): string {
  return shiftDay(`${month === 12 ? year + 1 : year}-${pad(month === 12 ? 1 : month + 1)}-01`, -1);
}

/* ------------------------------ Messages (English only) ------------------------------ */

function reminderMessage(
  name: string,
  gymName: string,
  month: number,
  year: number,
  balance: number,
  earlierDues: number,
  dueDate: string,
): string {
  const due = formatDate(dueDate);
  return (
    `Assalam o Alaikum ${name}, a friendly reminder from ${gymName}: your fee for ${monthLabelLong(month)} ${year} (${formatPKR(balance)}) is due on ${due}.` +
    (earlierDues > 0 ? ` Earlier dues: ${formatPKR(earlierDues)}.` : '') +
    ' Please pay at the reception. Thank you.'
  );
}

/* ------------------------------ Database reads ------------------------------ */

async function loadFeeSettings(admin: GymoraSupabaseClient, gymId: string): Promise<FeeSettings> {
  const { data, error } = await admin.rpc('gym_settings_json', { p_gym_id: gymId });
  if (error) throw new Error(`Could not read the settings: ${error.message}`);
  const raw: Record<string, unknown> = isRecord(data) ? data : {};
  const dueDay = Math.min(28, Math.max(1, Math.round(readNumber(raw, 'fee_due_day', DEFAULT_SETTINGS.fee_due_day))));
  const before = Math.min(15, Math.max(0, Math.round(readNumber(raw, 'fee_reminder_days_before', DEFAULT_SETTINGS.fee_reminder_days_before))));
  return { fee_due_day: dueDay, fee_reminder_days_before: before };
}

/** Dry run: how many fee rows create_monthly_fees would add (same rule: active members with a package who joined by month end and have no row yet). */
async function countFeesToCreate(admin: GymoraSupabaseClient, gymId: string, year: number, month: number): Promise<number> {
  const last = lastDayOfMonth(year, month);

  const memberIds: string[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await admin
      .from('members')
      .select('id')
      .eq('gym_id', gymId)
      .eq('status', 'active')
      .not('package_id', 'is', null)
      .lte('join_date', last)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read members: ${error.message}`);
    const part = (data ?? []) as Array<{ id: string }>;
    memberIds.push(...part.map((row) => row.id));
    if (part.length < PAGE) break;
  }

  const existing = new Set<string>();
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await admin
      .from('fees')
      .select('member_id')
      .eq('gym_id', gymId)
      .eq('year', year)
      .eq('month', month)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read fees: ${error.message}`);
    const part = (data ?? []) as Array<{ member_id: string }>;
    for (const row of part) existing.add(row.member_id);
    if (part.length < PAGE) break;
  }

  return memberIds.filter((id) => !existing.has(id)).length;
}

/** Active members who still owe the fee of this month. */
async function loadOutstandingThisMonth(admin: GymoraSupabaseClient, gymId: string, year: number, month: number): Promise<ReminderFeeRow[]> {
  const rows: ReminderFeeRow[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await admin
      .from('fees')
      .select('member_id, amount, discount, paid_amount, status, members!inner(id, name, phone, whatsapp, status)')
      .eq('gym_id', gymId)
      .eq('year', year)
      .eq('month', month)
      .in('status', ['unpaid', 'partial'])
      .eq('members.status', 'active')
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read fees: ${error.message}`);
    const part = (data ?? []) as unknown as ReminderFeeRow[];
    rows.push(...part);
    if (part.length < PAGE) break;
  }
  return rows;
}

/** What each member still owes for months before this one. */
async function loadEarlierDues(
  admin: GymoraSupabaseClient,
  gymId: string,
  memberIds: readonly string[],
  year: number,
  month: number,
): Promise<Map<string, number>> {
  const dues = new Map<string, number>();
  for (const part of chunk(memberIds, ID_CHUNK)) {
    const { data, error } = await admin
      .from('fees')
      .select('member_id, amount, discount, paid_amount, status')
      .eq('gym_id', gymId)
      .in('member_id', part)
      .in('status', ['unpaid', 'partial'])
      .or(`year.lt.${year},and(year.eq.${year},month.lt.${month})`);
    if (error) throw new Error(`Could not read earlier fees: ${error.message}`);
    for (const row of (data ?? []) as Array<{ member_id: string; amount: number; discount: number; paid_amount: number; status: 'unpaid' | 'partial' }>) {
      dues.set(row.member_id, (dues.get(row.member_id) ?? 0) + feeBalance(row));
    }
  }
  return dues;
}

/** The dedupe keys that already exist in notifications_log. */
async function loadExistingKeys(admin: GymoraSupabaseClient, gymId: string, keys: readonly string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  for (const part of chunk(keys, ID_CHUNK)) {
    const { data, error } = await admin.from('notifications_log').select('dedupe_key').eq('gym_id', gymId).in('dedupe_key', part);
    if (error) throw new Error(`Could not read the notification log: ${error.message}`);
    for (const row of (data ?? []) as Array<{ dedupe_key: string | null }>) {
      if (row.dedupe_key) existing.add(row.dedupe_key);
    }
  }
  return existing;
}

/* ------------------------------ One gym ------------------------------ */

function emptyReport(gym: GymRow, date: string): GymReport {
  return {
    gym_id: gym.id,
    gym_name: gym.name,
    date,
    error: null,
    fees: { ran: false, skipped: null, created: 0 },
    reminders: {
      ran: false,
      skipped: null,
      due_date: date,
      reminder_date: date,
      candidates: 0,
      queued: 0,
      already_sent: 0,
      failed: 0,
      members: [],
    },
  };
}

async function processGym(admin: GymoraSupabaseClient, gym: GymRow, dryRun: boolean, force: boolean): Promise<GymReport> {
  const today = todayInZone(gym.timezone);
  const [yearText, monthText, dayText] = today.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  const report = emptyReport(gym, today);
  const settings = await loadFeeSettings(admin, gym.id);

  // Reminder day: due day minus the lead time, but never before the 1st of the month.
  const dueDate = `${year}-${pad(month)}-${pad(settings.fee_due_day)}`;
  const firstOfMonth = `${year}-${pad(month)}-01`;
  const rawReminderDate = shiftDay(dueDate, -settings.fee_reminder_days_before);
  const reminderDate = rawReminderDate < firstOfMonth ? firstOfMonth : rawReminderDate;
  report.reminders.due_date = dueDate;
  report.reminders.reminder_date = reminderDate;

  /* 1. Create this month's fees (1st of the month, or force). */
  if (day === 1 || force) {
    if (dryRun) {
      report.fees.created = await countFeesToCreate(admin, gym.id, year, month);
    } else {
      const { data, error } = await admin.rpc('create_monthly_fees', { p_gym_id: gym.id, p_month: month, p_year: year });
      if (error) throw new Error(`create_monthly_fees failed: ${error.message}`);
      report.fees.created = typeof data === 'number' ? data : 0;
    }
    report.fees.ran = true;
  } else {
    report.fees.skipped = 'not_first_day';
  }

  /* 2. Reminders (reminder day, or force). */
  if (today !== reminderDate && !force) {
    report.reminders.skipped = 'not_reminder_day';
  } else {
    report.reminders.ran = true;
    const rows = await loadOutstandingThisMonth(admin, gym.id, year, month);
    const earlier = await loadEarlierDues(admin, gym.id, rows.map((row) => row.member_id), year, month);

    // A member has one row per month, but be safe if the same member appears twice.
    const planned: PlannedReminder[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const member = Array.isArray(row.members) ? (row.members[0] ?? null) : row.members;
      if (!member || seen.has(member.id)) continue;
      const balance = feeBalance(row);
      if (balance <= 0) continue;
      seen.add(member.id);

      const earlierDues = earlier.get(member.id) ?? 0;
      planned.push({
        member_id: member.id,
        phone: normalizePkPhone(member.whatsapp ?? member.phone),
        dedupe_key: `fee_reminder:${member.id}:${year}-${pad(month)}`,
        message: reminderMessage(member.name, gym.name, month, year, balance, earlierDues, dueDate),
        report: { member_id: member.id, name: member.name, balance, earlier_dues: earlierDues, notification: 'to_send' },
      });
    }
    report.reminders.candidates = planned.length;
    report.reminders.members = planned.map((item) => item.report);

    const existing = await loadExistingKeys(admin, gym.id, planned.map((item) => item.dedupe_key));
    for (const item of planned) {
      if (existing.has(item.dedupe_key)) {
        item.report.notification = 'already_sent';
        report.reminders.already_sent += 1;
        continue;
      }
      if (dryRun) continue;

      const missingNumber = item.phone === null;
      const { error: insertError } = await admin.from('notifications_log').insert({
        gym_id: gym.id,
        member_id: item.member_id,
        type: 'fee_reminder',
        channel: 'whatsapp',
        phone: item.phone,
        message: item.message,
        status: missingNumber ? 'failed' : 'queued',
        error: missingNumber ? 'No valid WhatsApp or phone number' : null,
        dedupe_key: item.dedupe_key,
      });
      if (insertError?.code === '23505') {
        // Another run saved it a moment ago.
        item.report.notification = 'already_sent';
        report.reminders.already_sent += 1;
      } else if (insertError || missingNumber) {
        item.report.notification = 'failed';
        report.reminders.failed += 1;
      } else {
        item.report.notification = 'queued';
        report.reminders.queued += 1;
      }
    }
  }

  /* 3. One summary row in the audit log (real runs that did something). */
  if (!dryRun && (report.fees.created > 0 || report.reminders.queued > 0 || report.reminders.failed > 0)) {
    const { error: auditError } = await admin.from('audit_logs').insert({
      gym_id: gym.id,
      user_id: null,
      actor: 'system',
      action: 'monthly_fees_cron_run',
      table_name: 'fees',
      record_id: null,
      old_value: null,
      new_value: {
        run_date: today,
        month,
        year,
        forced: force,
        fees_created: report.fees.created,
        reminders_queued: report.reminders.queued,
        reminders_failed: report.reminders.failed,
        reminders_already_sent: report.reminders.already_sent,
      },
    });
    // The fees and messages are already saved, so a failed summary row must not fail the whole job.
    if (auditError) report.error = `Summary could not be written to the audit log: ${auditError.message}`;
  }

  return report;
}

/* ------------------------------ Handler ------------------------------ */

async function handle(request: NextRequest): Promise<NextResponse> {
  const dryRun = isTruthyFlag(request.nextUrl.searchParams.get('dry_run'));
  const force = isTruthyFlag(request.nextUrl.searchParams.get('force'));

  let onlyGymId: string | null = null;
  if (!hasValidCronSecret(request)) {
    // Without the secret only a dry run is allowed, and only for a logged-in owner or admin (their own gym).
    if (!dryRun) return json(401, { error: 'Unauthorized' });
    const current = await getCurrentProfile();
    if (!current) return json(401, { error: 'Please log in again.' });
    if (current.role !== 'owner' && current.role !== 'admin') {
      return json(403, { error: 'You do not have permission to do this.' });
    }
    onlyGymId = current.gym_id;
  }

  let admin: GymoraSupabaseClient;
  try {
    admin = createAdminClient();
  } catch {
    return json(503, { error: 'Server is not configured.' });
  }

  let gymQuery = admin.from('gyms').select('id, name, timezone').order('name', { ascending: true });
  if (onlyGymId) gymQuery = gymQuery.eq('id', onlyGymId);
  const { data: gymData, error: gymError } = await gymQuery;
  if (gymError) return json(500, { error: 'Could not load the gyms.' });

  const reports: GymReport[] = [];
  for (const gym of (gymData ?? []) as GymRow[]) {
    try {
      reports.push(await processGym(admin, gym, dryRun, force));
    } catch (caught) {
      // One failing gym must not stop the others.
      const failed = emptyReport(gym, todayInZone(gym.timezone));
      failed.error = caught instanceof Error ? caught.message : 'Unexpected error';
      reports.push(failed);
    }
  }

  const totals = reports.reduce(
    (sum, item) => ({
      fees_created: sum.fees_created + item.fees.created,
      reminders_queued: sum.reminders_queued + item.reminders.queued,
      reminders_already_sent: sum.reminders_already_sent + item.reminders.already_sent,
      reminders_failed: sum.reminders_failed + item.reminders.failed,
      gyms_with_errors: sum.gyms_with_errors + (item.error ? 1 : 0),
    }),
    { fees_created: 0, reminders_queued: 0, reminders_already_sent: 0, reminders_failed: 0, gyms_with_errors: 0 },
  );

  return json(200, { ok: true, dry_run: dryRun, forced: force, ran_at: new Date().toISOString(), totals, gyms: reports });
}

/** Vercel cron calls with GET. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}
