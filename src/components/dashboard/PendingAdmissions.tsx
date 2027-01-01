'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import { ConfirmModal } from '@/components/ui/Modal';
import {
  WidgetCard,
  WidgetLink,
  WidgetRowsSkeleton,
  WidgetState,
  formatTimeAgo,
  useNow,
} from '@/components/dashboard/StatCard';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { t } from '@/constants/translations';
import { formatDate } from '@/lib/utils';
import type { Gender, MemberType } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

/** One online admission waiting for a decision. */
export interface PendingAdmission {
  id: string;
  name: string;
  type: MemberType;
  /** Only karate applicants show a gender. Gym applicants are always male and never show it. */
  gender?: Gender | null;
  phone: string;
  photo_url: string | null;
  /** When the form was submitted (ISO, UTC). */
  created_at: string;
}

export interface AdmissionDecision {
  id: string;
  action: 'approve' | 'reject';
  /** Only for "reject". Optional here, the admissions page asks for it. */
  reason?: string;
}

export interface PendingAdmissionsProps {
  items: readonly PendingAdmission[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /**
   * Custom handler, for client parents that want to do the work themselves.
   * It may return the new roll number. Without it the widget sends PATCH /api/admissions
   * with { id, action, reason? } and expects { roll_no? } back.
   */
  onDecision?: (decision: AdmissionDecision) => Promise<{ roll_no?: string } | void>;
  /** Rows shown before "View all". Default 5. */
  limit?: number;
  /** Link of "View all". Default /admissions. */
  viewAllHref?: string;
  className?: string;
}

interface PendingAction {
  kind: 'approve' | 'reject';
  item: PendingAdmission;
}

/* ------------------------------ Request ------------------------------ */

function readString(data: unknown, key: string): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

async function sendDecision(decision: AdmissionDecision, fallbackError: string): Promise<{ roll_no?: string }> {
  const response = await fetch('/api/admissions', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(decision),
  });
  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) throw new Error(readString(data, 'error') ?? fallbackError);
  return { roll_no: readString(data, 'roll_no') };
}

/* ------------------------------ Component ------------------------------ */

/** Online admissions queue: approve or reject each applicant after a confirmation. */
export function PendingAdmissions({
  items,
  loading = false,
  error = null,
  onRetry,
  onDecision,
  limit = 5,
  viewAllHref = '/admissions',
  className,
}: PendingAdmissionsProps) {
  const router = useRouter();
  const now = useNow();

  const [action, setAction] = useState<PendingAction | null>(null);
  const [reason, setReason] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  /** Decided rows disappear at once, before the server data is refreshed. */
  const [decidedIds, setDecidedIds] = useState<ReadonlySet<string>>(new Set());

  const open = items.filter((item) => !decidedIds.has(item.id));
  const visible = open.slice(0, Math.max(1, limit));

  const closeDialog = (): void => {
    if (busy) return;
    setAction(null);
    setReason('');
  };

  const confirm = async (): Promise<void> => {
    if (!action || busy) return;
    const { kind, item } = action;
    const decision: AdmissionDecision = {
      id: item.id,
      action: kind,
      ...(kind === 'reject' && reason.trim() ? { reason: reason.trim() } : {}),
    };

    setBusy(true);
    try {
      const result = onDecision ? await onDecision(decision) : await sendDecision(decision, t('states.error'));
      const roll = result && 'roll_no' in result ? result.roll_no : undefined;

      setDecidedIds((previous) => new Set(previous).add(item.id));
      toast.success(kind === 'approve' ? (roll ? t('admissions.approved', { roll }) : t('states.saved')) : t('admissions.rejected'));
      setAction(null);
      setReason('');
      router.refresh();
    } catch (caught) {
      toast.error(caught instanceof Error && caught.message ? caught.message : t('states.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <WidgetCard
        title={t('dashboard.lists.pendingAdmissions')}
        count={loading || error ? undefined : open.length}
        action={<WidgetLink href={viewAllHref} />}
        className={className}
      >
        {loading ? (
          <WidgetRowsSkeleton rows={3} />
        ) : error ? (
          <WidgetState tone="error" title={t('states.error')} text={error} onRetry={onRetry} />
        ) : visible.length === 0 ? (
          <WidgetState tone="empty" title={t('admissions.none')} />
        ) : (
          <ul className="flex flex-col gap-2">
            {visible.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3 sm:flex-nowrap">
                <MemberAvatar name={item.name} photoUrl={item.photo_url} />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={viewAllHref}
                      className="truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {item.name}
                    </Link>
                    <Badge size="sm" variant={item.type === 'karate' ? 'active' : 'info'}>
                      {t(item.type === 'karate' ? 'terms.karate' : 'terms.gym')}
                    </Badge>
                    {item.type === 'karate' && item.gender ? (
                      <Badge size="sm" variant="frozen">
                        {t(item.gender === 'female' ? 'terms.female' : 'terms.male')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                    <span className="font-mono">{item.phone}</span>
                    <span aria-hidden="true">·</span>
                    {/* Before mount the date is shown, so server and client markup are identical. */}
                    <span>{now ? formatTimeAgo(item.created_at, now) : formatDate(item.created_at)}</span>
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    arrow={false}
                    icon={<Check />}
                    magnetic={false}
                    disabled={busy}
                    onClick={() => setAction({ kind: 'approve', item })}
                  >
                    {t('actions.approve')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    arrow={false}
                    icon={<X />}
                    magnetic={false}
                    disabled={busy}
                    onClick={() => setAction({ kind: 'reject', item })}
                  >
                    {t('actions.reject')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </WidgetCard>

      <ConfirmModal
        open={action !== null}
        onClose={closeDialog}
        onConfirm={confirm}
        loading={busy}
        destructive={action?.kind === 'reject'}
        title={
          action?.kind === 'reject'
            ? `${t('actions.reject')}: ${action.item.name}`
            : `${t('admissions.approveTitle')}: ${action?.item.name ?? ''}`
        }
        description={action?.kind === 'approve' ? t('admissions.pendingHint') : undefined}
        confirmLabel={action?.kind === 'reject' ? t('actions.reject') : t('actions.approve')}
      >
        {action?.kind === 'reject' && (
          <Textarea
            label={t('fields.reason')}
            rows={3}
            value={reason}
            maxLength={300}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </ConfirmModal>
    </>
  );
}
