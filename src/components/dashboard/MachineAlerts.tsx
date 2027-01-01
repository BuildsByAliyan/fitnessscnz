'use client';

import Link from 'next/link';
import { Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import {
  WidgetCard,
  WidgetLink,
  WidgetRowsSkeleton,
  WidgetState,
  formatDaysAgo,
  useNow,
} from '@/components/dashboard/StatCard';
import { t } from '@/constants/translations';
import { cn, daysBetween, formatDate } from '@/lib/utils';
import type { MachineAlert } from '@/types/machine';

export interface MachineAlertsProps {
  /** Machines that are not in good condition. Machines marked "good" are ignored. */
  alerts: readonly MachineAlert[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Rows shown before "View all". Default 5. */
  limit?: number;
  /** Link of "View all". Default /machines. */
  viewAllHref?: string;
  className?: string;
}

/** Broken machines first, then the ones waiting longest. */
function sortAlerts(alerts: readonly MachineAlert[]): MachineAlert[] {
  return alerts
    .filter((alert) => alert.condition !== 'good')
    .sort((a, b) => {
      if (a.condition !== b.condition) return a.condition === 'broken' ? -1 : 1;
      return (a.reported_date ?? '9999-12-31').localeCompare(b.reported_date ?? '9999-12-31');
    });
}

/** Broken and needs-repair machines with their condition, the problem and how long ago it was reported. */
export function MachineAlerts({
  alerts,
  loading = false,
  error = null,
  onRetry,
  limit = 5,
  viewAllHref = '/machines',
  className,
}: MachineAlertsProps) {
  const now = useNow(60 * 60 * 1000);
  const sorted = sortAlerts(alerts);
  const visible = sorted.slice(0, Math.max(1, limit));

  return (
    <WidgetCard
      title={t('dashboard.lists.machineAlerts')}
      count={loading || error ? undefined : sorted.length}
      action={<WidgetLink href={viewAllHref} />}
      className={className}
    >
      {loading ? (
        <WidgetRowsSkeleton rows={3} />
      ) : error ? (
        <WidgetState tone="error" title={t('states.error')} text={error} onRetry={onRetry} />
      ) : visible.length === 0 ? (
        <WidgetState tone="empty" title={t('machines.allGood')} />
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((alert) => {
            const broken = alert.condition === 'broken';
            // Before mount the date itself is shown, so server and client markup are identical.
            const reported = alert.reported_date
              ? now
                ? formatDaysAgo(daysBetween(alert.reported_date, now))
                : formatDate(alert.reported_date)
              : null;

            return (
              <li key={alert.machine_id}>
                <Link
                  href={`/machines/${alert.machine_id}`}
                  className="flex items-center gap-3 rounded-2xl bg-tile p-3 transition-colors duration-300 ease-out-expo hover:bg-border/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-11 shrink-0 items-center justify-center rounded-full',
                      broken ? 'bg-danger/15 text-danger' : 'bg-warning/15 text-warning',
                    )}
                  >
                    <Wrench className="size-5" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{alert.name}</p>
                    <p className="mt-0.5 truncate text-[13px] text-muted">
                      {alert.issue ?? t('machines.stillOpen')}
                      {reported && <span> · {reported}</span>}
                    </p>
                  </div>

                  <Badge variant={broken ? 'inactive' : 'partial'} size="sm" dot>
                    {t(broken ? 'status.machine.broken' : 'status.machine.needs_repair')}
                  </Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </WidgetCard>
  );
}
