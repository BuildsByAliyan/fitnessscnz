import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { DEFAULT_SETTINGS } from '@/constants/config';
import { daysUntilInactive, getInactivityStage, inactiveDays, type InactivitySettings } from '@/lib/attendance';
import { dueMonths, outstandingAmount } from '@/lib/fees';
import { parseRollNo } from '@/lib/rollNumber';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import { createClient, getCurrentProfile, type CurrentProfile } from '@/lib/supabase/server';
import { daysBetween, todayKarachi } from '@/lib/utils';
import {
  BULK_TEMPLATES,
  MAX_BULK_RECIPIENTS,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_STATUSES,
  NOTIFICATION_TYPES,
  dispatchNotification,
  markNotificationsSent,
  memberWhatsappNumber,
  monthYearLabel,
  renderMessage,
  resolveWhatsappConfig,
  type DispatchOutcome,
  type NotificationLogItem,
  type NotificationLogPage,
  type NotificationPreview,
  type NotificationSendResult,
  type NotificationType,
  type PreviewRecipient,
  type SendItem,
  type SkippedMember,
  type TemplateContext,
  type WhatsappConfig,
} from '@/lib/whatsapp';
import type { FeeRow } from '@/types/fee';
import type { Member, UserRole } from '@/types/member';

/*
 * Notifications API (owner and admin only)
 *   POST  /api/notifications   { action: "preview" | "send", audience, template, ... }   (English messages only)
 *         preview  works out who would get the message and shows each text. Nothing is saved or sent.
 *         send     does the same, then sends (API mode) or prepares wa.me links (link mode) and writes every message to
 *                  notifications_log. The same campaign_id never messages a member twice.
 *   GET   /api/notifications   ?page=&page_size=&status=&type=&q=   the message log, newest first, with status counts
 *   PATCH /api/notifications   { ids }   marks queued messages as sent (staff opened the WhatsApp link)
 *
 * Audiences: all (active members), fees_due, expiring (next N days), at_risk (day 20 or later, same rule as the nightly
 * job), birthday (today), members (roll numbers typed by the user). Each can be narrowed to Gym or Karate.
 * A request reaches at most MAX_BULK_RECIPIENTS members. Sending is done in small batches.
 * The logged-in user's own session is used, so Row Level Security keeps every query inside the gym.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/* ------------------------------ Constants ------------------------------ */

const STAFF_ROLES: readonly UserRole[] = ['owner', 'admin'];
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, phone, whatsapp, dob, photo_url, join_date, expiry_date, status, last_attendance_date, auto_inactive_exempt';
const FEE_COLUMNS = 'id, gym_id, member_id, month, year, amount, discount, paid_amount, status, paid_date';
const LOG_SELECT =
  'id, member_id, type, channel, phone, message, status, error, sent_at, member:members(name, roll_no, photo_url)';

const PAGE = 1000;
const MAX_SCAN_ROWS = 20_000;
const ID_CHUNK = 100;
/** Messages handled at the same time. API mode is gentler on WhatsApp than link mode. */
const API_BATCH = 8;
const LINK_BATCH = 25;
const MAX_SKIPPED_SHOWN = 50;

const SEND_LIMIT = { max: 8, windowMs: 60_000 };
const PREVIEW_LIMIT = { max: 40, windowMs: 60_000 };

type MemberRow = Pick<
  Member,
  | 'id'
  | 'gym_id'
  | 'roll_no'
  | 'type'
  | 'name'
  | 'phone'
  | 'whatsapp'
  | 'dob'
  | 'photo_url'
  | 'join_date'
  | 'expiry_date'
  | 'status'
  | 'last_attendance_date'
  | 'auto_inactive_exempt'
>;

type DueFeeRow = Pick<FeeRow, 'id' | 'gym_id' | 'member_id' | 'month' | 'year' | 'amount' | 'discount' | 'paid_amount' | 'status' | 'paid_date'>;

type RuleSettings = Required<InactivitySettings>;

/* ------------------------------ Request validation ------------------------------ */

