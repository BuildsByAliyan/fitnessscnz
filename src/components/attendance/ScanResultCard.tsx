'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Ban, LogIn, LogOut, Repeat2, SearchX, TriangleAlert, X } from 'lucide-react';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { playScanTone, type ScanSound } from '@/components/attendance/QRScanner';
import { cn, formatDuration, formatPKR, formatTime } from '@/lib/utils';
import type { ScanMember, ScanResult } from '@/types/attendance';
import { t, type TranslationKey, type TranslationParams } from '@/constants/translations';

/*
 * Result card of the gate scanner.
 *   lime    check-in and check-out saved
 *   red     blocked (unpaid, inactive, card not found) or a check-in with unpaid fees or an expired membership
 *   amber   harmless repeat scan
 * The member photo scales in, the card pulses once, and a progress bar shows when it will close itself.
 * Text on every colour is near black, so contrast stays AA.
 */

/* ------------------------------ Types ------------------------------ */

export interface ScanResultCardProps {
  /** The latest scan. Pass null to show nothing. A new result replaces the old one. */
  result: ScanResult | null;
  /** Called when the card closes: by the timer, or when the close button is pressed. */
  onDismiss: () => void;
  /** How long the card stays. Default: 4 s for a saved scan, 3 s for a repeat, 6 s for a problem. */
  autoDismissMs?: number;
  /** Play a short beep for the result. Default false. */
  soundEnabled?: boolean;
  className?: string;
}

type CardTone = 'success' | 'warning' | 'danger';
type Translate = (key: TranslationKey, params?: TranslationParams) => string;

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

const DISMISS_MS: Record<CardTone, number> = { success: 4000, warning: 3000, danger: 6000 };

const TONE_CLASSES: Record<CardTone, string> = {
  success: 'bg-accent text-near-black',
  warning: 'bg-warning text-near-black',
  danger: 'bg-danger text-near-black',
};

/* ------------------------------ Helpers ------------------------------ */

/** Member snapshot of a result, or null for a card that was not found. */
function getMember(result: ScanResult): ScanMember | null {
  return result.status === 'not_found' ? null : result.member;
}

/**
 * Colour of the card. A check-in is allowed when settings let unpaid members in, but unpaid fees and an expired
 * membership still turn the card red so reception notices.
 */
