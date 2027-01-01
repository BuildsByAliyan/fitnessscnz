'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { animate, motion, useInView, useReducedMotion } from 'framer-motion';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CircleCheck, Minus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { APP_LOCALE } from '@/constants/config';
import { t } from '@/constants/translations';
import { cn, formatPKR, toDate, type DateInput } from '@/lib/utils';

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* ============================================================================
   STAT CARD
   Bento tile with a label, a big count-up number, a delta chip and a tiny sparkline.
   Props are plain data (icons are elements, formats are names) so server components can render it.
   ============================================================================ */

export interface StatDelta {
  /** Change in percent. Positive means up. */
  percent: number;
  /** Short text for screen readers and tooltips, for example "vs last month". */
  label?: string;
  /** Which direction is good news. Use "down" for expenses and pending fees. Default "up". */
  goodWhen?: 'up' | 'down';
}

export interface StatCardProps {
  label: string;
  /** The number to show. null shows a dash. */
  value: number | null;
  /** Icon element, for example <Users />. */
  icon?: ReactNode;
  /** "pkr" shows money as "Rs 15,000". Default "number". */
  format?: 'number' | 'pkr';
  /** Small text after the number, for example "/ 120". */
  suffix?: string;
  delta?: StatDelta;
  /** Up to about 30 values for the sparkline. Fewer than 2 hides it. */
  trend?: readonly number[];
  /** Lime card with near-black text, for the one number that matters most. */
  highlight?: boolean;
  /** Pulsing dot for live numbers such as "inside now". */
  live?: boolean;
  /** Makes the whole card a link. */
  href?: string;
  /** Small line under the number. */
  hint?: string;
  loading?: boolean;
  /** Position in the grid, used to stagger the entrance (0.06 s per step). */
  index?: number;
  className?: string;
}

const numberFormat = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 0 });

/** Counts from the last shown number to the target. Runs once the card is visible and loaded. */
function useCountUp(target: number | null, enabled: boolean): number {
  const reduceMotion = useReducedMotion();
  const [display, setDisplay] = useState<number>(0);
  const shown = useRef<number>(0);

  useEffect(() => {
    if (target === null || !enabled) return;
    if (reduceMotion) {
      shown.current = target;
      setDisplay(target);
      return;
    }
    const controls = animate(shown.current, target, {
      duration: 1.1,
      ease: EASE_OUT_EXPO,
      onUpdate: (latest) => {
        shown.current = latest;
        setDisplay(Math.round(latest));
      },
    });
    return () => controls.stop();
  }, [target, enabled, reduceMotion]);

  // Until the count-up starts the real number is shown, so an off-screen or still-loading card never reads 0.
  return enabled ? display : (target ?? 0);
}