const bodySchema = z
  .object({
    action: z.enum(['preview', 'send']),
    audience: z.enum(NOTIFICATION_AUDIENCES),
    template: z.enum(BULK_TEMPLATES),
    member_type: z.enum(['all', 'gym', 'karate']).default('all'),
    expiring_days: z.number().int().min(1).max(60).default(7),
    roll_numbers: z.array(z.string().trim().max(24)).max(100).default([]),
    // eslint-disable-next-line no-control-regex -- strips control characters, tab and new line stay allowed
    text: z.string().trim().max(1000).regex(/^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/, 'The text has characters that cannot be sent.').optional(),
    campaign_id: z.guid().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.template === 'announcement' && (value.text ?? '').length < 3) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'Write the announcement text.' });
    }
    if (value.audience === 'members' && value.roll_numbers.filter((roll) => roll.trim() !== '').length === 0) {
      ctx.addIssue({ code: 'custom', path: ['roll_numbers'], message: 'Enter at least one roll number.' });
    }
  });

type BulkRequest = z.infer<typeof bodySchema>;

const logQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  page_size: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(NOTIFICATION_STATUSES).optional(),
  type: z.enum(NOTIFICATION_TYPES).optional(),
  q: z.string().trim().max(60).optional(),
});

const patchSchema = z.object({
  ids: z.array(z.guid()).min(1, 'Choose at least one message').max(200),
});

/* ------------------------------ Response helpers ------------------------------ */

function json(status: number, body: unknown): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function fail(status: number, error: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ error }, { status, headers: { ...NO_STORE, ...headers } });
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Please check the form and try again.';
}

async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

type AuthResult = { ok: true; current: CurrentProfile } | { ok: false; response: NextResponse };

async function requireStaff(): Promise<AuthResult> {
  const current = await getCurrentProfile();
  if (!current) return { ok: false, response: fail(401, 'Please log in again.') };
  if (!STAFF_ROLES.includes(current.role)) {
    return { ok: false, response: fail(403, 'You do not have permission to send notifications.') };
  }
  return { ok: true, current };
}

/* ------------------------------ Rate limit ------------------------------ */

/*
 * Sliding window per user, kept in memory. On a serverless host each instance counts for itself, so this is a safety net
 * against a stuck button or a script. Duplicate protection comes from the campaign_id and the database.
 */
const callTimes = new Map<string, number[]>();

/** Returns 0 when the call may go ahead, otherwise the seconds to wait. */
function checkRate(key: string, limit: { max: number; windowMs: number }, now: number): number {
  const start = now - limit.windowMs;
  const recent = (callTimes.get(key) ?? []).filter((time) => time > start);
  if (recent.length >= limit.max) {
    callTimes.set(key, recent);
    return Math.max(1, Math.ceil(((recent[0] ?? now) + limit.windowMs - now) / 1000));
  }
  recent.push(now);
  callTimes.set(key, recent);

  if (callTimes.size > 500) {
    for (const [name, times] of callTimes) {
      if ((times[times.length - 1] ?? 0) <= start) callTimes.delete(name);
    }
  }
  return 0;
}

/* ------------------------------ Small helpers ------------------------------ */

function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + delta)).toISOString().slice(0, 10);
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

