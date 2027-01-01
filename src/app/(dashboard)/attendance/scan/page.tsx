'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Clock, Maximize, Minimize, ScanLine, TriangleAlert, X } from 'lucide-react';
import { QRScanner, useScanSound } from '@/components/attendance/QRScanner';
import { ScanResultCard } from '@/components/attendance/ScanResultCard';
import { Logo } from '@/components/ui/Logo';
import { useAuth } from '@/hooks/useAuth';
import { useAttendance, type ScanActionResult } from '@/hooks/useAttendance';
import { GYM_SESSIONS, GYM_WORKING_DAYS, WEEKDAYS, type GymSession } from '@/constants/config';
import { t } from '@/constants/translations';
import { isGymOpenAt, type GymHours } from '@/lib/attendance';
import { createClient } from '@/lib/supabase/client';
import { cn, formatDate, formatTime, type WeekdayKey } from '@/lib/utils';
import { useNow as useClock } from '@/components/dashboard/StatCard';
import { SCAN_STATUSES, isSuccessfulScan, type AttendanceMethod, type ScanResult } from '@/types/attendance';

/*
 * Gate kiosk. A full-screen dark screen for the tablet or PC at the entrance:
 * camera or USB scanner on one side, a huge result card on the other (lime = welcome / goodbye, red = problem).
 * It covers the dashboard layout, keeps the screen awake and works in fullscreen.
 */

type Direction = 'in' | 'out';

const DIRECTION_STORAGE_KEY = 'gymora:scan-direction';

const GYM_CLOSED_HINT = 'Gym is closed right now. You can still scan cards.';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The gate settings the kiosk reads. Every field can be missing on an older database. */
interface GateSettingsRow {
  two_scanner_mode?: boolean | null;
  morning_start?: string | null;
  morning_end?: string | null;
  evening_start?: string | null;
  evening_end?: string | null;
  working_days?: string[] | null;
}

interface GateSettings {
  twoScanner: boolean;
  hours: GymHours;
}

const DEFAULT_GATE_SETTINGS: GateSettings = { twoScanner: false, hours: {} };

/* ------------------------------ Helpers ------------------------------ */

/** Opening hours from the settings row. Anything missing or malformed falls back to the default sessions. */
function hoursFromSettings(row: GateSettingsRow): GymHours {
  const pick = (value: string | null | undefined, fallback: string): string => (value && HHMM.test(value) ? value : fallback);
  const session = (base: GymSession, start: string | null | undefined, end: string | null | undefined): GymSession => {
    const from = pick(start, base.start);
    const to = pick(end, base.end);
    return { ...base, start: from, end: to, crossesMidnight: to < from };
  };

  const [morning, evening] = GYM_SESSIONS;
  const days = (row.working_days ?? []).filter((day): day is WeekdayKey => (WEEKDAYS as readonly string[]).includes(day));

  return {
    sessions: [
      morning ? session(morning, row.morning_start, row.morning_end) : null,
      evening ? session(evening, row.evening_start, row.evening_end) : null,
    ].filter((entry): entry is GymSession => entry !== null),
    workingDays: days.length > 0 ? days : GYM_WORKING_DAYS,
  };
}

/** Reads the gate settings. If the newer opening-hour columns are not there yet, only the scanner mode is read. */
async function loadGateSettings(gymId: string): Promise<GateSettings> {
  const supabase = createClient();
  const full = await supabase
    .from('settings')
    .select('two_scanner_mode, morning_start, morning_end, evening_start, evening_end, working_days')
    .eq('gym_id', gymId)
    .maybeSingle();

  if (!full.error) {
    const row = (full.data ?? {}) as GateSettingsRow;
    return { twoScanner: Boolean(row.two_scanner_mode), hours: hoursFromSettings(row) };
  }

  const basic = await supabase.from('settings').select('two_scanner_mode').eq('gym_id', gymId).maybeSingle();
  const row = (basic.data ?? {}) as GateSettingsRow;
  return { ...DEFAULT_GATE_SETTINGS, twoScanner: Boolean(row.two_scanner_mode) };
}

function isScanResult(value: unknown): value is ScanResult {
  if (typeof value !== 'object' || value === null || !('status' in value)) return false;
  const status = (value as { status: unknown }).status;
  return typeof status === 'string' && (SCAN_STATUSES as readonly string[]).includes(status);
}

