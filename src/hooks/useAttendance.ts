'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { todayKarachi } from '@/lib/utils';
import {
  SCAN_STATUSES,
  isSuccessfulScan,
  scanRequestSchema,
  type AttendanceMemberBrief,
  type AttendanceMethod,
  type AttendanceRecord,
  type AttendanceWithMember,
  type InsideNow,
  type ScanResult,
} from '@/types/attendance';

const MEMBER_BRIEF = 'member:members(id, roll_no, name, type, photo_url, belt)';
const ATTENDANCE_COLUMNS =
  'id, gym_id, member_id, date, check_in_time, check_out_time, duration_minutes, session, method, auto_checkout, marked_by, edited_by, edited_at, created_at';
const ATTENDANCE_SELECT = `${ATTENDANCE_COLUMNS}, ${MEMBER_BRIEF}`;

const RECORD_LIMIT = 500;
/** Minute-level timers are refreshed this often. */
const TIMER_TICK_MS = 30_000;
/** Safety net in case the realtime connection drops silently. */
const POLL_MS = 60_000;
const REALTIME_DEBOUNCE_MS = 400;
/**
 * The longest a real visit can last: the evening session (4 PM to 1 AM) plus the 1:00 AM auto check-out.
 * An open visit older than this is a forgotten check-out from an earlier day, not someone inside now.
 */
const MAX_VISIT_MINUTES = 12 * 60;

/** A member who is inside right now, with a running timer in whole minutes. */
export interface InsideNowLive extends InsideNow {
  elapsed_minutes: number;
}

export type ScanActionResult = { ok: true; result: ScanResult } | { ok: false; error: string };

export interface UseAttendanceOptions {
  /** gym_id of the logged-in user (from useAuth). Nothing is loaded until it is known. */
  gymId: string | null | undefined;
  /** "YYYY-MM-DD" in Asia/Karachi. Defaults to today and follows midnight automatically. */
  date?: string;
}

export interface UseAttendanceResult {
  /** All visits of the chosen day, newest first. */
  records: AttendanceWithMember[];
  /** Everyone with an open visit, longest inside first. */
  inside: InsideNowLive[];
  insideCount: number;
  /** Open visits older than 12 hours. The nightly auto check-out will close them; they are not counted as inside. */
  staleOpenCount: number;
  /** Number of different members who visited on the chosen day. */
  uniqueVisitors: number;
  date: string;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Saves a check-in or check-out. `code` is a roll number (GYM-0001) or the QR text. */
  scan: (code: string, method?: AttendanceMethod) => Promise<ScanActionResult>;
  scanning: boolean;
  lastScan: ScanResult | null;
  clearLastScan: () => void;
}

interface AttendanceRow extends AttendanceRecord {
  member: AttendanceMemberBrief | null;
}

function isScanResult(value: unknown): value is ScanResult {
  if (typeof value !== 'object' || value === null || !('status' in value)) return false;
  const status = (value as { status: unknown }).status;
  return typeof status === 'string' && (SCAN_STATUSES as readonly string[]).includes(status);
}

function readErrorMessage(value: unknown, fallback: string): string {
  if (typeof value === 'object' && value !== null && 'error' in value) {
    const message = (value as { error: unknown }).error;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return fallback;
}

function minutesSince(iso: string, nowMs: number): number {
  const started = new Date(iso).getTime();
  if (Number.isNaN(started)) return 0;
  return Math.max(0, Math.floor((nowMs - started) / 60_000));
}

/**
 * Re-renders the caller on an interval and returns the current time in ms.
 * Use it in small components that show second-level timers, so the whole page does not re-render.
 */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return now;
}

/**
 * Attendance for one day plus the live "inside the gym now" list.
 * Updates through Supabase realtime, a 60 second safety poll and a refresh when the tab regains focus.
 */