/** Removes characters that have a meaning inside a PostgREST filter expression. */
function sanitizeSearch(raw: string): string {
  return raw.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

type PageResult = { data: unknown[] | null; error: { message: string } | null };

/** Reads every page of a query (the database returns at most 1000 rows per request). */
async function fetchPages<T>(run: (from: number, to: number) => PromiseLike<PageResult>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_SCAN_ROWS; from += PAGE) {
    const { data, error } = await run(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const part = (data ?? []) as T[];
    rows.push(...part);
    if (part.length < PAGE) break;
  }
  return rows;
}

/* ------------------------------ Database reads ------------------------------ */

interface GymInfo {
  name: string;
  settings: RuleSettings;
  whatsappMode: string | null;
}

async function loadGymInfo(supabase: GymoraSupabaseClient, gymId: string): Promise<GymInfo> {
  const [gymResult, settingsResult] = await Promise.all([
    supabase.from('gyms').select('name').eq('id', gymId).maybeSingle(),
    supabase.rpc('gym_settings_json', { p_gym_id: gymId }),
  ]);

  const name = (gymResult.data as { name?: string } | null)?.name ?? 'the gym';
  const raw: Record<string, unknown> = isRecord(settingsResult.data) ? settingsResult.data : {};
  const mode = typeof raw.whatsapp_mode === 'string' ? raw.whatsapp_mode : null;

  return {
    name,
    whatsappMode: mode,
    settings: {
      auto_inactive_enabled: readBoolean(raw, 'auto_inactive_enabled', DEFAULT_SETTINGS.auto_inactive_enabled),
      inactive_after_days: readNumber(raw, 'inactive_after_days', DEFAULT_SETTINGS.inactive_after_days),
      inactive_warning_days: readNumber(raw, 'inactive_warning_days', DEFAULT_SETTINGS.inactive_warning_days),
      inactive_final_warning_days: readNumber(raw, 'inactive_final_warning_days', DEFAULT_SETTINGS.inactive_final_warning_days),
      apply_to_gym: readBoolean(raw, 'apply_to_gym', DEFAULT_SETTINGS.apply_to_gym),
      apply_to_karate: readBoolean(raw, 'apply_to_karate', DEFAULT_SETTINGS.apply_to_karate),
      exempt_paid_members: readBoolean(raw, 'exempt_paid_members', DEFAULT_SETTINGS.exempt_paid_members),
    },
  };
}

async function loadMembersByIds(supabase: GymoraSupabaseClient, gymId: string, ids: readonly string[]): Promise<MemberRow[]> {
  const rows: MemberRow[] = [];
  for (const part of chunk(ids, ID_CHUNK)) {
    const { data, error } = await supabase.from('members').select(MEMBER_COLUMNS).eq('gym_id', gymId).in('id', part);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as unknown as MemberRow[]));
  }
  return rows;
}

/** Unpaid and partly paid fee rows up to this year. Rows of months that have not started are removed by dueMonths. */
async function loadOpenFees(supabase: GymoraSupabaseClient, gymId: string, year: number, memberIds?: readonly string[]): Promise<DueFeeRow[]> {
  if (memberIds) {
    const rows: DueFeeRow[] = [];
    for (const part of chunk(memberIds, ID_CHUNK)) {
      const found = await fetchPages<DueFeeRow>((from, to) =>
        supabase
          .from('fees')
          .select(FEE_COLUMNS)
          .eq('gym_id', gymId)
          .in('member_id', part)
          .in('status', ['unpaid', 'partial'])
          .lte('year', year)
          .order('id', { ascending: true })
          .range(from, to),
      );
      rows.push(...found);
    }
    return rows;
  }

  return fetchPages<DueFeeRow>((from, to) =>
    supabase
      .from('fees')
      .select(FEE_COLUMNS)
      .eq('gym_id', gymId)
      .in('status', ['unpaid', 'partial'])
      .lte('year', year)
      .order('id', { ascending: true })
      .range(from, to),
  );
}

function groupDueFees(rows: readonly DueFeeRow[], today: string): Map<string, FeeRow[]> {
  const byMember = new Map<string, FeeRow[]>();
  for (const row of rows as unknown as FeeRow[]) {
    const list = byMember.get(row.member_id) ?? [];
    list.push(row);
    byMember.set(row.member_id, list);
  }
  const due = new Map<string, FeeRow[]>();
  for (const [memberId, list] of byMember) {
    const months = dueMonths(list, today);
    if (months.length > 0) due.set(memberId, months);
  }
  return due;
}

/** Latest payment date per member. A recent payment is a grace period in the inactivity rule. */
async function loadLastPaid(supabase: GymoraSupabaseClient, gymId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const lastPaid = new Map<string, string>();
  for (const part of chunk(ids, ID_CHUNK)) {
    const { data, error } = await supabase
      .from('fees')
      .select('member_id, paid_date')
      .eq('gym_id', gymId)
      .in('member_id', part)
      .in('status', ['paid', 'partial'])
      .not('paid_date', 'is', null);
    if (error) throw new Error(error.message);
    for (const fee of (data ?? []) as Array<{ member_id: string; paid_date: string | null }>) {
      if (!fee.paid_date) continue;
      const known = lastPaid.get(fee.member_id);
      if (!known || fee.paid_date > known) lastPaid.set(fee.member_id, fee.paid_date);
    }
  }
  return lastPaid;
}

