import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_SETTINGS } from '@/constants/config';
import { daysUntilInactive, getInactivityStage, inactiveDays, type InactivitySettings } from '@/lib/attendance';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import { createAdminClient, getCurrentProfile } from '@/lib/supabase/server';
import { normalizePkPhone, todayKarachi } from '@/lib/utils';
import type { Member } from '@/types/member';

/*
 * Auto-inactive job
 *   GET or POST /api/cron/inactive-members            nightly run (Authorization: Bearer <CRON_SECRET>)
 *   GET or POST /api/cron/inactive-members?dry_run=1  preview only, nothing is changed or sent
 *
 * For every gym it:
 *   1. calls the database function mark_inactive_members (30 days without a visit -> inactive, data is kept),
 *   2. finds the members who are at day 20 (warning) or day 27 (final warning),
 *   3. writes one message per member to notifications_log: warning, final warning, or "membership inactive" notice,
 *   4. writes a summary row to audit_logs (the function itself logs every member it makes inactive).
 *
 * Messages are saved with status "queued" and are written in English. lib/whatsapp.ts sends or opens them; staff can also send
 * reminders from the at-risk page. Every message has a dedupe_key, so running the job twice never messages anyone twice.
 * The dry run also works for a logged-in owner or admin (no secret needed) and only for their own gym.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/* ------------------------------ Types ------------------------------ */

const MEMBER_COLUMNS = 'id, gym_id, roll_no, type, name, phone, whatsapp, join_date, expiry_date, status, last_attendance_date, auto_inactive_exempt';

type CronMember = Pick<
  Member,
  | 'id'
  | 'gym_id'
  | 'roll_no'
  | 'type'
  | 'name'
  | 'phone'
  | 'whatsapp'
  | 'join_date'
  | 'expiry_date'
  | 'status'
  | 'last_attendance_date'
  | 'auto_inactive_exempt'
>;

/** One row returned by the database function mark_inactive_members. */
interface InactiveCandidate {
  member_id: string;
  roll_no: string;
  name: string;
  type: Member['type'];
  phone: string | null;
  last_attendance_date: string | null;
  days_absent: number;
  applied: boolean;
}

interface GymRow {
  id: string;
  name: string;
  timezone: string | null;
}

type ResolvedSettings = Required<InactivitySettings>;
type MessageStage = 'warning' | 'final_warning' | 'inactive';
type MessageType = 'inactive_warning' | 'inactive_final_warning' | 'inactive_notice';
/** to_send: dry run, not sent yet. queued / failed: written by this run. already_sent: an earlier message exists. */
type NotificationResult = 'to_send' | 'queued' | 'failed' | 'already_sent';

interface MemberReport {
  member_id: string;
  roll_no: string;
  name: string;
  type: Member['type'];
  days_absent: number;
  days_left: number;
  stage: MessageStage;
  notification: NotificationResult;
}

interface GymReport {
  gym_id: string;
  gym_name: string;
  skipped: string | null;
  error: string | null;
  /** Members who became inactive (or would become inactive in a dry run). */
  inactive: MemberReport[];
  /** Members at day 20 or later who are still active. */
  at_risk: MemberReport[];
  notifications: { queued: number; already_sent: number; failed: number };
}

interface PlannedMessage {
  member_id: string;
  report: MemberReport;
  phone: string | null;
  type: MessageType;
  dedupe_key: string;
  message: string;
}

/* ------------------------------ Constants ------------------------------ */

const PAGE = 1000;
const MAX_MEMBERS = 20_000;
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

