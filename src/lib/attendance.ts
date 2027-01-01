import {
  DEFAULT_SETTINGS,
  GYM_SESSIONS,
  GYM_WORKING_DAYS,
  SESSIONS,
  type GymSession,
} from '@/constants/config';
import {
  closingInstant,
  daysBetween,
  formatDuration,
  formatTime,
  getKarachiHour,
  hhmmToMinutes,
  isTimeAfterMidnightClosing,
  karachiDateKey,
  karachiNow,
  toDate,
  todayKarachi,
  type DateInput,
  type WeekdayKey,
} from '@/lib/utils';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import type {
  AttendanceMethod,
  CheckedInResult,
  PeakHourPoint,
  ScanResult,
  ScanWarning,
  SessionKey,
} from '@/types/attendance';
import { SCAN_STATUSES } from '@/types/attendance';
import type { Settings } from '@/types/expense';
import type { Member } from '@/types/member';

/*
 * Attendance logic. Everything here is pure except recordScan(), which calls the database function record_scan.
 * All clock times are shown in Asia/Karachi.
 */

/* ------------------------------ Sessions ------------------------------ */

/**
 * Session of a check-in for an hour (0-23, Asia/Karachi), from the check-in hour only:
 * 05:00-11:59 morning, 12:00-15:59 afternoon (gym closed, manual entries only),
 * 16:00-20:59 evening, 21:00-04:59 night (includes the 00:00-01:00 hour after midnight).
 * Mirrors the SQL function session_for_hour.
 */
export function sessionForHour(hour: number): SessionKey {
  const normalised = ((Math.floor(hour) % 24) + 24) % 24;
  for (const session of SESSIONS) {
    const wraps = session.startHour > session.endHour;
    const inside = wraps
      ? normalised >= session.startHour || normalised < session.endHour
      : normalised >= session.startHour && normalised < session.endHour;
    if (inside) return session.key;
  }
  return 'night';
}

/** Session of a check-in moment, read in Asia/Karachi. */
export function sessionForTime(input: DateInput): SessionKey {
  const hour = getKarachiHour(input);
  return hour === null ? 'night' : sessionForHour(hour);
}

/** English name of a session: "morning" -> "Morning". */
export function sessionLabel(key: SessionKey): string {
  return SESSIONS.find((session) => session.key === key)?.label ?? key;
}

/** False for "afternoon": the gym is closed then, so it is never shown as a normal session in the UI. */
export function isGymSession(key: SessionKey): boolean {
  return SESSIONS.find((session) => session.key === key)?.gymOpen ?? false;
}

/* ------------------------------ Visit day and midnight ------------------------------ */

/**
 * The day a visit belongs to: the Asia/Karachi calendar day on which it STARTED, as "YYYY-MM-DD".
 * Check-in 23:30 and check-out 00:40 is ONE visit on the first day.
 */
export function visitDay(checkIn: DateInput): string | null {
  return karachiDateKey(checkIn);
}

/** True when check-out happens on a later Karachi calendar day than check-in (a visit across midnight). */
export function visitCrossesMidnight(checkIn: DateInput, checkOut: DateInput | null | undefined): boolean {
  if (checkOut === null || checkOut === undefined) return false;
  const start = karachiDateKey(checkIn);
  const end = karachiDateKey(checkOut);
  return start !== null && end !== null && end > start;
}

/** Days are added in plain calendar arithmetic, which is safe because Karachi has no daylight saving. */
function shiftDay(day: string, offset: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const moved = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + offset));
  const mm = String(moved.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(moved.getUTCDate()).padStart(2, '0');
  return `${moved.getUTCFullYear()}-${mm}-${dd}`;
}

/**
 * The moment a visit that started at `checkIn` is closed automatically. Mirrors the SQL function visit_closing_ts.
 * When the closing time is earlier on the clock than the evening start (01:00 < 16:00) it means the NEXT day:
 * a check-in at 23:50 closes at 01:00 the day after, a check-in at 00:30 closes at 01:00 the same day.
 * The result is never before the check-in.
 */