/* ------------------------------ Audience ------------------------------ */

interface AudienceDeps {
  supabase: GymoraSupabaseClient;
  gymId: string;
  today: string;
  settings: RuleSettings;
}

interface ResolvedAudience {
  members: MemberRow[];
  unmatched: string[];
  /** Due fee rows per member, when the audience was found through them. */
  dueFees: Map<string, FeeRow[]> | null;
  /** Latest payment per member, when the audience needed it. */
  lastPaid: Map<string, string> | null;
}

function byRollNo(a: MemberRow, b: MemberRow): number {
  return a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true });
}

function matchesType(member: MemberRow, memberType: BulkRequest['member_type']): boolean {
  return memberType === 'all' || member.type === memberType;
}

async function resolveAudience(deps: AudienceDeps, input: BulkRequest): Promise<ResolvedAudience> {
  const { supabase, gymId, today, settings } = deps;
  const base: ResolvedAudience = { members: [], unmatched: [], dueFees: null, lastPaid: null };

  switch (input.audience) {
    case 'all': {
      const members = await fetchPages<MemberRow>((from, to) => {
        let query = supabase.from('members').select(MEMBER_COLUMNS).eq('gym_id', gymId).eq('status', 'active');
        if (input.member_type !== 'all') query = query.eq('type', input.member_type);
        return query.order('id', { ascending: true }).range(from, to);
      });
      return { ...base, members: members.sort(byRollNo) };
    }

    case 'members': {
      const wanted = new Map<string, string>();
      const unmatched: string[] = [];
      for (const raw of input.roll_numbers) {
        const text = raw.trim();
        if (text === '') continue;
        const parsed = parseRollNo(text);
        if (parsed) wanted.set(parsed.rollNo, text);
        else unmatched.push(text);
      }

      const found: MemberRow[] = [];
      for (const part of chunk([...wanted.keys()], ID_CHUNK)) {
        const { data, error } = await supabase.from('members').select(MEMBER_COLUMNS).eq('gym_id', gymId).in('roll_no', part);
        if (error) throw new Error(error.message);
        found.push(...((data ?? []) as unknown as MemberRow[]));
      }
      const foundRolls = new Set(found.map((member) => member.roll_no));
      for (const [rollNo, text] of wanted) if (!foundRolls.has(rollNo)) unmatched.push(text);

      return { ...base, members: found.filter((member) => matchesType(member, input.member_type)).sort(byRollNo), unmatched };
    }

    case 'birthday': {
      const monthDay = today.slice(5);
      const members = await fetchPages<MemberRow>((from, to) => {
        let query = supabase.from('members').select(MEMBER_COLUMNS).eq('gym_id', gymId).eq('status', 'active').not('dob', 'is', null);
        if (input.member_type !== 'all') query = query.eq('type', input.member_type);
        return query.order('id', { ascending: true }).range(from, to);
      });
      return { ...base, members: members.filter((member) => member.dob?.slice(5) === monthDay).sort(byRollNo) };
    }

    case 'expiring': {
      const end = shiftDay(today, input.expiring_days);
      const members = await fetchPages<MemberRow>((from, to) => {
        let query = supabase
          .from('members')
          .select(MEMBER_COLUMNS)
          .eq('gym_id', gymId)
          .eq('status', 'active')
          .gte('expiry_date', today)
          .lte('expiry_date', end);
        if (input.member_type !== 'all') query = query.eq('type', input.member_type);
        return query.order('id', { ascending: true }).range(from, to);
      });
      return { ...base, members: members.sort(byRollNo) };
    }

    case 'fees_due': {
      const year = Number(today.slice(0, 4));
      const openFees = await loadOpenFees(supabase, gymId, year);
      const dueFees = groupDueFees(openFees, today);
      const members = await loadMembersByIds(supabase, gymId, [...dueFees.keys()]);
      const wanted = members.filter((member) => member.status === 'active' && matchesType(member, input.member_type));
      return { ...base, members: wanted.sort(byRollNo), dueFees };
    }

    case 'at_risk': {
      const cut = shiftDay(today, -settings.inactive_warning_days);
      const candidates = await fetchPages<MemberRow>((from, to) => {
        let query = supabase
          .from('members')
          .select(MEMBER_COLUMNS)
          .eq('gym_id', gymId)
          .eq('status', 'active')
          .or(`last_attendance_date.lte.${cut},and(last_attendance_date.is.null,join_date.lte.${cut})`);
        if (input.member_type !== 'all') query = query.eq('type', input.member_type);
        return query.order('id', { ascending: true }).range(from, to);
      });
      const lastPaid = await loadLastPaid(supabase, gymId, candidates.map((member) => member.id));
      const atRisk = candidates.filter((member) => {
        const stage = getInactivityStage(member, settings, { today, lastPaidDate: lastPaid.get(member.id) ?? null });
        return stage === 'warning' || stage === 'final_warning';
      });
      return { ...base, members: atRisk.sort(byRollNo), lastPaid };
    }
  }
}

