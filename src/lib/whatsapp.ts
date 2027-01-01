import { WHATSAPP_MODES } from '@/constants/config';
import { monthLabelLong } from '@/lib/fees';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import { buildWhatsAppLink, formatDate, formatPKR, normalizePkPhone } from '@/lib/utils';
import type { WhatsappMode } from '@/types/expense';
import type { MemberType } from '@/types/member';

/*
 * WhatsApp messaging helper.
 *
 *   Templates   welcome, receipt, fees due, expiry, 20-day warning (and the final warning), inactive notice,
 *               announcement and birthday. English only.
 *   Link mode   (default) every message is saved as "queued" and gets a wa.me link. Staff click the link, WhatsApp opens
 *               with the text filled in, and the row is marked "sent".
 *   API mode    messages go out through the WhatsApp Cloud API when WHATSAPP_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set.
 *               Without them the helper falls back to link mode, so nothing is ever lost.
 *   Log         every message is written to notifications_log (see logNotification / dispatchNotification).
 *
 * The template and link functions are plain and safe in the browser. Everything that reads environment secrets
 * (resolveWhatsappConfig, sendViaCloudApi) must only run on the server.
 */

/* ------------------------------ Types ------------------------------ */

/** Same list as the notifications_type_valid check in 003_machines_expenses_settings.sql. */
export const NOTIFICATION_TYPES = [
  'fee_reminder',
  'fee_due',
  'expiry_reminder',
  'inactive_warning',
  'inactive_final_warning',
  'inactive_notice',
  'welcome',
  'receipt',
  'birthday',
  'announcement',
  'custom',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_STATUSES = ['queued', 'sent', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  fee_reminder: 'Fee reminder',
  fee_due: 'Fees due',
  expiry_reminder: 'Membership expiry',
  inactive_warning: '20-day warning',
  inactive_final_warning: 'Final warning',
  inactive_notice: 'Inactive notice',
  welcome: 'Welcome',
  receipt: 'Receipt',
  birthday: 'Birthday',
  announcement: 'Announcement',
  custom: 'Custom message',
};

/** Who a bulk message goes to. "members" means the roll numbers typed by the user. */
export const NOTIFICATION_AUDIENCES = ['all', 'fees_due', 'expiring', 'at_risk', 'birthday', 'members'] as const;
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number];

/** Templates the notifications screen can send. */
export const BULK_TEMPLATES = ['announcement', 'fee_due', 'expiry_reminder', 'inactive_warning', 'birthday', 'welcome'] as const;
export type BulkTemplate = (typeof BULK_TEMPLATES)[number];

/** One request sends to at most this many members, so one click can never flood WhatsApp. */
export const MAX_BULK_RECIPIENTS = 500;

/* ------------------------------ Shapes shared by the API and the screen ------------------------------ */

export interface PreviewRecipient {
  member_id: string;
  roll_no: string;
  name: string;
  member_type: MemberType;
  photo_url: string | null;
  /** Normalised +92 number, or null when the member has no valid WhatsApp or phone number. */
  phone: string | null;
  notification_type: NotificationType;
  message: string;
}

export interface SkippedMember {
  roll_no: string;
  name: string;
  reason: string;
}

export interface NotificationPreview {
  ok: true;
  action: 'preview';
  total_matching: number;
  with_number: number;
  without_number: number;
  skipped_count: number;
  /** First few skipped members and why (for example "No pending fees"). */
  skipped: SkippedMember[];
  /** Roll numbers typed by the user that no member has. */
  unmatched: string[];
  over_limit: boolean;
  limit: number;
  mode: WhatsappMode;
  api_ready: boolean;
  recipients: PreviewRecipient[];
}

export type SendItemStatus = NotificationStatus | 'duplicate';

export interface SendItem {
  member_id: string;
  roll_no: string;
  name: string;
  photo_url: string | null;
  phone: string | null;
  status: SendItemStatus;
  /** wa.me link with the text filled in. Set for queued messages. */
  link: string | null;
  error: string | null;
  log_id: string | null;
}