export function visitClosingInstant(
  checkIn: DateInput,
  settings?: Partial<Pick<Settings, 'auto_checkout_time' | 'evening_start'>>,
): Date | null {
  const start = toDate(checkIn);
  if (!start) return null;

  const closingTime = settings?.auto_checkout_time ?? DEFAULT_SETTINGS.auto_checkout_time;
  const eveningStart = settings?.evening_start ?? DEFAULT_SETTINGS.evening_start;
  const local = karachiNow(start);
  const closing = hhmmToMinutes(closingTime);
  if (closing === null) return null;

  // After midnight but before the closing time: the closing time belongs to this same calendar day, so the
  // "next day" rule of closingInstant starts counting from the previous day.
  const afterMidnightTail = isTimeAfterMidnightClosing(eveningStart, closingTime) && local.minutes <= closing;
  const startDay = afterMidnightTail ? shiftDay(local.date, -1) : local.date;

  const instant = closingInstant(startDay, closingTime, eveningStart);
  if (!instant) return null;
  return instant.getTime() < start.getTime() ? start : instant;
}

/* ------------------------------ Gym opening hours ------------------------------ */

export interface GymHours {
  /** Default: GYM_SESSIONS (morning 06:00-10:00, evening 16:00-01:00). */
  sessions?: readonly GymSession[];
  /** Default: Monday to Saturday. */
  workingDays?: readonly WeekdayKey[];
}

const WEEKDAY_ORDER: readonly WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function previousWeekday(index: number): WeekdayKey {
  return WEEKDAY_ORDER[(index + 6) % 7] ?? 'sun';
}

/**
 * True when the gym is open at `date` (default: now), judged in Asia/Karachi.
 * A session that ends after midnight keeps the gym open into the next calendar day:
 * Sunday 00:30 is OPEN (Saturday evening is still running), Monday 00:30 is CLOSED (Sunday is a closed day).
 */
export function isGymOpenAt(date: DateInput = new Date(), hours: GymHours = {}): boolean {
  const sessions = hours.sessions ?? GYM_SESSIONS;
  const workingDays = hours.workingDays ?? GYM_WORKING_DAYS;
  const now = karachiNow(date);
  const today = WEEKDAY_ORDER[now.weekdayIndex] ?? 'sun';
  const yesterday = previousWeekday(now.weekdayIndex);

  return sessions.some((session) => {
    const start = hhmmToMinutes(session.start);
    const end = hhmmToMinutes(session.end);
    if (start === null || end === null) return false;

    if (end > start) {
      return workingDays.includes(today) && now.minutes >= start && now.minutes < end;
    }
    // The session runs past midnight: the evening part belongs to today, the early-morning part to yesterday.
    const evening = workingDays.includes(today) && now.minutes >= start;
    const afterMidnight = workingDays.includes(yesterday) && now.minutes < end;
    return evening || afterMidnight;
  });
}

export interface NextOpening {
  /** The moment the gym opens. */
  instant: Date;
  /** Calendar day of the opening, "YYYY-MM-DD" (Asia/Karachi). */
  date: string;
  weekday: WeekdayKey;
  /** "HH:MM" opening time of the session. */
  time: string;
  session: GymSession['key'];
}

const MS_PER_MINUTE = 60_000;
const KARACHI_OFFSET_MINUTES = 5 * 60;

/**
 * The next time the gym opens after `date` (default: now): the start of the next session on a working day.
 * Returns null while the gym is open right now, or when no session is configured at all.
 */
export function nextOpening(date: DateInput = new Date(), hours: GymHours = {}): NextOpening | null {
  const moment = toDate(date);
  if (!moment || isGymOpenAt(moment, hours)) return null;

  const sessions = hours.sessions ?? GYM_SESSIONS;
  const workingDays = hours.workingDays ?? GYM_WORKING_DAYS;
  const today = karachiNow(moment).date;
  const [year, month, day] = today.split('-').map(Number);

  for (let offset = 0; offset <= 7; offset += 1) {
    const dayStart = Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + offset);
    const weekday = WEEKDAY_ORDER[new Date(dayStart).getUTCDay()] ?? 'sun';
    if (!workingDays.includes(weekday)) continue;

    const candidates = sessions
      .map((session) => ({ session, start: hhmmToMinutes(session.start) }))
      .filter((entry): entry is { session: GymSession; start: number } => entry.start !== null)
      .sort((a, b) => a.start - b.start);

    for (const { session, start } of candidates) {
      const instant = new Date(dayStart + (start - KARACHI_OFFSET_MINUTES) * MS_PER_MINUTE);
      if (instant.getTime() > moment.getTime()) {
        return { instant, date: karachiDateKey(instant) ?? today, weekday, time: session.start, session: session.key };
      }
    }
  }
  return null;
}