/* ------------------------------ Messages ------------------------------ */

interface PlannedMessage {
  member: MemberRow;
  type: NotificationType;
  message: string;
  dedupeKey: string;
}

interface Plan {
  messages: PlannedMessage[];
  skipped: SkippedMember[];
  skippedCount: number;
}

function monthsLabel(rows: readonly FeeRow[]): string {
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return '';
  if (rows.length === 1) return monthYearLabel(first.month, first.year);
  return `${rows.length} months (${monthYearLabel(first.month, first.year)} to ${monthYearLabel(last.month, last.year)})`;
}

/** Works out the text for every member. Members the template does not fit are skipped with a reason. */
async function planMessages(
  deps: AudienceDeps,
  input: BulkRequest,
  resolved: ResolvedAudience,
  gymName: string,
  campaignId: string,
): Promise<Plan> {
  const { supabase, gymId, today, settings } = deps;
  const ids = resolved.members.map((member) => member.id);

  const dueFees =
    input.template === 'fee_due'
      ? (resolved.dueFees ?? groupDueFees(await loadOpenFees(supabase, gymId, Number(today.slice(0, 4)), ids), today))
      : null;
  const lastPaid = input.template === 'inactive_warning' ? (resolved.lastPaid ?? (await loadLastPaid(supabase, gymId, ids))) : null;

  const messages: PlannedMessage[] = [];
  const skipped: SkippedMember[] = [];
  let skippedCount = 0;

  const skip = (member: MemberRow, reason: string): void => {
    skippedCount += 1;
    if (skipped.length < MAX_SKIPPED_SHOWN) skipped.push({ roll_no: member.roll_no, name: member.name, reason });
  };

  for (const member of resolved.members) {
    const context: TemplateContext = { name: member.name, gymName, rollNo: member.roll_no, expiryDate: member.expiry_date };
    let type: NotificationType = input.template;
    let dedupeKey = `${type}:${campaignId}:${member.id}`;

    switch (input.template) {
      case 'announcement':
        context.text = input.text ?? '';
        break;

      case 'fee_due': {
        const rows = dueFees?.get(member.id) ?? [];
        if (rows.length === 0) {
          skip(member, 'No pending fees');
          continue;
        }
        context.amount = outstandingAmount(rows, today);
        context.monthsLabel = monthsLabel(rows);
        break;
      }

      case 'expiry_reminder': {
        if (!member.expiry_date) {
          skip(member, 'No expiry date');
          continue;
        }
        context.daysLeft = daysBetween(today, member.expiry_date);
        break;
      }

      case 'inactive_warning': {
        const stage = getInactivityStage(member, settings, { today, lastPaidDate: lastPaid?.get(member.id) ?? null });
        if (stage !== 'warning' && stage !== 'final_warning') {
          skip(member, 'Not at risk right now');
          continue;
        }
        type = stage === 'warning' ? 'inactive_warning' : 'inactive_final_warning';
        context.absentDays = inactiveDays(member, today);
        context.daysLeft = daysUntilInactive(member, settings, today);
        // Same key as the nightly job and the at-risk page, so one absence never gets two reminders.
        dedupeKey = `${type}:${member.id}:${member.last_attendance_date ?? member.join_date}`;
        break;
      }

      case 'birthday':
      case 'welcome':
        break;
    }

    messages.push({ member, type, message: renderMessage(type, context), dedupeKey });
  }

  return { messages, skipped, skippedCount };
}