export function useAttendance({ gymId, date }: UseAttendanceOptions): UseAttendanceResult {
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [openRows, setOpenRows] = useState<AttendanceRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [lastScan, setLastScan] = useState<ScanResult | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [today, setToday] = useState<string>(() => todayKarachi());

  const activeDate = date ?? today;

  const mountedRef = useRef<boolean>(true);
  const requestIdRef = useRef<number>(0);
  const scanQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const supabase = createClient();
    const requestId = ++requestIdRef.current;

    const [dayResult, openResult] = await Promise.all([
      supabase
        .from('attendance')
        .select(ATTENDANCE_SELECT)
        .eq('gym_id', gymId)
        .eq('date', activeDate)
        .order('check_in_time', { ascending: false })
        .limit(RECORD_LIMIT),
      supabase
        .from('attendance')
        .select(ATTENDANCE_SELECT)
        .eq('gym_id', gymId)
        .is('check_out_time', null)
        .order('check_in_time', { ascending: true }),
    ]);

    // A newer request has started: drop this answer.
    if (!mountedRef.current || requestId !== requestIdRef.current) return;

    if (dayResult.error || openResult.error) {
      setError('Could not load attendance. Check your connection and try again.');
      setLoading(false);
      return;
    }

    setRows((dayResult.data ?? []) as unknown as AttendanceRow[]);
    setOpenRows((openResult.data ?? []) as unknown as AttendanceRow[]);
    setError(null);
    setLoading(false);
  }, [gymId, activeDate]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Initial load and reload when the gym or day changes.
  useEffect(() => {
    if (!gymId) return;
    setLoading(true);
    void load();
  }, [gymId, load]);

  // Realtime: any change to this gym's attendance triggers a short debounced reload.
  useEffect(() => {
    if (!gymId) return;
    const supabase = createClient();
    let timer: number | undefined;

    const channel = supabase
      .channel(`attendance:${gymId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance', filter: `gym_id=eq.${gymId}` },
        () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void load(), REALTIME_DEBOUNCE_MS);
        },
      )
      .subscribe();

    return () => {
      window.clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [gymId, load]);

  // Safety poll and refresh on tab focus.
  useEffect(() => {
    if (!gymId) return;
    const poll = window.setInterval(() => void load(), POLL_MS);
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible') return;
      // Background tabs throttle timers, so catch up on the clock and on a missed midnight.
      setNowMs(Date.now());
      setToday(todayKarachi());
      void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [gymId, load]);

  // Timer tick for the running minutes; also rolls "today" over at midnight (Asia/Karachi).
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      setToday(todayKarachi());
    }, TIMER_TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const records = useMemo<AttendanceWithMember[]>(
    () => rows.filter((row): row is AttendanceWithMember => row.member !== null),
    [rows],
  );

  // Every open visit counts, whatever day it started on: someone who checked in at 11:30 PM
  // is still inside at 12:30 AM. Only visits too old to be real are left out.
  const { inside, staleOpenCount } = useMemo<{ inside: InsideNowLive[]; staleOpenCount: number }>(() => {
    const live: InsideNowLive[] = [];
    let stale = 0;
    for (const row of openRows) {
      if (row.member === null) continue;
      const elapsed = minutesSince(row.check_in_time, nowMs);
      if (elapsed > MAX_VISIT_MINUTES) {
        stale += 1;
        continue;
      }
      live.push({
        attendance_id: row.id,
        member_id: row.member_id,
        roll_no: row.member.roll_no,
        name: row.member.name,
        type: row.member.type,
        photo_url: row.member.photo_url,
        check_in_time: row.check_in_time,
        elapsed_minutes: elapsed,
      });
    }
    return { inside: live, staleOpenCount: stale };
  }, [openRows, nowMs]);

  const uniqueVisitors = useMemo<number>(() => new Set(rows.map((row) => row.member_id)).size, [rows]);

  const refresh = useCallback(async (): Promise<void> => {
    await load();
  }, [load]);

  const scan = useCallback(
    (code: string, method: AttendanceMethod = 'roll'): Promise<ScanActionResult> => {
      const parsed = scanRequestSchema.safeParse({ code, method });
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Scan a card or enter a roll number';
        return Promise.resolve({ ok: false, error: message });
      }

      const run = async (): Promise<ScanActionResult> => {
        setScanning(true);
        try {
          const response = await fetch('/api/attendance/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(parsed.data),
          });

          let payload: unknown = null;
          try {
            payload = await response.json();
          } catch {
            payload = null;
          }

          if (isScanResult(payload)) {
            if (mountedRef.current) setLastScan(payload);
            if (isSuccessfulScan(payload)) void load();
            return { ok: true, result: payload };
          }

          const fallback = response.status === 401 ? 'Your session expired. Please log in again.' : 'Scan failed. Please try again.';
          return { ok: false, error: readErrorMessage(payload, fallback) };
        } catch {
          return { ok: false, error: 'Could not reach the server. Check your internet connection.' };
        } finally {
          if (mountedRef.current) setScanning(false);
        }
      };

      // Scans run one after another, so fast USB scanner input is never lost or mixed up.
      const next = scanQueueRef.current.then(run, run);
      scanQueueRef.current = next;
      return next;
    },
    [load],
  );

  const clearLastScan = useCallback((): void => setLastScan(null), []);

  return {
    records,
    inside,
    insideCount: inside.length,
    staleOpenCount,
    uniqueVisitors,
    date: activeDate,
    loading,
    error,
    refresh,
    scan,
    scanning,
    lastScan,
    clearLastScan,
  };
}