function cardTone(result: ScanResult): CardTone {
  switch (result.status) {
    case 'checked_in':
      return result.warnings.includes('fees_unpaid') || result.warnings.includes('membership_expired')
        ? 'danger'
        : 'success';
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

/** Beep that matches the card. */
function beepFor(result: ScanResult, tone: CardTone): ScanSound {
  if (tone === 'success') return 'success';
  if (tone === 'warning') return 'warning';
  return result.status === 'checked_in' ? 'warning' : 'error';
}

function headlineFor(result: ScanResult, t: Translate): string {
  switch (result.status) {
    case 'checked_in':
      return t('scan.welcome', { time: formatTime(result.record.check_in_time) });
    case 'checked_out':
      return t('scan.goodbye', { duration: formatDuration(result.duration_minutes) });
    case 'ignored_double_scan':
      return t('scan.doubleScan');
    case 'blocked_unpaid':
      return t('scan.blockedUnpaid');
    case 'blocked_inactive':
      return t('scan.blockedInactive');
    case 'not_found':
      return t('scan.notFound');
  }
}

/** Short lines about money and membership that reception must see. */
function alertLines(member: ScanMember, t: Translate): string[] {
  const lines: string[] = [];
  if (member.pending_fee_amount > 0) {
    lines.push(t('scan.feesPending', { amount: formatPKR(member.pending_fee_amount) }));
  }
  const days = member.days_until_expiry;
  if (days !== null) {
    if (days < 0) lines.push(t('scan.expired'));
    else if (days <= 7) lines.push(t('scan.expiresIn', { days }));
  }
  return lines;
}

function StatusIcon({ result }: { result: ScanResult }) {
  const className = 'size-6';
  switch (result.status) {
    case 'checked_in':
      return <LogIn aria-hidden="true" className={className} />;
    case 'checked_out':
      return <LogOut aria-hidden="true" className={className} />;
    case 'ignored_double_scan':
      return <Repeat2 aria-hidden="true" className={className} />;
    case 'blocked_unpaid':
    case 'blocked_inactive':
      return <Ban aria-hidden="true" className={className} />;
    case 'not_found':
      return <SearchX aria-hidden="true" className={className} />;
  }
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide opacity-70">{label}</dt>
      <dd className="font-mono text-2xl font-semibold tabular sm:text-3xl">
        {children}
      </dd>
    </div>
  );
}

/* ------------------------------ Panel ------------------------------ */

function ResultPanel({
  result,
  onDismiss,
  autoDismissMs,
  soundEnabled,
  className,
}: Pick<ScanResultCardProps, 'onDismiss' | 'autoDismissMs' | 'className'> & {
  result: ScanResult;
  soundEnabled: boolean;
}) {
  const reduceMotion = useReducedMotion();

  const tone = cardTone(result);
  const member = getMember(result);
  const alerts = member ? alertLines(member, t) : [];
  const dismissAfter = autoDismissMs ?? DISMISS_MS[tone];
  const headline = headlineFor(result, t);
  const showMessage =
    (result.status === 'not_found' || result.status === 'ignored_double_scan') && result.message !== headline;

  /* Close itself, once, when the time is up. */
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    const timer = setTimeout(() => onDismissRef.current(), dismissAfter);
    return () => clearTimeout(timer);
  }, [dismissAfter]);

  /* One beep per card. The card is created again for every scan, so the first values are the ones that count. */
  const beepRef = useRef<{ enabled: boolean; sound: ScanSound }>({ enabled: soundEnabled, sound: beepFor(result, tone) });
  useEffect(() => {
    if (beepRef.current.enabled) playScanTone(beepRef.current.sound);
  }, []);

  const record = result.status === 'checked_in' || result.status === 'checked_out' ? result.record : null;
  const duration = result.status === 'checked_out' ? result.duration_minutes : null;
  const feesClear =
    member !== null && member.pending_fee_amount === 0 && (result.status === 'checked_in' || result.status === 'checked_out');

  return (
    <motion.div
      role={tone === 'success' ? 'status' : 'alert'}
      aria-live={tone === 'success' ? 'polite' : 'assertive'}
      initial={reduceMotion ? false : { opacity: 0, scale: 0.94, y: 12 }}
      animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: [0.94, 1.025, 1], y: 0 }}
      exit={{ opacity: 0, scale: reduceMotion ? 1 : 0.97, transition: { duration: 0.18 } }}
      transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
      className={cn('relative w-full overflow-hidden rounded-4xl p-5 pb-8 sm:p-8 sm:pb-10', TONE_CLASSES[tone], className)}
    >
      {/* One short pulse when the card appears */}
      {reduceMotion ? null : (
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-4xl border-4 border-near-black/40"
          initial={{ opacity: 0.8 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.9, ease: EASE_OUT_EXPO }}
        />
      )}

      {/* Top row */}
      <div className="mb-5 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 rounded-full bg-near-black/10 py-1.5 pl-3 pr-4 text-base font-semibold">
          <StatusIcon result={result} />
          <span className="font-mono tabular">
            {t('scan.scannedAt', { time: formatTime(result.scanned_at) })}
          </span>
        </span>
        <button suppressHydrationWarning
          type="button"
          aria-label={t('actions.close')}
          onClick={onDismiss}
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-near-black/10 transition-colors duration-300 ease-out-expo hover:bg-near-black/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-near-black"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      <div className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-center sm:text-left">
        {/* Photo */}
        <motion.div
          initial={reduceMotion ? false : { scale: 0.55, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 220, damping: 18, delay: reduceMotion ? 0 : 0.08 }}
          className="shrink-0"
        >
          {member ? (
            <MemberAvatar
              name={member.name}
              photoUrl={member.photo_url}
              className="size-48 rounded-3xl bg-near-black text-7xl font-bold sm:size-72 sm:text-8xl"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex size-48 items-center justify-center rounded-3xl bg-near-black text-danger sm:size-72"
            >
              <TriangleAlert className="size-20" />
            </span>
          )}
        </motion.div>

        {/* Text */}
        <div className="min-w-0 flex-1 space-y-4">
          <h2 className="text-balance text-[clamp(2.25rem,6vw,4.5rem)] font-bold leading-[0.95] tracking-display">
            {headline}
          </h2>

          {showMessage ? <p className="text-xl font-medium sm:text-2xl">{result.message}</p> : null}

          {member ? (
            <div className="space-y-2">
              <p className="truncate text-3xl font-semibold sm:text-5xl">{member.name}</p>
              <p className="font-mono text-xl font-semibold tabular sm:text-2xl">
                {member.roll_no}
              </p>
            </div>
          ) : (
            <p className="break-all font-mono text-xl font-semibold sm:text-2xl">
              {result.status === 'not_found' ? result.code : ''}
            </p>
          )}

          {record ? (
            <dl className="flex flex-wrap justify-center gap-x-8 gap-y-3 sm:justify-start">
              <Detail label={t('attendance.checkIn')}>{formatTime(record.check_in_time)}</Detail>
              {record.check_out_time ? (
                <Detail label={t('attendance.checkOut')}>{formatTime(record.check_out_time)}</Detail>
              ) : null}
              {duration !== null ? <Detail label={t('attendance.duration')}>{formatDuration(duration)}</Detail> : null}
            </dl>
          ) : null}

          {alerts.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {alerts.map((line) => (
                <li
                  key={line}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-near-black px-4 py-3 text-left text-lg font-semibold text-white sm:justify-start"
                >
                  <TriangleAlert aria-hidden="true" className="size-5 shrink-0 text-warning" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {feesClear ? (
            <p className="inline-flex items-center gap-2 rounded-full bg-near-black/10 px-4 py-2 text-base font-semibold">
              <span aria-hidden="true" className="size-2 rounded-full bg-near-black" />
              {t('scan.feesClear')}
            </p>
          ) : null}
        </div>
      </div>

      {/* Auto-dismiss progress */}
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-2 bg-near-black/15">
        <motion.div
          key={`${result.status}-${result.scanned_at}`}
          className="h-full w-full origin-left bg-near-black/70"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: dismissAfter / 1000, ease: 'linear' }}
        />
      </div>
    </motion.div>
  );
}

/* ------------------------------ Component ------------------------------ */

export function ScanResultCard({ result, onDismiss, autoDismissMs, soundEnabled = false, className }: ScanResultCardProps) {
  return (
    <AnimatePresence mode="wait">
      {result ? (
        <ResultPanel
          key={`${result.status}-${result.scanned_at}`}
          result={result}
          onDismiss={onDismiss}
          autoDismissMs={autoDismissMs}
          soundEnabled={soundEnabled}
          className={className}
        />
      ) : null}
    </AnimatePresence>
  );
}
