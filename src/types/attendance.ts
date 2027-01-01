import { z } from 'zod';
import { ATTENDANCE_METHODS, SESSIONS } from '@/constants/config';
import type { BeltKey, MemberStatus, MemberType } from '@/types/member';

/* ------------------------------ Enumerations ------------------------------ */

export type AttendanceMethod = (typeof ATTENDANCE_METHODS)[number];
/**
 * Session keys are derived from the check-in hour (see SESSIONS in config).
 * 'afternoon' (12:00 to 15:59) is outside gym hours and can only come from a manual entry,
 * so screens should not offer it as a normal session. 'night' includes the 00:00 to 01:00 hour of the evening.
 */
export type SessionKey = (typeof SESSIONS)[number]['key'];

/* ------------------------------ Database row types ------------------------------ */
/* Timestamps are full ISO strings in UTC. `date` is the Asia/Karachi calendar day on which the visit STARTED
   as "YYYY-MM-DD". A visit from 11:30 PM to 12:40 AM belongs to the first day. */

/**
 * One visit. A member can have several rows per day.
 * duration_minutes is calculated on check-out (or at auto check-out).
 */
export interface AttendanceRecord {
  id: string;
  gym_id: string;
  member_id: string;
  date: string;
  check_in_time: string;
  check_out_time: string | null;
  duration_minutes: number | null;
  session: SessionKey;
  method: AttendanceMethod;
  auto_checkout: boolean;
  marked_by: string | null;
  edited_by: string | null;
  edited_at: string | null;
  created_at: string;
}

/** The few member fields every attendance screen needs. */
export interface AttendanceMemberBrief {
  id: string;
  roll_no: string;
  name: string;
  type: MemberType;
  photo_url: string | null;
  belt: BeltKey | null;
}

/** Attendance row joined with its member, used by history and report tables. */
export interface AttendanceWithMember extends AttendanceRecord {
  member: AttendanceMemberBrief;
}

/* ------------------------------ Scan result ------------------------------ */

export const SCAN_STATUSES = [
  'checked_in',
  'checked_out',
  'ignored_double_scan',
  'blocked_unpaid',
  'blocked_inactive',
  'not_found',
] as const;

export type ScanStatus = (typeof SCAN_STATUSES)[number];

/** Warnings shown on a successful check-in (entry is allowed, but reception should notice). */
export type ScanWarning = 'fees_unpaid' | 'membership_expiring' | 'membership_expired';

/** Member snapshot returned by the scan API so the kiosk can render without a second request. */
export interface ScanMember extends AttendanceMemberBrief {
  status: MemberStatus;
  expiry_date: string | null;
  /** Negative when the membership has already expired. */
  days_until_expiry: number | null;
  pending_fee_amount: number; // integer PKR
  pending_fee_months: number;
}

interface ScanResultBase {
  message: string;
  scanned_at: string;
}

/** The day a visit started, as "YYYY-MM-DD" in Asia/Karachi, so a check-out after midnight is shown on that day. */
interface VisitDate {
  visit_date?: string;
}

export interface CheckedInResult extends ScanResultBase, VisitDate {
  status: 'checked_in';
  member: ScanMember;
  record: AttendanceRecord;
  warnings: ScanWarning[];
}

export interface CheckedOutResult extends ScanResultBase, VisitDate {
  status: 'checked_out';
  member: ScanMember;
  record: AttendanceRecord;
  duration_minutes: number;
}

export interface IgnoredDoubleScanResult extends ScanResultBase {
  status: 'ignored_double_scan';
  member: ScanMember;
  last_scan_at: string;
  gap_minutes: number;
}

export interface BlockedUnpaidResult extends ScanResultBase {
  status: 'blocked_unpaid';
  member: ScanMember;
  pending_fee_amount: number;
  pending_fee_months: number;
}

export interface BlockedInactiveResult extends ScanResultBase {
  status: 'blocked_inactive';
  member: ScanMember;
  inactive_since: string | null;
}

export interface NotFoundResult extends ScanResultBase {
  status: 'not_found';
  code: string;
}

/** Everything the scan endpoint can answer. Narrow on `status`. */
export type ScanResult =
  | CheckedInResult
  | CheckedOutResult
  | IgnoredDoubleScanResult
  | BlockedUnpaidResult
  | BlockedInactiveResult
  | NotFoundResult;

/** True when the scan changed attendance (a check-in or a check-out was saved). */
export function isSuccessfulScan(result: ScanResult): result is CheckedInResult | CheckedOutResult {
  return result.status === 'checked_in' || result.status === 'checked_out';
}

/* ------------------------------ Dashboard and report shapes ------------------------------ */

/** A member who is inside the gym right now (open visit). The running timer is computed from check_in_time. */
export interface InsideNow {
  attendance_id: string;
  member_id: string;
  roll_no: string;
  name: string;
  type: MemberType;
  photo_url: string | null;
  check_in_time: string;
}

/** One bar of the peak hours chart. `hour` is 0-23 in Asia/Karachi. Hours 0 and 1 belong to the evening block. */
export interface PeakHourPoint {
  hour: number;
  label: string;
  count: number;
}

/** One point of the daily attendance chart. */
export interface DailyAttendancePoint {
  date: string;
  total: number;
  gym: number;
  karate: number;
}

/* ------------------------------ Validation ------------------------------ */

/** Body of POST /api/attendance/scan. `code` is the QR text (GYMORA:<slug>:<roll>) or a typed roll number. */
export const scanRequestSchema = z.object({
  code: z.string().trim().min(1, 'Scan a card or enter a roll number').max(100),
  method: z.enum(ATTENDANCE_METHODS).default('qr'),
});

export type ScanRequestInput = z.infer<typeof scanRequestSchema>;

/** Manual correction of a visit. Admin and owner only, always written to audit_logs. */
export const attendanceEditSchema = z
  .object({
    attendance_id: z.guid(),
    check_in_time: z.iso.datetime({ offset: true }),
    check_out_time: z.iso.datetime({ offset: true }).nullable(),
    reason: z.string().trim().min(3, 'Please give a reason').max(300),
  })
  .refine(
    (value) =>
      value.check_out_time === null ||
      new Date(value.check_out_time).getTime() >= new Date(value.check_in_time).getTime(),
    { path: ['check_out_time'], message: 'Check-out must be after check-in' },
  );

export type AttendanceEditInput = z.infer<typeof attendanceEditSchema>;