/* ------------------------------ Preview and send ------------------------------ */

function toPreviewRecipient(item: PlannedMessage): PreviewRecipient {
  return {
    member_id: item.member.id,
    roll_no: item.member.roll_no,
    name: item.member.name,
    member_type: item.member.type,
    photo_url: item.member.photo_url,
    phone: memberWhatsappNumber(item.member),
    notification_type: item.type,
    message: item.message,
  };
}

async function inBatches<T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (const part of chunk(items, size)) {
    results.push(...(await Promise.all(part.map(run))));
  }
  return results;
}

function toSendItem(item: PlannedMessage, outcome: DispatchOutcome): SendItem {
  return {
    member_id: item.member.id,
    roll_no: item.member.roll_no,
    name: item.member.name,
    photo_url: item.member.photo_url,
    phone: outcome.phone,
    status: outcome.status,
    link: outcome.link,
    error: outcome.error,
    log_id: outcome.logId,
  };
}

async function handleBulk(current: CurrentProfile, input: BulkRequest): Promise<NextResponse> {
  const supabase = await createClient();
  const gymId = current.gym_id;
  const today = todayKarachi();

  const info = await loadGymInfo(supabase, gymId);
  const config: WhatsappConfig = resolveWhatsappConfig(info.whatsappMode);
  const deps: AudienceDeps = { supabase, gymId, today, settings: info.settings };
  const campaignId = input.campaign_id ?? crypto.randomUUID();

  const resolved = await resolveAudience(deps, input);
  const plan = await planMessages(deps, input, resolved, info.name, campaignId);
  const total = plan.messages.length;
  const overLimit = total > MAX_BULK_RECIPIENTS;

  if (input.action === 'preview') {
    const recipients = plan.messages.slice(0, MAX_BULK_RECIPIENTS).map(toPreviewRecipient);
    const withNumber = plan.messages.filter((item) => memberWhatsappNumber(item.member) !== null).length;
    const preview: NotificationPreview = {
      ok: true,
      action: 'preview',
      total_matching: total,
      with_number: withNumber,
      without_number: total - withNumber,
      skipped_count: plan.skippedCount,
      skipped: plan.skipped,
      unmatched: resolved.unmatched,
      over_limit: overLimit,
      limit: MAX_BULK_RECIPIENTS,
      mode: config.mode,
      api_ready: config.apiReady,
      recipients,
    };
    return json(200, preview);
  }

  if (total === 0) return fail(422, 'No members match this audience, so nothing was sent.');
  if (overLimit) {
    return fail(422, `This audience has ${total} members. One request can reach ${MAX_BULK_RECIPIENTS}. Narrow it down (for example Gym or Karate only).`);
  }

  const items = await inBatches(plan.messages, config.mode === 'api' ? API_BATCH : LINK_BATCH, async (item) => {
    const outcome = await dispatchNotification(supabase, {
      gymId,
      memberId: item.member.id,
      phone: memberWhatsappNumber(item.member),
      type: item.type,
      message: item.message,
      config,
      dedupeKey: item.dedupeKey,
      userId: current.user.id,
    });
    return toSendItem(item, outcome);
  });

  const count = (status: SendItem['status']): number => items.filter((item) => item.status === status).length;
  const result: NotificationSendResult = {
    ok: true,
    action: 'send',
    campaign_id: campaignId,
    mode: config.mode,
    api_ready: config.apiReady,
    counts: { total: items.length, queued: count('queued'), sent: count('sent'), failed: count('failed'), duplicate: count('duplicate') },
    items,
  };
  return json(200, result);
}