function readError(value: unknown, fallback: string): string {
  if (typeof value === 'object' && value !== null && 'error' in value) {
    const message = (value as { error: unknown }).error;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return fallback;
}

/** Sends one scan to the server. `direction` is only sent in two-scanner mode. */
async function postScan(code: string, method: AttendanceMethod, direction: Direction | undefined): Promise<ScanActionResult> {
  try {
    const response = await fetch('/api/attendance/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(direction ? { code, method, direction } : { code, method }),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (isScanResult(payload)) return { ok: true, result: payload };

    const fallback = response.status === 401 ? 'Your session expired. Please log in again.' : 'Scan failed. Please try again.';
    return { ok: false, error: readError(payload, fallback) };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check the internet connection.' };
  }
}

/** Keeps a tablet screen awake while the kiosk is open. Quietly does nothing where the browser has no wake lock. */
function useScreenWakeLock(): void {
  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    async function acquire(): Promise<void> {
      try {
        if (!('wakeLock' in navigator)) return;
        const lock = await navigator.wakeLock.request('screen');
        if (cancelled) {
          await lock.release();
          return;
        }
        sentinel = lock;
      } catch {
        // The browser refused (battery saver, hidden tab). The kiosk works without it.
      }
    }

    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      sentinel?.release().catch(() => undefined);
    };
  }, []);
}

