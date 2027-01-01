'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CalendarClock, MoonStar } from 'lucide-react';
import { BATCH_AUDIENCE_LABELS, GYM_SESSIONS, GYM_WORKING_DAYS, WEEKDAYS } from '@/constants/config';
import { cn, formatClock, getKarachiParts } from '@/lib/utils';
import type { BatchAudience, MemberType, Weekday } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

export type TimingTab = 'gym' | 'karate';

/** The fields of a batch the timetable needs. A full Batch row fits this shape. */
export interface TimingBatch {
  id: string;
  name: string;
  type: MemberType;
  audience: BatchAudience;
  days: readonly Weekday[];
  /** "HH:MM" 24 hour (a database "HH:MM:SS" value is fine too) */
  start_time: string;
  /** "HH:MM" 24 hour. Earlier than start_time means the batch ends after midnight. */
  end_time: string;
  /** Missing means active. Inactive batches are never shown. */
  is_active?: boolean;
}

export interface TimingsProps {
  /** Karate batches from the database. Built-in Fitness SCNZ timings are shown when empty or missing. */
  batches?: readonly TimingBatch[] | null;
  className?: string;
}

/** "Now" as seen in Asia/Karachi: weekday and minutes since midnight. */
interface KarachiNow {
  day: Weekday;
  dayIndex: number;
  minutes: number;
}

/** What the live status line says about one tab. */
interface TabStatus {
  open: boolean;
  /** Time the current batch ends, when open. */
  closesAt: string | null;
  /** Next start, when closed. */
  next: { start: string; dayOffset: number; day: Weekday } | null;
}

/* ------------------------------ Text ------------------------------ */

const TEXT = {
  label: 'Schedule',
  title: 'Find your time',
  tabGym: 'Gym',
  tabKarate: 'Karate batches',
  openNow: 'Open now',
  closed: 'Closed',
  days: 'Days',
  empty: 'Timings will be announced soon.',
  gymAudience: 'Men',
  endsNextDay: 'Ends next day',
  sundayClosed: 'Sunday: Closed',
  opensTomorrow: 'tomorrow',
  opensToday: 'today',
  closesAt: 'Closes at',
  opensAt: 'Opens',
  gymIntro: 'The gym is for men. Two sessions every day from Monday to Saturday.',
  karateIntro: 'Boys, girls, men and women train karate. Pick the batch that suits you.',
} as const;

const WEEKDAY_LABELS: Readonly<Record<Weekday, string>> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

/* ------------------------------ Constants ------------------------------ */

const TABS: readonly TimingTab[] = ['gym', 'karate'];

/** Index 0 is Sunday, like Date.getUTCDay(). */
const DAY_BY_INDEX: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const CLOCK_REFRESH_MS = 30_000;
const MINUTES_PER_DAY = 1440;

/** The gym tab is always built from GYM_SESSIONS, the single source of truth for gym hours. */
const GYM_BATCHES: readonly TimingBatch[] = GYM_SESSIONS.map((session) => ({
  id: `gym-${session.key}`,
  name: `Gym ${session.label}`,
  type: 'gym',
  audience: 'male',
  days: GYM_WORKING_DAYS,
  start_time: session.start,
  end_time: session.end,
}));

/** Karate timings shown until the database has batches. Matches the batches in seed.sql. */
const FALLBACK_KARATE_BATCHES: readonly TimingBatch[] = [
  {
    id: 'demo-karate-evening',
    name: 'Karate Evening',
    type: 'karate',
    audience: 'mixed',
    days: ['mon', 'wed', 'fri'],
    start_time: '17:00',
    end_time: '19:00',
  },
];

/* ------------------------------ Helpers ------------------------------ */