function buildSparklinePath(data: readonly number[]): string | null {
  const points = data.filter((value) => Number.isFinite(value));
  if (points.length < 2) return null;

  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min;
  const step = 100 / (points.length - 1);

  return points
    .map((value, index) => {
      const y = range === 0 ? 16 : 28 - ((value - min) / range) * 24;
      return `${index === 0 ? 'M' : 'L'}${(index * step).toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(' ');
}

function Sparkline({ data, className }: { data: readonly number[]; className?: string }) {
  const reduceMotion = useReducedMotion();
  const path = buildSparklinePath(data);
  if (!path) return null;

  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className={cn('h-8 w-24 shrink-0 overflow-visible', className)}
    >
      <motion.path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        initial={reduceMotion ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.2, delay: 0.3, ease: EASE_OUT_EXPO }}
      />
    </svg>
  );
}

function DeltaChip({ delta, highlight }: { delta: StatDelta; highlight: boolean }) {
  const rounded = Math.round(Math.abs(delta.percent) * 10) / 10;
  const direction = rounded === 0 ? 'flat' : delta.percent > 0 ? 'up' : 'down';
  const good = direction === 'flat' ? null : direction === (delta.goodWhen ?? 'up');
  const Icon = direction === 'up' ? ArrowUpRight : direction === 'down' ? ArrowDownRight : Minus;

  const tone = highlight
    ? 'bg-accent-ink/10 text-accent-ink'
    : good === null
      ? 'bg-text/10 text-muted'
      : good
        ? 'bg-success/15 text-success'
        : 'bg-danger/15 text-danger';

  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold leading-none tabular', tone)}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {rounded}%
      {delta.label && <span className="sr-only"> {delta.label}</span>}
    </span>
  );
}

export function StatCard({
  label,
  value,
  icon,
  format = 'number',
  suffix,
  delta,
  trend,
  highlight = false,
  live = false,
  href,
  hint,
  loading = false,
  index = 0,
  className,
}: StatCardProps) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' });
  const counted = useCountUp(value, !loading && inView);

  const text =
    value === null ? '-' : format === 'pkr' ? formatPKR(counted) : numberFormat.format(counted);
  // The number is 40 px at least and 56 px at most. A very long amount (Rs 1,200,000) in a narrow card
  // shrinks to fit its box instead of being cut off: the size follows the width of the box (cqw units).
  const sizeChars = text.length + (suffix ? suffix.length + 1 : 0);
  const floor = sizeChars <= 9 ? '2.5rem' : '1.5rem';
  const numberSize = `min(3.5rem, max(${floor}, ${(100 / (sizeChars * 0.64)).toFixed(1)}cqw))`;

  return (
    <motion.div
      ref={ref}
      initial={reduceMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay: Math.min(index, 12) * 0.06, ease: EASE_OUT_EXPO }}
      className={cn(
        'bento relative flex min-w-0 flex-col justify-between gap-6 p-5 sm:p-6',
        highlight && 'bg-accent text-accent-ink',
        className,
      )}
      aria-busy={loading || undefined}
    >
      {href && !loading && (
        <Link href={href} aria-label={label} className="absolute inset-0 z-10 rounded-card" />
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {icon && (
            <span
              aria-hidden="true"
              className={cn(
                'flex size-10 shrink-0 items-center justify-center rounded-full [&>svg]:size-5',
                highlight ? 'bg-accent-ink/10 text-accent-ink' : 'bg-white/10 text-accent',
              )}
            >
              {icon}
            </span>
          )}
          {loading ? (
            <span className="skeleton h-4 w-24 rounded-full" />
          ) : (
            <p className={cn('truncate text-sm font-medium', highlight ? 'text-accent-ink/70' : 'text-muted')}>{label}</p>
          )}
        </div>
        {live && !loading && (
          <span
            aria-hidden="true"
            className={cn('mt-2 size-2 shrink-0 rounded-full animate-pulse-lime', highlight ? 'bg-accent-ink' : 'bg-accent')}
          />
        )}
      </div>

      {loading ? (
        <div className="flex flex-col gap-3" role="status" aria-label={label}>
          <span className="skeleton h-11 w-32 rounded-2xl" />
          <span className="skeleton h-5 w-20 rounded-full" />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="min-w-0 w-full [container-type:inline-size]">
            <p className="flex items-baseline gap-2">
              <span
                className="truncate font-semibold leading-none tracking-display tabular"
                style={{ fontSize: numberSize }}
              >
                {text}
              </span>
              {suffix && (
                <span className={cn('text-sm font-medium', highlight ? 'text-accent-ink/70' : 'text-muted')}>{suffix}</span>
              )}
            </p>
            {(delta || hint) && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {delta && <DeltaChip delta={delta} highlight={highlight} />}
                {hint && (
                  <span className={cn('text-[13px] leading-snug', highlight ? 'text-accent-ink/70' : 'text-muted')}>{hint}</span>
                )}
              </div>
            )}
          </div>
          {trend && (
            <Sparkline data={trend} className={highlight ? 'text-accent-ink' : 'text-accent'} />
          )}
        </div>
      )}
    </motion.div>
  );
}

/* ============================================================================
   SHARED WIDGET PIECES
   Used by the list widgets in this folder (and by LiveInsideList): the dark container, its link,
   the empty / error states, loading rows and "time ago" text.
   ============================================================================ */

export interface WidgetCardProps {
  title: string;
  /** Number badge next to the title. Hidden when 0 or undefined. */
  count?: number;
  /** Element on the right of the header, for example a "View all" link. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Soft-black container with a title row. Dark in both themes. */
export function WidgetCard({ title, count, action, children, className }: WidgetCardProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn('surface-dark flex min-w-0 flex-col rounded-container bg-soft-black p-5 text-white sm:p-6', className)}
    >
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <h3 id={headingId} className="truncate text-lg font-semibold tracking-display">
            {title}
          </h3>
          {count !== undefined && count > 0 && (
            <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-semibold leading-none text-accent-ink tabular">
              {count}
            </span>
          )}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** "View all" link for the header of a WidgetCard. */
export function WidgetLink({ href, children }: { href: string; children?: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-1 rounded-full text-sm font-medium text-muted transition-colors duration-300 ease-out-expo hover:text-accent"
    >
      {children ?? t('actions.viewAll')}
      <ArrowUpRight className="size-4" aria-hidden="true" />
    </Link>
  );
}

export interface WidgetStateProps {
  tone: 'empty' | 'error';
  title: string;
  text?: string;
  /** Shows a retry button (error state). */
  onRetry?: () => void;
}

/** Friendly empty or error message inside a widget. */
export function WidgetState({ tone, title, text, onRetry }: WidgetStateProps) {
  const isError = tone === 'error';
  const Icon = isError ? AlertTriangle : CircleCheck;

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-tile px-4 py-8 text-center"
    >
      <span
        aria-hidden="true"
        className={cn('flex size-12 items-center justify-center rounded-full', isError ? 'bg-danger/15 text-danger' : 'bg-accent/15 text-accent')}
      >
        <Icon className="size-6" />
      </span>
      <p className="font-semibold">{title}</p>
      {text && <p className="max-w-xs text-sm text-muted">{text}</p>}
      {isError && onRetry && (
        <Button variant="secondary" size="sm" arrow={false} icon={<RefreshCw />} onClick={onRetry}>
          {t('actions.retry')}
        </Button>
      )}
    </div>
  );
}

/** Shimmer rows shown while a list widget loads. */
export function WidgetRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-3 rounded-2xl bg-tile p-3">
          <span className="skeleton size-11 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="skeleton h-4 w-2/5 rounded-full" />
            <span className="skeleton h-3 w-1/4 rounded-full" />
          </div>
          <span className="skeleton h-9 w-20 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** Current time that updates every minute. It is null until the page has mounted, so server and client markup match. */
export function useNow(intervalMs = 60_000): Date | null {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return now;
}

const relativeFormatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const AGO_UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

/**
 * "5 minutes ago", "yesterday" ... in English. Use it together with useNow().
 * The third argument is ignored. It only exists so callers that still pass a language keep compiling until they are migrated.
 */
export function formatTimeAgo(input: DateInput, now: Date, _legacyLang?: unknown): string {
  void _legacyLang;
  const date = toDate(input);
  if (!date) return '-';

  const formatter = relativeFormatter;
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const absolute = Math.abs(seconds);

  if (absolute < 45) return formatter.format(0, 'second');
  for (const [unit, size] of AGO_UNITS) {
    if (absolute >= size) return formatter.format(Math.round(seconds / size), unit);
  }
  return formatter.format(Math.round(seconds / 60), 'minute');
}

/** "today", "yesterday", "3 days ago" for a number of whole days in the past. The second argument is ignored (see formatTimeAgo). */
export function formatDaysAgo(days: number, _legacyLang?: unknown): string {
  void _legacyLang;
  return relativeFormatter.format(-Math.max(0, Math.round(days)), 'day');
}