function readBoolean(source: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = source[key];
  return typeof value === 'boolean' ? value : fallback;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

function isTruthyFlag(value: string | null): boolean {
  return value === '1' || value === 'true';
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

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/* ------------------------------ Messages (English only) ------------------------------ */

function warningMessage(name: string, gymName: string, absent: number, left: number, final: boolean): string {
  if (final) {
    return `Assalam o Alaikum ${name}, final reminder: you have not visited ${gymName} for ${plural(absent, 'day')}. Only ${plural(left, 'day')} are left before your membership becomes inactive. Please contact us soon.`;
  }
  return `Assalam o Alaikum ${name}, we have not seen you at ${gymName} for ${plural(absent, 'day')}. Please visit soon to keep your membership active. If there is no visit in the next ${plural(left, 'day')}, your membership will become inactive. Thank you.`;
}

function inactiveNotice(name: string, gymName: string, absent: number): string {
  return `Assalam o Alaikum ${name}, you have not visited ${gymName} for ${plural(absent, 'day')}, so your membership is now inactive. Your roll number and history are safe. Please contact the reception to reactivate it.`;
}

/* ------------------------------ Database reads ------------------------------ */

/** Rule settings of a gym: the database function merges the gym's row with the defaults. */
async function loadSettings(admin: GymoraSupabaseClient, gymId: string): Promise<ResolvedSettings> {
  const { data, error } = await admin.rpc('gym_settings_json', { p_gym_id: gymId });
  if (error) throw new Error(`Could not read the settings: ${error.message}`);
  const raw: Record<string, unknown> = isRecord(data) ? data : {};
  return {
    auto_inactive_enabled: readBoolean(raw, 'auto_inactive_enabled', DEFAULT_SETTINGS.auto_inactive_enabled),
    inactive_after_days: readNumber(raw, 'inactive_after_days', DEFAULT_SETTINGS.inactive_after_days),
    inactive_warning_days: readNumber(raw, 'inactive_warning_days', DEFAULT_SETTINGS.inactive_warning_days),
    inactive_final_warning_days: readNumber(raw, 'inactive_final_warning_days', DEFAULT_SETTINGS.inactive_final_warning_days),
    apply_to_gym: readBoolean(raw, 'apply_to_gym', DEFAULT_SETTINGS.apply_to_gym),
    apply_to_karate: readBoolean(raw, 'apply_to_karate', DEFAULT_SETTINGS.apply_to_karate),
    exempt_paid_members: readBoolean(raw, 'exempt_paid_members', DEFAULT_SETTINGS.exempt_paid_members),
  };
}

function toCandidates(data: unknown): InactiveCandidate[] {
  if (!Array.isArray(data)) return [];
  const candidates: InactiveCandidate[] = [];
  for (const entry of data) {
    if (!isRecord(entry)) continue;
    if (typeof entry.member_id !== 'string' || typeof entry.name !== 'string' || typeof entry.roll_no !== 'string') continue;
    candidates.push({
      member_id: entry.member_id,
      roll_no: entry.roll_no,
      name: entry.name,
      type: entry.type === 'karate' ? 'karate' : 'gym',
      phone: typeof entry.phone === 'string' ? entry.phone : null,
      last_attendance_date: typeof entry.last_attendance_date === 'string' ? entry.last_attendance_date : null,
      days_absent: typeof entry.days_absent === 'number' ? entry.days_absent : 0,
      applied: entry.applied === true,
    });
  }
  return candidates;
}

/** WhatsApp numbers of the members who just became inactive (the database function only returns the phone). */
async function loadWhatsappNumbers(admin: GymoraSupabaseClient, gymId: string, ids: readonly string[]): Promise<Map<string, string | null>> {
  const numbers = new Map<string, string | null>();
  for (const part of chunk(ids, ID_CHUNK)) {
    const { data, error } = await admin.from('members').select('id, whatsapp').eq('gym_id', gymId).in('id', part);
    if (error) throw new Error(`Could not read member numbers: ${error.message}`);
    for (const row of (data ?? []) as Array<{ id: string; whatsapp: string | null }>) numbers.set(row.id, row.whatsapp);
  }
  return numbers;
}

interface AtRiskMember {
  member: CronMember;
  stage: 'warning' | 'final_warning';
  absent: number;
  daysLeft: number;
}

/** Active members at day 20 or later who the rule has not made inactive (grace period and exemptions respected). */
async function loadAtRisk(
  admin: GymoraSupabaseClient,
  gymId: string,
  settings: ResolvedSettings,
  today: string,
  skipIds: ReadonlySet<string>,
): Promise<AtRiskMember[]> {
  const cut = shiftDay(today, -settings.inactive_warning_days);
  const members: CronMember[] = [];

  for (let from = 0; from < MAX_MEMBERS; from += PAGE) {
    const { data, error } = await admin
      .from('members')
      .select(MEMBER_COLUMNS)
      .eq('gym_id', gymId)
      .eq('status', 'active')
      .eq('auto_inactive_exempt', false)
      .or(`last_attendance_date.lte.${cut},and(last_attendance_date.is.null,join_date.lte.${cut})`)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read members: ${error.message}`);
    const part = (data ?? []) as unknown as CronMember[];
    members.push(...part);
    if (part.length < PAGE) break;
  }

  const candidates = members.filter((member) => !skipIds.has(member.id));

  // Latest payment per member: paying less than "inactive_after_days" ago is a grace period.
  const lastPaid = new Map<string, string>();
  for (const part of chunk(candidates.map((member) => member.id), ID_CHUNK)) {
    const { data, error } = await admin
      .from('fees')
      .select('member_id, paid_date')
      .eq('gym_id', gymId)
      .in('member_id', part)
      .in('status', ['paid', 'partial'])
      .not('paid_date', 'is', null);
    if (error) throw new Error(`Could not read fees: ${error.message}`);
    for (const fee of (data ?? []) as Array<{ member_id: string; paid_date: string | null }>) {
      if (!fee.paid_date) continue;
      const known = lastPaid.get(fee.member_id);
      if (!known || fee.paid_date > known) lastPaid.set(fee.member_id, fee.paid_date);
    }
  }

  const result: AtRiskMember[] = [];
  for (const member of candidates) {
    const stage = getInactivityStage(member, settings, { today, lastPaidDate: lastPaid.get(member.id) ?? null });
    if (stage !== 'warning' && stage !== 'final_warning') continue;
    result.push({
      member,
      stage,
      absent: inactiveDays(member, today),
      daysLeft: daysUntilInactive(member, settings, today),
    });
  }
  return result.sort((a, b) => b.absent - a.absent || a.member.roll_no.localeCompare(b.member.roll_no));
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

function emptyReport(gym: GymRow): GymReport {
  return {
    gym_id: gym.id,
    gym_name: gym.name,
    skipped: null,
    error: null,
    inactive: [],
    at_risk: [],
    notifications: { queued: 0, already_sent: 0, failed: 0 },
  };
}

async function processGym(admin: GymoraSupabaseClient, gym: GymRow, dryRun: boolean): Promise<GymReport> {
  const report = emptyReport(gym);
  const settings = await loadSettings(admin, gym.id);

  if (!settings.auto_inactive_enabled) {
    report.skipped = 'auto_inactive_disabled';
    return report;
  }

  const today = todayInZone(gym.timezone);

  /* 1. The rule itself. In a dry run the function only lists who would be affected. */
  const { data: ruleData, error: ruleError } = await admin.rpc('mark_inactive_members', {
    p_gym_id: gym.id,
    p_dry_run: dryRun,
  });
  if (ruleError) throw new Error(`mark_inactive_members failed: ${ruleError.message}`);
  const candidates = toCandidates(ruleData);

  /* 2. Members at day 20 / day 27 who stay active. */
  const atRisk = await loadAtRisk(admin, gym.id, settings, today, new Set(candidates.map((entry) => entry.member_id)));

  /* 3. Plan one message per member. */
  const whatsappNumbers = await loadWhatsappNumbers(admin, gym.id, candidates.map((entry) => entry.member_id));
  const planned: PlannedMessage[] = [];

  for (const entry of candidates) {
    const memberReport: MemberReport = {
      member_id: entry.member_id,
      roll_no: entry.roll_no,
      name: entry.name,
      type: entry.type,
      days_absent: entry.days_absent,
      days_left: 0,
      stage: 'inactive',
      notification: 'to_send',
    };
    report.inactive.push(memberReport);
    // In a real run only the members who really became inactive get the notice.
    if (!dryRun && !entry.applied) continue;
    planned.push({
      member_id: entry.member_id,
      report: memberReport,
      phone: normalizePkPhone(whatsappNumbers.get(entry.member_id) ?? entry.phone),
      type: 'inactive_notice',
      dedupe_key: `inactive_notice:${entry.member_id}:${today}`,
      message: inactiveNotice(entry.name, gym.name, entry.days_absent),
    });
  }

  for (const entry of atRisk) {
    const final = entry.stage === 'final_warning';
    const type: MessageType = final ? 'inactive_final_warning' : 'inactive_warning';
    const anchor = entry.member.last_attendance_date ?? entry.member.join_date;
    const memberReport: MemberReport = {
      member_id: entry.member.id,
      roll_no: entry.member.roll_no,
      name: entry.member.name,
      type: entry.member.type,
      days_absent: entry.absent,
      days_left: entry.daysLeft,
      stage: entry.stage,
      notification: 'to_send',
    };
    report.at_risk.push(memberReport);
    planned.push({
      member_id: entry.member.id,
      report: memberReport,
      phone: normalizePkPhone(entry.member.whatsapp ?? entry.member.phone),
      type,
      dedupe_key: `${type}:${entry.member.id}:${anchor}`,
      message: warningMessage(entry.member.name, gym.name, entry.absent, entry.daysLeft, final),
    });
  }

  /* 4. Skip messages that already exist, then save the rest (real run only). */
  const existing = await loadExistingKeys(admin, gym.id, planned.map((item) => item.dedupe_key));

  for (const item of planned) {
    if (existing.has(item.dedupe_key)) {
      item.report.notification = 'already_sent';
      report.notifications.already_sent += 1;
      continue;
    }
    if (dryRun) continue;

    const missingNumber = item.phone === null;
    const { error: insertError } = await admin.from('notifications_log').insert({
      gym_id: gym.id,
      member_id: item.member_id,
      type: item.type,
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
      report.notifications.already_sent += 1;
    } else if (insertError || missingNumber) {
      item.report.notification = 'failed';
      report.notifications.failed += 1;
    } else {
      item.report.notification = 'queued';
      report.notifications.queued += 1;
    }
  }

  /* 5. One summary row in the audit log. The function already logged every member it made inactive. */
  if (!dryRun && (candidates.some((entry) => entry.applied) || report.notifications.queued > 0 || report.notifications.failed > 0)) {
    const { error: auditError } = await admin.from('audit_logs').insert({
      gym_id: gym.id,
      user_id: null,
      actor: 'system',
      action: 'inactive_cron_run',
      table_name: 'members',
      record_id: null,
      old_value: null,
      new_value: {
        run_date: today,
        made_inactive: candidates.filter((entry) => entry.applied).length,
        warnings_found: atRisk.filter((entry) => entry.stage === 'warning').length,
        final_warnings_found: atRisk.filter((entry) => entry.stage === 'final_warning').length,
        messages_queued: report.notifications.queued,
        messages_failed: report.notifications.failed,
      },
    });
    // The members are already updated, so a failed summary row must not fail the whole job.
    if (auditError) report.error = `Summary could not be written to the audit log: ${auditError.message}`;
  }

  return report;
}

/* ------------------------------ Handler ------------------------------ */

async function handle(request: NextRequest): Promise<NextResponse> {
  const dryRun = isTruthyFlag(request.nextUrl.searchParams.get('dry_run'));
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
      reports.push(await processGym(admin, gym, dryRun));
    } catch (caught) {
      // One failing gym must not stop the others.
      const failed = emptyReport(gym);
      failed.error = caught instanceof Error ? caught.message : 'Unexpected error';
      reports.push(failed);
    }
  }

  const totals = reports.reduce(
    (sum, item) => ({
      inactive: sum.inactive + item.inactive.length,
      at_risk: sum.at_risk + item.at_risk.length,
      queued: sum.queued + item.notifications.queued,
      already_sent: sum.already_sent + item.notifications.already_sent,
      failed: sum.failed + item.notifications.failed,
      gyms_with_errors: sum.gyms_with_errors + (item.error ? 1 : 0),
    }),
    { inactive: 0, at_risk: 0, queued: 0, already_sent: 0, failed: 0, gyms_with_errors: 0 },
  );

  return json(200, { ok: true, dry_run: dryRun, ran_at: new Date().toISOString(), totals, gyms: reports });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}