/* ------------------------------ POST ------------------------------ */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const parsed = bodySchema.safeParse(await readJson(request));
  if (!parsed.success) return fail(422, firstIssue(parsed.error));

  const isSend = parsed.data.action === 'send';
  const wait = checkRate(`${isSend ? 'send' : 'preview'}:${current.user.id}`, isSend ? SEND_LIMIT : PREVIEW_LIMIT, Date.now());
  if (wait > 0) return fail(429, 'Too many requests. Please wait a moment and try again.', { 'Retry-After': String(wait) });

  try {
    return await handleBulk(current, parsed.data);
  } catch (error) {
    console.error('[notifications] request failed:', error instanceof Error ? error.message : 'unknown error');
    return fail(500, isSend ? 'Could not send the messages. Please try again.' : 'Could not prepare the preview. Please try again.');
  }
}

/* ------------------------------ GET ------------------------------ */

interface LogRow {
  id: string;
  member_id: string | null;
  type: string;
  channel: string;
  phone: string | null;
  message: string;
  status: NotificationLogItem['status'];
  error: string | null;
  sent_at: string;
  member: { name: string; roll_no: string; photo_url: string | null } | Array<{ name: string; roll_no: string; photo_url: string | null }> | null;
}

function toLogItem(row: LogRow): NotificationLogItem {
  const member = Array.isArray(row.member) ? (row.member[0] ?? null) : row.member;
  return {
    id: row.id,
    member_id: row.member_id,
    member_name: member?.name ?? null,
    roll_no: member?.roll_no ?? null,
    photo_url: member?.photo_url ?? null,
    type: row.type,
    channel: row.channel,
    phone: row.phone,
    message: row.message,
    status: row.status,
    error: row.error,
    sent_at: row.sent_at,
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { current } = auth;

  // Empty filters ("status=") count as not set.
  const entries = [...request.nextUrl.searchParams.entries()].filter(([, value]) => value !== '');
  const parsed = logQuerySchema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) return fail(422, firstIssue(parsed.error));
  const { page, page_size: pageSize, status, type, q } = parsed.data;

  try {
    const supabase = await createClient();
    const gymId = current.gym_id;

    let query = supabase.from('notifications_log').select(LOG_SELECT, { count: 'exact' }).eq('gym_id', gymId);
    if (status) query = query.eq('status', status);
    if (type) query = query.eq('type', type);
    const term = q ? sanitizeSearch(q) : '';
    if (term) query = query.or(`message.ilike.%${term}%,phone.ilike.%${term}%`);

    const from = (page - 1) * pageSize;
    const countOf = (value: NotificationLogItem['status']) =>
      supabase.from('notifications_log').select('id', { count: 'exact', head: true }).eq('gym_id', gymId).eq('status', value);

    const [listResult, sentResult, queuedResult, failedResult, info] = await Promise.all([
      query.order('sent_at', { ascending: false }).order('id', { ascending: true }).range(from, from + pageSize - 1),
      countOf('sent'),
      countOf('queued'),
      countOf('failed'),
      loadGymInfo(supabase, gymId),
    ]);

    if (listResult.error) {
      console.error('[notifications] log query failed:', listResult.error.message);
      return fail(500, 'Could not load the notification log.');
    }

    const config = resolveWhatsappConfig(info.whatsappMode);
    const body: NotificationLogPage = {
      ok: true,
      items: ((listResult.data ?? []) as unknown as LogRow[]).map(toLogItem),
      total: listResult.count ?? 0,
      page,
      page_size: pageSize,
      counts: { sent: sentResult.count ?? 0, queued: queuedResult.count ?? 0, failed: failedResult.count ?? 0 },
      meta: { mode: config.mode, api_ready: config.apiReady, gym_name: info.name },
    };
    return json(200, body);
  } catch (error) {
    console.error('[notifications] log failed:', error instanceof Error ? error.message : 'unknown error');
    return fail(500, 'Could not load the notification log.');
  }
}

/* ------------------------------ PATCH ------------------------------ */

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const parsed = patchSchema.safeParse(await readJson(request));
  if (!parsed.success) return fail(422, firstIssue(parsed.error));

  try {
    const supabase = await createClient();
    const updated = await markNotificationsSent(supabase, current.gym_id, parsed.data.ids, current.user.id);
    return json(200, { ok: true, updated });
  } catch (error) {
    console.error('[notifications] mark sent failed:', error instanceof Error ? error.message : 'unknown error');
    return fail(500, 'Could not update the notification log.');
  }
}