export interface NotificationSendResult {
  ok: true;
  action: 'send';
  campaign_id: string;
  mode: WhatsappMode;
  api_ready: boolean;
  counts: { total: number; queued: number; sent: number; failed: number; duplicate: number };
  items: SendItem[];
}

export interface NotificationLogItem {
  id: string;
  member_id: string | null;
  member_name: string | null;
  roll_no: string | null;
  photo_url: string | null;
  type: string;
  channel: string;
  phone: string | null;
  message: string;
  status: NotificationStatus;
  error: string | null;
  sent_at: string;
}

export interface NotificationLogPage {
  ok: true;
  items: NotificationLogItem[];
  total: number;
  page: number;
  page_size: number;
  counts: { sent: number; queued: number; failed: number };
  meta: { mode: WhatsappMode; api_ready: boolean; gym_name: string };
}

/* ------------------------------ Template data ------------------------------ */

export interface TemplateContext {
  name: string;
  gymName: string;
  rollNo?: string | null;
  /** PKR. Money still owed (fees due) or money received (receipt). */
  amount?: number | null;
  /** "March 2026" or "3 months (January 2026 to March 2026)". */
  monthsLabel?: string | null;
  /** "YYYY-MM-DD". */
  dueDate?: string | null;
  /** "YYYY-MM-DD". */
  expiryDate?: string | null;
  /** Days until the membership expires (negative when it already expired), or days left before it becomes inactive. */
  daysLeft?: number | null;
  /** Days since the member last came. */
  absentDays?: number | null;
  receiptNo?: string | null;
  planName?: string | null;
  /** Body of an announcement or a custom message. Understands {name}, {roll} and {gym}. */
  text?: string | null;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "March 2026". */
export function monthYearLabel(month: number, year: number): string {
  return `${monthLabelLong(month)} ${year}`;
}

/** Replaces {name}, {roll} and {gym} in text typed by staff. Unknown placeholders stay as they are. */
export function fillPlaceholders(text: string, context: Pick<TemplateContext, 'name' | 'gymName' | 'rollNo'>): string {
  return text
    .replace(/\{name\}/gi, context.name)
    .replace(/\{roll\}/gi, context.rollNo ?? '')
    .replace(/\{gym\}/gi, context.gymName);
}

/* ------------------------------ Templates ------------------------------ */

type TemplateBuilder = (context: TemplateContext) => string;

const welcome: TemplateBuilder = (c) => {
  const valid = c.expiryDate ? ` Your membership is valid till ${formatDate(c.expiryDate)}.` : '';
  const plan = c.planName ? ` Package: ${c.planName}.` : '';
  return `Assalam o Alaikum ${c.name}, welcome to ${c.gymName}! Your roll number is ${c.rollNo ?? ''}.${plan}${valid} Please bring your member card when you visit.`;
};

const receipt: TemplateBuilder = (c) => {
  const forMonths = c.monthsLabel ? ` for ${c.monthsLabel}` : '';
  const reference = c.receiptNo ? ` Receipt no: ${c.receiptNo}.` : '';
  return `Assalam o Alaikum ${c.name}, thank you! We received ${formatPKR(c.amount ?? 0)}${forMonths}.${reference} - ${c.gymName}`;
};

const feesDue: TemplateBuilder = (c) => {
  const months = c.monthsLabel ? ` (${c.monthsLabel})` : '';
  const due = c.dueDate ? ` Please pay by ${formatDate(c.dueDate)}.` : ' Please pay at the reception.';
  return `Assalam o Alaikum ${c.name}, a friendly reminder from ${c.gymName}: your fees of ${formatPKR(c.amount ?? 0)}${months} are pending.${due} Thank you.`;
};

const expiry: TemplateBuilder = (c) => {
  const date = c.expiryDate ? formatDate(c.expiryDate) : '';
  const days = c.daysLeft ?? 0;
  if (c.expiryDate && days < 0) {
    return `Assalam o Alaikum ${c.name}, your membership at ${c.gymName} expired on ${date}. Please renew it at the reception to keep training with us.`;
  }
  const when = days === 0 ? 'today' : `in ${plural(days, 'day')}`;
  return `Assalam o Alaikum ${c.name}, your membership at ${c.gymName} expires ${when} (${date}). Please renew it at the reception. Thank you.`;
};

const inactiveWarning: TemplateBuilder = (c) => {
  const absent = c.absentDays ?? 0;
  const left = c.daysLeft ?? 0;
  return `Assalam o Alaikum ${c.name}, we have not seen you at ${c.gymName} for ${plural(absent, 'day')}. Please visit soon to keep your membership active. If there is no visit in the next ${plural(left, 'day')}, your membership will become inactive. Thank you.`;
};

const inactiveFinalWarning: TemplateBuilder = (c) => {
  const absent = c.absentDays ?? 0;
  const left = c.daysLeft ?? 0;
  return `Assalam o Alaikum ${c.name}, final reminder: you have not visited ${c.gymName} for ${plural(absent, 'day')}. Only ${plural(left, 'day')} are left before your membership becomes inactive. Please contact us soon.`;
};

const inactiveNotice: TemplateBuilder = (c) => {
  const absent = c.absentDays ?? 0;
  return `Assalam o Alaikum ${c.name}, you have not visited ${c.gymName} for ${plural(absent, 'day')}, so your membership is now inactive. Your roll number and history are safe. Please contact the reception to reactivate it.`;
};

const birthday: TemplateBuilder = (c) =>
  `Happy birthday ${c.name}! 🎉 Everyone at ${c.gymName} wishes you a year full of health, strength and good days. See you at the gym!`;

/** Announcement and custom messages: greeting, the text typed by staff, then the gym name. */
const announcement: TemplateBuilder = (c) => {
  const body = fillPlaceholders((c.text ?? '').trim(), c);
  return `Assalam o Alaikum ${c.name},\n\n${body}\n\n- ${c.gymName}`;
};

const TEMPLATES: Record<NotificationType, TemplateBuilder> = {
  welcome,
  receipt,
  fee_due: feesDue,
  fee_reminder: feesDue,
  expiry_reminder: expiry,
  inactive_warning: inactiveWarning,
  inactive_final_warning: inactiveFinalWarning,
  inactive_notice: inactiveNotice,
  birthday,
  announcement,
  custom: announcement,
};

/**
 * Builds the English text of a message.
 * Announcements and custom messages use `context.text` as it is (placeholders filled in).
 * The third argument is ignored. It only exists so callers that still pass a language keep compiling until phase 37 removes it.
 */
export function renderMessage(type: NotificationType, context: TemplateContext, ...legacy: readonly unknown[]): string {
  void legacy;
  return TEMPLATES[type](context);
}

/* ------------------------------ Links ------------------------------ */

/** The number a member is messaged on: the WhatsApp number, else the phone. Null when neither is valid. */
export function memberWhatsappNumber(member: { whatsapp: string | null; phone: string | null }): string | null {
  return normalizePkPhone(member.whatsapp) ?? normalizePkPhone(member.phone);
}

/** wa.me link with the message filled in. Null for an invalid number. */
export function buildMessageLink(phone: string | null | undefined, message: string): string | null {
  return buildWhatsAppLink(phone, message);
}

/* ------------------------------ Mode (server only) ------------------------------ */

export interface WhatsappConfig {
  /** "api" only when the credentials exist. Otherwise "link". */
  mode: WhatsappMode;
  /** True when WHATSAPP_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID are both set. */
  apiReady: boolean;
}

function isWhatsappMode(value: string | null | undefined): value is WhatsappMode {
  return typeof value === 'string' && (WHATSAPP_MODES as readonly string[]).includes(value);
}

/**
 * Decides how messages leave the system. API mode is used when the gym setting or WHATSAPP_MODE asks for "api" and the
 * Cloud API credentials are present. In every other case messages are prepared as wa.me links.
 * Server only: it reads secrets from the environment.
 */
export function resolveWhatsappConfig(settingsMode?: string | null, env: NodeJS.ProcessEnv = process.env): WhatsappConfig {
  const wantsApi = (isWhatsappMode(settingsMode) && settingsMode === 'api') || env.WHATSAPP_MODE === 'api';
  const apiReady = Boolean(env.WHATSAPP_API_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
  return { mode: wantsApi && apiReady ? 'api' : 'link', apiReady };
}

/* ------------------------------ WhatsApp Cloud API (server only) ------------------------------ */

const GRAPH_VERSION = 'v21.0';
const API_TIMEOUT_MS = 15_000;

export type CloudApiResult = { ok: true; messageId: string | null } | { ok: false; error: string };

function shorten(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/**
 * Sends one text message through the WhatsApp Cloud API. `phone` must be a normalised +92 number.
 * Note: WhatsApp only delivers free text to people who wrote to the business in the last 24 hours;
 * for everyone else the account needs approved message templates. A refusal comes back as { ok: false, error }.
 * The access token never appears in an error.
 */
export async function sendViaCloudApi(phone: string, message: string, env: NodeJS.ProcessEnv = process.env): Promise<CloudApiResult> {
  if (typeof window !== 'undefined') return { ok: false, error: 'WhatsApp API calls only run on the server.' };

  const token = env.WHATSAPP_API_TOKEN;
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) return { ok: false, error: 'WhatsApp API is not configured.' };

  try {
    const response = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone.replace(/\D/g, ''),
        type: 'text',
        text: { preview_url: false, body: message },
      }),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const apiMessage =
        typeof payload === 'object' && payload !== null && 'error' in payload
          ? (payload as { error?: { message?: unknown } }).error?.message
          : undefined;
      return { ok: false, error: shorten(typeof apiMessage === 'string' ? apiMessage : `WhatsApp API error (${response.status})`, 200) };
    }