/** Minutes since midnight from "HH:MM" or "HH:MM:SS". Returns null for anything else. */
function toMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/** Current weekday and time in Asia/Karachi, whatever the visitor's own time zone is. */
function readKarachiNow(): KarachiNow | null {
  const parts = getKarachiParts(new Date());
  if (!parts) return null;
  const dayIndex = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const day = DAY_BY_INDEX[dayIndex];
  if (!day) return null;
  return { day, dayIndex, minutes: parts.hour * 60 + parts.minute };
}

/** A batch whose end clock time is earlier than its start passes midnight and ends the next day. */
function endsNextDay(batch: TimingBatch): boolean {
  const start = toMinutes(batch.start_time);
  const end = toMinutes(batch.end_time);
  return start !== null && end !== null && end < start;
}

/**
 * Is the batch running right now (Asia/Karachi)?
 * A batch that passes midnight belongs to the day it STARTED on, so between 00:00 and its end time
 * it is open only when the PREVIOUS day is one of its days (Sunday 00:30 is open after Saturday evening,
 * Monday 00:30 is closed after Sunday).
 */
function isOpenNow(batch: TimingBatch, now: KarachiNow | null): boolean {
  if (!now) return false;
  const start = toMinutes(batch.start_time);
  const end = toMinutes(batch.end_time);
  if (start === null || end === null || start === end) return false;

  if (end > start) {
    return batch.days.includes(now.day) && now.minutes >= start && now.minutes < end;
  }

  const previousDay = DAY_BY_INDEX[(now.dayIndex + 6) % 7];
  const startedToday = batch.days.includes(now.day) && now.minutes >= start;
  const startedYesterday = previousDay !== undefined && batch.days.includes(previousDay) && now.minutes < end;
  return startedToday || startedYesterday;
}

/** Live status for a list of batches: closing time when open, otherwise the next start within a week. */
function readTabStatus(batches: readonly TimingBatch[], now: KarachiNow | null): TabStatus | null {
  if (!now) return null;

  const running = batches.find((batch) => isOpenNow(batch, now));
  if (running) return { open: true, closesAt: running.end_time, next: null };

  let best: { start: string; dayOffset: number; day: Weekday; distance: number } | null = null;
  for (const batch of batches) {
    const start = toMinutes(batch.start_time);
    if (start === null) continue;
    for (let offset = 0; offset <= 7; offset += 1) {
      const day = DAY_BY_INDEX[(now.dayIndex + offset) % 7];
      if (!day || !batch.days.includes(day)) continue;
      const distance = offset * MINUTES_PER_DAY + start - now.minutes;
      if (distance <= 0) continue;
      if (!best || distance < best.distance) best = { start: batch.start_time, dayOffset: offset, day, distance };
      break;
    }
  }

  return { open: false, closesAt: null, next: best ? { start: best.start, dayOffset: best.dayOffset, day: best.day } : null };
}

function describeStatus(status: TabStatus): string {
  if (status.open) return `${TEXT.openNow}. ${TEXT.closesAt} ${formatClock(status.closesAt)}`;
  if (!status.next) return TEXT.closed;
  const when =
    status.next.dayOffset === 0
      ? TEXT.opensToday
      : status.next.dayOffset === 1
        ? TEXT.opensTomorrow
        : WEEKDAY_LABELS[status.next.day];
  return `${TEXT.closed}. ${TEXT.opensAt} ${when} at ${formatClock(status.next.start)}`;
}

function sortByStart(batches: readonly TimingBatch[]): TimingBatch[] {
  return [...batches].sort((a, b) => (toMinutes(a.start_time) ?? 0) - (toMinutes(b.start_time) ?? 0));
}

/* ------------------------------ Status badge ------------------------------ */

interface StatusBadgeProps {
  open: boolean;
  label: string;
}

/** Lime pulsing dot for "Open now", a quiet gray dot for "Closed". Colour is never the only signal: the label is always shown. */
function StatusBadge({ open, label }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold leading-none',
        open ? 'bg-accent text-accent-ink' : 'border border-white/15 text-muted-gray',
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-2 rounded-full', open ? 'animate-pulse-lime bg-accent-ink' : 'bg-muted-gray')}
      />
      {label}
    </span>
  );
}