/** Fullscreen state of the page, with a toggle. `supported` is false on browsers without the Fullscreen API (iPhone Safari). */
function useFullscreen(): { supported: boolean; active: boolean; toggle: () => void } {
  const [supported, setSupported] = useState<boolean>(false);
  const [active, setActive] = useState<boolean>(false);

  useEffect(() => {
    setSupported(Boolean(document.fullscreenEnabled));
    const onChange = (): void => setActive(document.fullscreenElement !== null);
    onChange();
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggle = useCallback((): void => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }, []);

  return { supported, active, toggle };
}

/* ------------------------------ Small pieces ------------------------------ */

function Chip({ label, value, live = false }: { label: string; value: number | string; live?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 rounded-full border border-border/40 bg-dark-gray px-4 py-2">
      {live && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent animate-pulse-lime" />}
      <span className="text-sm text-muted">{label}</span>
      <span className="font-mono text-lg font-semibold tabular text-white">{value}</span>
    </div>
  );
}

const ROUND_BUTTON =
  'flex size-11 shrink-0 items-center justify-center rounded-full border border-border/40 bg-dark-gray text-white transition-colors duration-300 ease-out-expo hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/* ------------------------------ Page ------------------------------ */

export default function GateKioskPage() {
  const { profile, gym } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const { records, insideCount, refresh } = useAttendance({ gymId });
  const [soundOn, setSoundOn] = useScanSound();
  const fullscreen = useFullscreen();
  const clock = useClock(5_000);
  useScreenWakeLock();

  const [result, setResult] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const [gateSettings, setGateSettings] = useState<GateSettings>(DEFAULT_GATE_SETTINGS);
  const twoScanner = gateSettings.twoScanner;
  const [direction, setDirection] = useState<Direction>('in');

  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  // Two-scanner mode (one entry scanner, one exit scanner) and the opening hours are gym settings.
  useEffect(() => {
    if (!gymId) return;
    let cancelled = false;
    void loadGateSettings(gymId)
      .then((loaded) => {
        if (!cancelled) setGateSettings(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gymId]);

  // This device remembers whether it is the entry or the exit scanner.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(DIRECTION_STORAGE_KEY);
      if (stored === 'in' || stored === 'out') setDirection(stored);
    } catch {
      // Blocked storage: the choice lasts until the page closes.
    }
  }, []);

  const chooseDirection = useCallback((next: Direction): void => {
    setDirection(next);
    try {
      window.localStorage.setItem(DIRECTION_STORAGE_KEY, next);
    } catch {
      // Private mode: nothing to do.
    }
  }, []);

  const handleScan = useCallback(
    (code: string, method: AttendanceMethod): Promise<void> => {
      const run = async (): Promise<void> => {
        setBusy(true);
        setScanError(null);
        const outcome = await postScan(code, method, twoScanner ? direction : undefined);
        setBusy(false);

        if (outcome.ok) {
          setResult(outcome.result);
          if (isSuccessfulScan(outcome.result)) void refresh();
        } else {
          setResult(null);
          setScanError(outcome.error);
        }
      };

      // Scans run one after another, so a quick USB scanner is never lost or mixed up.
      const next = queueRef.current.then(run, run);
      queueRef.current = next;
      return next;
    },
    [twoScanner, direction, refresh],
  );

  const dismissResult = useCallback((): void => setResult(null), []);

  // Outside session hours the kiosk only shows a hint. Scans still work: the owner decides who may enter.
  const gymClosed = clock !== null && !isGymOpenAt(clock, gateSettings.hours);

  return (
    <div className="surface-dark fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-near-black text-white">
      <h1 className="sr-only">{t('scan.title')}</h1>

      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-3 border-b border-border/40 px-4 py-3 sm:px-8 sm:py-4">
        <Link href="/attendance" aria-label={t('actions.back')} className={ROUND_BUTTON}>
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Link>
        <Logo variant="mark" size="md" gym={gym} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold leading-tight tracking-display">{gym?.name ?? 'Gymora'}</p>
          <p className="text-sm text-muted">{t('scan.kioskMode')}</p>
        </div>

        <div className="ms-auto flex flex-wrap items-center gap-3">
          <Chip label={t('attendance.insideNow')} value={gymId ? insideCount : '-'} live />
          <Chip label={t('attendance.visits')} value={gymId ? records.length : '-'} />
          <div className="text-end">
            <p className="font-mono text-2xl font-semibold leading-none tabular sm:text-3xl">
              {clock ? formatTime(clock) : '--:--'}
            </p>
            <p className="mt-1 text-xs text-muted">{clock ? formatDate(clock, 'long') : ''}</p>
          </div>
          {fullscreen.supported && (
            <button suppressHydrationWarning
              type="button"
              onClick={fullscreen.toggle}
              aria-label={fullscreen.active ? t('scan.exitKiosk') : t('scan.kioskMode')}
              aria-pressed={fullscreen.active}
              className={ROUND_BUTTON}
            >
              {fullscreen.active ? <Minimize className="size-5" aria-hidden="true" /> : <Maximize className="size-5" aria-hidden="true" />}
            </button>
          )}
        </div>
      </header>

      {/* Scanner and result */}
      <main className="grid flex-1 gap-6 p-4 sm:p-8 lg:grid-cols-2 lg:items-start">
        <section aria-label={t('scan.title')} className="flex min-w-0 flex-col gap-4">
          {gymClosed && (
            <p
              role="status"
              className="flex items-center gap-2.5 rounded-full border border-warning/50 bg-warning/15 px-4 py-2.5 text-sm font-semibold text-warning"
            >
              <Clock className="size-4 shrink-0" aria-hidden="true" />
              {GYM_CLOSED_HINT}
            </p>
          )}

          {!gymId && (
            <p role="status" className="rounded-full border border-border/40 bg-dark-gray px-4 py-2.5 text-sm text-muted">
              {t('states.loading')}
            </p>
          )}

          {twoScanner && (
            <div role="group" aria-label="Scanner direction" className="grid grid-cols-2 gap-1.5 rounded-full bg-dark-gray p-1.5">
              {(['in', 'out'] as const).map((value) => {
                const selected = direction === value;
                return (
                  <button suppressHydrationWarning
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => chooseDirection(value)}
                    className={cn(
                      'h-11 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-white',
                    )}
                  >
                    {value === 'in' ? 'Entry scanner' : 'Exit scanner'}
                  </button>
                );
              })}
            </div>
          )}

          <QRScanner
            onScan={handleScan}
            disabled={busy || !gymId}
            soundEnabled={soundOn}
            onSoundEnabledChange={setSoundOn}
          />
        </section>

        <section aria-label="Scan result" className="flex min-w-0 flex-col gap-4 lg:min-h-[28rem]">
          {scanError && (
            <div role="alert" className="flex items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-4 text-danger">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <p className="flex-1 font-semibold">{scanError}</p>
              <button suppressHydrationWarning
                type="button"
                onClick={() => setScanError(null)}
                aria-label={t('actions.close')}
                className="flex size-8 shrink-0 items-center justify-center rounded-full transition-colors duration-300 ease-out-expo hover:bg-danger/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <ScanResultCard result={result} onDismiss={dismissResult} soundEnabled={soundOn} />

          {!result && (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-container border border-border/40 bg-soft-black px-6 py-16 text-center">
              <span aria-hidden="true" className="flex size-20 items-center justify-center rounded-full bg-accent/15 text-accent">
                <ScanLine className="size-10" />
              </span>
              <p className="text-3xl font-semibold tracking-display">{t('scan.ready')}</p>
              <p className="max-w-sm text-muted">{t('scan.hint')}</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