/* ------------------------------ Durations ------------------------------ */

/**
 * Whole minutes between two moments, never negative. Without `to` the visit is still running and `now` is used.
 * It works on real moments, so a visit from 23:30 to 00:40 (across midnight) is 70 minutes.
 */
export function minutesBetween(from: DateInput, to: DateInput | null | undefined, now: Date = new Date()): number {
  const start = toDate(from);
  const end = toDate(to ?? now);
  if (!start || !end) return 0;
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
}

/** Label of a visit's length: "1h 25m". A visit still open shows its running time so far. */
export function visitDurationLabel(
  visit: { check_in_time: string; check_out_time: string | null; duration_minutes: number | null },
  now: Date = new Date(),
): string {
  const minutes = visit.duration_minutes ?? minutesBetween(visit.check_in_time, visit.check_out_time, now);
  return formatDuration(minutes);
}

/** Running timer for the "inside now" list: "01:25:09". */
export function formatRunningTimer(checkIn: DateInput, now: Date = new Date()): string {
  const start = toDate(checkIn);
  if (!start) return '--:--:--';
  const totalSeconds = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/* ------------------------------ Scan results ------------------------------ */

export type ScanTone = 'success' | 'warning' | 'danger';

/** Colour family of the result card: lime for a saved scan, red for a problem, amber for a harmless repeat. */
export function getScanTone(result: ScanResult): ScanTone {
  switch (result.status) {
    case 'checked_in':
    case 'checked_out':
      return 'success';
    case 'ignored_double_scan':
      return 'warning';
    case 'blocked_unpaid':
    case 'blocked_inactive':
    case 'not_found':
      return 'danger';
  }
}

/** Big text of the result card, for example "Welcome 06:15 PM" or "Goodbye - 1h 25m". */
export function formatScanHeadline(result: ScanResult): string {
  switch (result.status) {
    case 'checked_in':
      return `Welcome ${formatTime(result.record.check_in_time)}`;
    case 'checked_out':
      return `Goodbye - ${formatDuration(result.duration_minutes)}`;
    case 'ignored_double_scan':
      return 'Already scanned';
    case 'blocked_unpaid':
      return 'Fees pending';
    case 'blocked_inactive':
      return 'Membership inactive';
    case 'not_found':
      return 'Card not recognised';
  }
}

const WARNING_TEXT: Record<ScanWarning, string> = {
  fees_unpaid: 'Fees are unpaid. Please contact reception.',
  membership_expiring: 'Membership expires soon.',
  membership_expired: 'Membership has expired. Please renew at reception.',
};

/** Reception-friendly text for the warnings of a successful check-in. */
export function describeScanWarnings(result: CheckedInResult): string[] {
  return result.warnings.map((warning) => WARNING_TEXT[warning]);
}

function isScanResult(value: unknown): value is ScanResult {
  if (typeof value !== 'object' || value === null) return false;
  const status = (value as { status?: unknown }).status;
  return typeof status === 'string' && (SCAN_STATUSES as readonly string[]).includes(status);
}

export interface RecordScanParams {
  gymId: string;
  /** The QR text (GYMORA:<slug>:<roll>) or a roll number. The database accepts both. */
  code: string;
  method?: AttendanceMethod;
  /** Who is scanning. Defaults to the logged-in user inside the database. */
  userId?: string | null;
  /** Only used when two-scanner mode is on: "in" for the entry scanner, "out" for the exit scanner. */
  direction?: 'in' | 'out' | null;
}

/**
 * Server helper: saves one scan (check-in or check-out) through the database function record_scan and returns
 * the typed result. The function toggles in/out, guards double scans and handles unpaid and inactive members.
 */
export async function recordScan(supabase: GymoraSupabaseClient, params: RecordScanParams): Promise<ScanResult> {
  const { data, error } = await supabase.rpc('record_scan', {
    p_gym_id: params.gymId,
    p_roll_no: params.code,
    p_method: params.method ?? 'qr',
    p_user_id: params.userId ?? null,
    p_direction: params.direction ?? null,
  });

  if (error) throw new Error(`Could not record the scan: ${error.message}`);
  if (!isScanResult(data)) throw new Error('The database returned an unexpected scan result.');
  return data;
}

/* ------------------------------ Peak hours ------------------------------ */

/** "6 AM", "12 PM", "12 AM" for an hour 0-23. */
export function hourLabel(hour: number): string {
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12} ${suffix}`;
}

/** Builds the 24 bars of the peak hours chart from a list of visit counts by hour. Missing hours are 0. */
export function peakHoursFromCounts(counts: ReadonlyArray<{ hour: number; count: number }>): PeakHourPoint[] {
  const byHour = new Array<number>(24).fill(0);
  for (const entry of counts) {
    if (Number.isInteger(entry.hour) && entry.hour >= 0 && entry.hour <= 23) {
      byHour[entry.hour] = (byHour[entry.hour] ?? 0) + entry.count;
    }
  }
  return byHour.map((count, hour) => ({ hour, label: hourLabel(hour), count }));
}

/** Counts check-in moments per hour of the day (Asia/Karachi) into 24 chart points. */
export function aggregatePeakHours(checkIns: ReadonlyArray<DateInput>): PeakHourPoint[] {
  const counts = new Array<number>(24).fill(0);
  for (const moment of checkIns) {
    const hour = getKarachiHour(moment);
    if (hour !== null) counts[hour] = (counts[hour] ?? 0) + 1;
  }
  return counts.map((count, hour) => ({ hour, label: hourLabel(hour), count }));
}

/** The busiest hour, or null when nobody visited. On a tie the earlier hour wins. */
export function busiestHour(points: readonly PeakHourPoint[]): PeakHourPoint | null {
  let best: PeakHourPoint | null = null;
  for (const point of points) {
    if (point.count > 0 && (best === null || point.count > best.count)) best = point;
  }
  return best;
}

/* ------------------------------ Auto-inactive rule ------------------------------ */

/** The member fields the inactivity rule looks at. */
export type InactivityMember = Pick<
  Member,
  'type' | 'status' | 'join_date' | 'expiry_date' | 'last_attendance_date' | 'auto_inactive_exempt'
>;

/** The settings the inactivity rule looks at. Missing values fall back to the defaults (30 / 20 / 27 days). */
export type InactivitySettings = Partial<
  Pick<
    Settings,
    | 'auto_inactive_enabled'
    | 'inactive_after_days'
    | 'inactive_warning_days'
    | 'inactive_final_warning_days'
    | 'apply_to_gym'
    | 'apply_to_karate'
    | 'exempt_paid_members'
  >
>;

export interface InactivityOptions {
  /** "YYYY-MM-DD" of today. Default: today in Asia/Karachi. */
  today?: string;
  /** Date of the member's latest payment. Members who paid less than the limit ago get a grace period. */
  lastPaidDate?: string | null;
}

function resolveSettings(settings: InactivitySettings | undefined) {
  return {
    enabled: settings?.auto_inactive_enabled ?? DEFAULT_SETTINGS.auto_inactive_enabled,
    afterDays: settings?.inactive_after_days ?? DEFAULT_SETTINGS.inactive_after_days,
    warningDays: settings?.inactive_warning_days ?? DEFAULT_SETTINGS.inactive_warning_days,
    finalWarningDays: settings?.inactive_final_warning_days ?? DEFAULT_SETTINGS.inactive_final_warning_days,
    applyGym: settings?.apply_to_gym ?? DEFAULT_SETTINGS.apply_to_gym,
    applyKarate: settings?.apply_to_karate ?? DEFAULT_SETTINGS.apply_to_karate,
    exemptPaid: settings?.exempt_paid_members ?? DEFAULT_SETTINGS.exempt_paid_members,
  };
}

/**
 * Days since the member last came. A member who never came is counted from the joining date.
 * Never negative.
 */
export function inactiveDays(
  member: Pick<Member, 'last_attendance_date' | 'join_date'>,
  today: string = todayKarachi(),
): number {
  return Math.max(0, daysBetween(member.last_attendance_date ?? member.join_date, today));
}

/** True when the member is exempt from the rule for any reason except being absent (frozen, flagged, section off, paid ahead). */
function isExempt(member: InactivityMember, settings: ReturnType<typeof resolveSettings>, today: string): boolean {
  if (!settings.enabled) return true;
  if (member.status !== 'active') return true;
  if (member.auto_inactive_exempt) return true;
  if (member.type === 'gym' && !settings.applyGym) return true;
  if (member.type === 'karate' && !settings.applyKarate) return true;
  if (settings.exemptPaid && member.expiry_date !== null && member.expiry_date >= today) return true;
  return false;
}

/** Members who joined or paid less than the limit ago are in a grace period. */
function inGracePeriod(member: InactivityMember, afterDays: number, today: string, lastPaidDate?: string | null): boolean {
  const anchor = lastPaidDate && lastPaidDate > member.join_date ? lastPaidDate : member.join_date;
  return daysBetween(anchor, today) < afterDays;
}

/**
 * True when the nightly job would make this member inactive: active, not exempt, past the grace period and absent
 * for inactive_after_days or more. Mirrors the SQL function mark_inactive_members.
 */
export function shouldBeInactive(
  member: InactivityMember,
  settings?: InactivitySettings,
  options: InactivityOptions = {},
): boolean {
  const resolved = resolveSettings(settings);
  const today = options.today ?? todayKarachi();

  if (isExempt(member, resolved, today)) return false;
  if (inGracePeriod(member, resolved.afterDays, today, options.lastPaidDate)) return false;
  return inactiveDays(member, today) >= resolved.afterDays;
}

/**
 * True for the "at-risk" list: absent for the warning days (default 20) or more, but not yet inactive.
 * Exempt members and members in the grace period (joined or paid less than the limit ago) are never at risk.
 */
export function isAtRisk(
  member: InactivityMember,
  settings?: InactivitySettings,
  options: InactivityOptions = {},
): boolean {
  const resolved = resolveSettings(settings);
  const today = options.today ?? todayKarachi();

  if (isExempt(member, resolved, today)) return false;
  if (inGracePeriod(member, resolved.afterDays, today, options.lastPaidDate)) return false;
  const absent = inactiveDays(member, today);
  return absent >= resolved.warningDays && absent < resolved.afterDays;
}

/** Days left before the member becomes inactive (0 once the limit is reached). */
export function daysUntilInactive(
  member: Pick<Member, 'last_attendance_date' | 'join_date'>,
  settings?: InactivitySettings,
  today: string = todayKarachi(),
): number {
  const afterDays = resolveSettings(settings).afterDays;
  return Math.max(0, afterDays - inactiveDays(member, today));
}

export type InactivityStage = 'none' | 'warning' | 'final_warning' | 'inactive';

/**
 * Which WhatsApp message a member is due: "warning" from day 20, "final_warning" from day 27, "inactive" from day 30.
 * Returns "none" for exempt members and for members still in the grace period.
 */
export function getInactivityStage(
  member: InactivityMember,
  settings?: InactivitySettings,
  options: InactivityOptions = {},
): InactivityStage {
  const resolved = resolveSettings(settings);
  const today = options.today ?? todayKarachi();

  if (isExempt(member, resolved, today)) return 'none';
  if (inGracePeriod(member, resolved.afterDays, today, options.lastPaidDate)) return 'none';

  const absent = inactiveDays(member, today);
  if (absent >= resolved.afterDays) return 'inactive';
  if (absent >= resolved.finalWarningDays) return 'final_warning';
  if (absent >= resolved.warningDays) return 'warning';
  return 'none';
}