/* ------------------------------ Batch card ------------------------------ */

interface TimingCardProps {
  batch: TimingBatch;
  now: KarachiNow | null;
  audienceLabel: string;
}

function TimingCard({ batch, now, audienceLabel }: TimingCardProps) {
  const open = isOpenNow(batch, now);
  const nextDay = endsNextDay(batch);

  return (
    <li className="bento flex flex-col gap-6 p-6 hover:-translate-y-1 hover:scale-100 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-xl font-semibold tracking-display text-white">{batch.name}</h3>
          <span className="text-sm text-muted-gray">{audienceLabel}</span>
        </div>
        {now ? <StatusBadge open={open} label={open ? TEXT.openNow : TEXT.closed} /> : null}
      </div>

      <div className="flex flex-col gap-2">
        <p className="font-mono text-3xl font-semibold leading-none tracking-display text-white sm:text-4xl">
          <span className={cn(open && 'text-accent')}>{formatClock(batch.start_time)}</span>
          <span className="px-2 text-muted-gray">-</span>
          <span className={cn(open && 'text-accent')}>{formatClock(batch.end_time)}</span>
        </p>
        {nextDay ? (
          <p className="inline-flex items-center gap-1.5 text-sm text-muted-gray">
            <MoonStar aria-hidden="true" className="size-4 shrink-0" />
            {TEXT.endsNextDay}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-gray">{TEXT.days}</span>
        <ul className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((day) => {
            const on = batch.days.includes(day);
            const today = now?.day === day;
            return (
              <li
                key={day}
                className={cn(
                  'rounded-full px-3 py-1.5 text-xs font-semibold leading-none',
                  on ? 'bg-white text-near-black' : 'border border-white/10 text-muted-gray line-through',
                  today && 'ring-2 ring-accent ring-offset-2 ring-offset-tile',
                )}
              >
                {WEEKDAY_LABELS[day]}
              </li>
            );
          })}
        </ul>
      </div>
    </li>
  );
}

/* ------------------------------ Timings ------------------------------ */

/** Timetable with Gym and Karate tabs and a live "Open now" indicator in Asia/Karachi time. */
export function Timings({ batches, className }: TimingsProps) {
  const reduceMotion = useReducedMotion();
  const [tab, setTab] = useState<TimingTab>('gym');
  // Starts as null on the server and the client, so there is no hydration gap. Filled after mount.
  const [now, setNow] = useState<KarachiNow | null>(null);

  useEffect(() => {
    setNow(readKarachiNow());
    const timer = window.setInterval(() => setNow(readKarachiNow()), CLOCK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  const byTab = useMemo<Record<TimingTab, TimingBatch[]>>(() => {
    const karate = (batches ?? []).filter((batch) => batch.type === 'karate' && batch.is_active !== false);
    return {
      gym: sortByStart(GYM_BATCHES),
      karate: sortByStart(karate.length > 0 ? karate : FALLBACK_KARATE_BATCHES),
    };
  }, [batches]);

  const status = useMemo<Record<TimingTab, TabStatus | null>>(
    () => ({ gym: readTabStatus(byTab.gym, now), karate: readTabStatus(byTab.karate, now) }),
    [byTab, now],
  );

  const tabLabel = (key: TimingTab): string => (key === 'gym' ? TEXT.tabGym : TEXT.tabKarate);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: TimingTab): void => {
    const index = TABS.indexOf(current);
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TABS.length - 1;
    else return;

    event.preventDefault();
    const next = TABS[nextIndex];
    if (!next) return;
    setTab(next);
    document.getElementById(`timings-tab-${next}`)?.focus();
  };

  const visible = byTab[tab];
  const tabStatus = status[tab];
  const gymSessions = GYM_SESSIONS;
  const breakStart = gymSessions.find((session) => session.key === 'morning')?.end;
  const breakEnd = gymSessions.find((session) => session.key === 'evening')?.start;

  return (
    <section id="schedule" aria-labelledby="timings-title" className={cn('bg-white text-near-black', className)}>
      <div className="mx-auto max-w-content px-4 pb-20 sm:px-6 sm:pb-28 lg:px-8 lg:pb-36">
        <header className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col items-start gap-5">
            <span className="pill-label text-near-black">{TEXT.label}</span>
            <h2
              id="timings-title"
              className="max-w-2xl text-balance text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display"
            >
              {TEXT.title}
            </h2>
            <p className="max-w-xl text-base text-near-black/70">{tab === 'gym' ? TEXT.gymIntro : TEXT.karateIntro}</p>
          </div>

          {/* Tabs */}
          <div
            role="tablist"
            aria-label={TEXT.title}
            className="flex w-full gap-1 rounded-full border border-near-black/15 p-1 sm:w-fit"
          >
            {TABS.map((key) => {
              const active = tab === key;
              return (
                <button suppressHydrationWarning
                  key={key}
                  id={`timings-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls="timings-panel"
                  tabIndex={active ? 0 : -1}
                  onClick={() => setTab(key)}
                  onKeyDown={(event) => onTabKeyDown(event, key)}
                  className={cn(
                    'relative flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors duration-300 ease-out-expo sm:flex-none sm:px-6',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-near-black',
                    active ? 'text-white' : 'text-near-black hover:bg-near-black/5',
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="timings-tab-pill"
                      transition={{ duration: reduceMotion ? 0 : 0.5, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute inset-0 rounded-full bg-near-black"
                    />
                  ) : null}
                  <span className="relative">{tabLabel(key)}</span>
                  {status[key]?.open ? (
                    <span className="relative flex items-center" title={TEXT.openNow}>
                      <span aria-hidden="true" className="size-2 rounded-full bg-accent ring-1 ring-near-black/40" />
                      <span className="sr-only">{TEXT.openNow}</span>
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </header>

        {/* Panel */}
        <motion.div
          key={tab}
          id="timings-panel"
          role="tabpanel"
          aria-labelledby={`timings-tab-${tab}`}
          className="mt-10 sm:mt-14"
          initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          {tabStatus ? (
            <p
              aria-live="polite"
              className="mb-5 inline-flex items-center gap-2 rounded-full bg-near-black/5 px-4 py-2 text-sm font-medium text-near-black"
            >
              <span
                aria-hidden="true"
                className={cn('size-2 rounded-full', tabStatus.open ? 'bg-near-black' : 'bg-muted-gray')}
              />
              {describeStatus(tabStatus)}
            </p>
          ) : null}

          {visible.length === 0 ? (
            <div className="flex min-h-[12rem] flex-col items-center justify-center gap-3 rounded-card border border-dashed border-near-black/20 p-8 text-center">
              <CalendarClock aria-hidden="true" strokeWidth={1.25} className="size-10 text-muted-gray" />
              <p className="text-base text-muted-gray">{TEXT.empty}</p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {visible.map((batch) => (
                <TimingCard
                  key={batch.id}
                  batch={batch}
                  now={now}
                  audienceLabel={tab === 'gym' ? TEXT.gymAudience : BATCH_AUDIENCE_LABELS[batch.audience]}
                />
              ))}
            </ul>
          )}

          {tab === 'gym' ? (
            <ul className="mt-3 flex flex-wrap gap-2 text-sm text-near-black/70">
              {breakStart && breakEnd ? (
                <li className="rounded-full border border-near-black/15 px-4 py-2">
                  {TEXT.closed} {formatClock(breakStart)} - {formatClock(breakEnd)}
                </li>
              ) : null}
              <li className="rounded-full border border-near-black/15 px-4 py-2">{TEXT.sundayClosed}</li>
            </ul>
          ) : null}
        </motion.div>
      </div>
    </section>
  );
}

export default Timings;
