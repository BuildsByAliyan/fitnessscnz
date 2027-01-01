'use client';

import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Badge } from '@/components/ui/Badge';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { WidgetCard, WidgetLink, WidgetRowsSkeleton, WidgetState } from '@/components/dashboard/StatCard';
import { t } from '@/constants/translations';
import { useAttendance, useNow as useTick, type InsideNowLive } from '@/hooks/useAttendance';
import { formatRunningTimer } from '@/lib/attendance';
import { cn, formatTime } from '@/lib/utils';
import type { MemberType } from '@/types/member';

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface LiveInsideListProps {
  /** gym_id of the logged-in user. Nothing is loaded until it is known. */
  gymId: string;
  /** Show only one section. Default "all". */
  section?: 'all' | MemberType;
  /** Link of "View all". Default /attendance. */
  viewAllHref?: string;
  /** Height of the scroll area before the list scrolls. Default 26rem. */
  maxHeight?: string;
  className?: string;
}

/**
 * Running timer "01:25:09". Only this small element re-renders every second.
 * It counts from the real check-in instant, so it stays correct past midnight (a visit that starts at 11:30 PM
 * shows 01:00:00 at 12:30 AM) and the hours simply keep growing.
 */
function RunningTimer({ checkIn }: { checkIn: string }) {
  const nowMs = useTick(1000);
  return (
    <span className="font-mono text-base font-semibold tabular text-accent">
      {formatRunningTimer(checkIn, new Date(nowMs))}
    </span>
  );
}

function InsideRow({ person, index }: { person: InsideNowLive; index: number }) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.li
      layout={reduceMotion ? false : 'position'}
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.45, delay: Math.min(index, 8) * 0.05, ease: EASE_OUT_EXPO }}
      className="flex items-center gap-3 rounded-2xl bg-tile p-3"
    >
      <MemberAvatar name={person.name} photoUrl={person.photo_url} />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/members/${person.member_id}`}
            className="truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {person.name}
          </Link>
          <Badge size="sm" variant={person.type === 'karate' ? 'active' : 'info'}>
            {t(person.type === 'karate' ? 'terms.karate' : 'terms.gym')}
          </Badge>
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          <span className="font-mono">{person.roll_no}</span>
          <span aria-hidden="true">·</span>
          <span>{t('dashboard.lists.insideSince', { time: formatTime(person.check_in_time) })}</span>
        </p>
      </div>

      <RunningTimer checkIn={person.check_in_time} />
    </motion.li>
  );
}

/**
 * "Inside the gym now": photo, name, check-in time and a running timer for everyone with an open visit.
 * Updates live through Supabase realtime (see useAttendance), so a scan at the gate shows up within a second or two.
 */
export function LiveInsideList({
  gymId,
  section = 'all',
  viewAllHref = '/attendance',
  maxHeight = '26rem',
  className,
}: LiveInsideListProps) {
  const { inside, loading, error, refresh } = useAttendance({ gymId });

  const visible = section === 'all' ? inside : inside.filter((person) => person.type === section);

  return (
    <WidgetCard
      title={t('dashboard.lists.liveInside')}
      count={loading || error ? undefined : visible.length}
      action={
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent animate-pulse-lime" />
          <WidgetLink href={viewAllHref} />
        </div>
      }
      className={className}
    >
      {loading ? (
        <WidgetRowsSkeleton rows={4} />
      ) : error ? (
        <WidgetState tone="error" title={t('states.error')} text={error} onRetry={() => void refresh()} />
      ) : visible.length === 0 ? (
        <WidgetState tone="empty" title={t('dashboard.lists.nobodyInside')} />
      ) : (
        <div
          role="region"
          aria-label={t('dashboard.lists.liveInside')}
          tabIndex={0}
          style={{ maxHeight }}
          className={cn(
            '-mr-1 overflow-y-auto rounded-2xl pr-1 outline-none',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          )}
        >
          <ul className="flex flex-col gap-2">
            <AnimatePresence initial={false}>
              {visible.map((person, index) => (
                <InsideRow key={person.attendance_id} person={person} index={index} />
              ))}
            </AnimatePresence>
          </ul>
        </div>
      )}
    </WidgetCard>
  );
}