    const messages = typeof payload === 'object' && payload !== null ? (payload as { messages?: Array<{ id?: unknown }> }).messages : undefined;
    const id = messages?.[0]?.id;
    return { ok: true, messageId: typeof id === 'string' ? id : null };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return { ok: false, error: timedOut ? 'WhatsApp API did not answer in time.' : 'Could not reach the WhatsApp API.' };
  }
}

/* ------------------------------ Log ------------------------------ */

export interface NotificationLogInput {
  gymId: string;
  memberId: string | null;
  type: NotificationType;
  /** Normalised number, or null when the member has none. */
  phone: string | null;
  message: string;
  status: NotificationStatus;
  error?: string | null;
  /** A second row with the same key is refused, so nobody is messaged twice. */
  dedupeKey?: string | null;
  createdBy?: string | null;
}

export type LogResult = { ok: true; id: string } | { ok: false; duplicate: boolean; error: string };

/** Writes one row to notifications_log. A repeated dedupeKey answers { ok: false, duplicate: true }. */
export async function logNotification(supabase: GymoraSupabaseClient, input: NotificationLogInput): Promise<LogResult> {
  const { data, error } = await supabase
    .from('notifications_log')
    .insert({
      gym_id: input.gymId,
      member_id: input.memberId,
      type: input.type,
      channel: 'whatsapp',
      phone: input.phone,
      message: input.message,
      status: input.status,
      error: input.error ?? null,
      dedupe_key: input.dedupeKey ?? null,
      created_by: input.createdBy ?? null,
    })
    .select('id')
    .single();

  if (error) return { ok: false, duplicate: error.code === '23505', error: error.message };
  const id = (data as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? { ok: true, id } : { ok: false, duplicate: false, error: 'The log row has no id.' };
}

/** Marks queued rows as sent (staff opened the WhatsApp link). Returns how many rows changed. */
export async function markNotificationsSent(
  supabase: GymoraSupabaseClient,
  gymId: string,
  ids: readonly string[],
  userId: string | null,
): Promise<number> {
  if (ids.length === 0) return 0;
  const { data, error } = await supabase
    .from('notifications_log')
    .update({ status: 'sent', sent_at: new Date().toISOString(), error: null, created_by: userId })
    .eq('gym_id', gymId)
    .eq('status', 'queued')
    .in('id', [...ids])
    .select('id');
  if (error) throw new Error(`Could not update the notification log: ${error.message}`);
  return Array.isArray(data) ? data.length : 0;
}

/* ------------------------------ Dispatch ------------------------------ */

export interface DispatchParams {
  gymId: string;
  memberId: string | null;
  /** The member's WhatsApp or phone number as stored. */
  phone: string | null | undefined;
  type: NotificationType;
  message: string;
  config: WhatsappConfig;
  dedupeKey?: string | null;
  userId?: string | null;
}

export interface DispatchOutcome {
  status: SendItemStatus;
  /** Normalised number the message was addressed to. */
  phone: string | null;
  link: string | null;
  error: string | null;
  logId: string | null;
}

/**
 * Sends or prepares one message and logs it.
 *   no valid number  -> logged as "failed"
 *   link mode        -> logged as "queued", returns the wa.me link
 *   api mode         -> the log row is saved first (this claims the dedupe key), then the API is called and the row becomes
 *                       "sent" or "failed". A message that was already logged is never sent again ("duplicate").
 */
export async function dispatchNotification(supabase: GymoraSupabaseClient, params: DispatchParams): Promise<DispatchOutcome> {
  const phone = normalizePkPhone(params.phone);
  const base = { gymId: params.gymId, memberId: params.memberId, type: params.type, message: params.message, dedupeKey: params.dedupeKey ?? null, createdBy: params.userId ?? null };

  if (!phone) {
    const failed = await logNotification(supabase, { ...base, phone: null, status: 'failed', error: 'No valid WhatsApp or phone number' });
    if (!failed.ok && failed.duplicate) return { status: 'duplicate', phone: null, link: null, error: null, logId: null };
    return {
      status: 'failed',
      phone: null,
      link: null,
      error: failed.ok ? 'No valid WhatsApp or phone number' : `No valid number, and the log could not be saved (${failed.error})`,
      logId: failed.ok ? failed.id : null,
    };
  }

  const useApi = params.config.mode === 'api' && params.config.apiReady;

  const logged = await logNotification(supabase, { ...base, phone, status: 'queued' });
  if (!logged.ok) {
    if (logged.duplicate) return { status: 'duplicate', phone, link: null, error: null, logId: null };
    return { status: 'failed', phone, link: null, error: `The message could not be saved (${logged.error})`, logId: null };
  }

  if (!useApi) {
    return { status: 'queued', phone, link: buildMessageLink(phone, params.message), error: null, logId: logged.id };
  }

  const sent = await sendViaCloudApi(phone, params.message);
  const { error: updateError } = await supabase
    .from('notifications_log')
    .update(
      sent.ok
        ? { status: 'sent', sent_at: new Date().toISOString(), error: null }
        : { status: 'failed', error: sent.error },
    )
    .eq('id', logged.id)
    .eq('gym_id', params.gymId);

  if (sent.ok) {
    // The message left. A failed log update must not turn it into an error.
    return { status: 'sent', phone, link: null, error: updateError ? 'Sent, but the log could not be updated.' : null, logId: logged.id };
  }
  return { status: 'failed', phone, link: buildMessageLink(phone, params.message), error: sent.error, logId: logged.id };
}
