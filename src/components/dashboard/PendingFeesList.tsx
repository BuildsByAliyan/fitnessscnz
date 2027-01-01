'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { MessageCircle, Phone } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  WidgetCard,
  WidgetLink,
  WidgetRowsSkeleton,
  WidgetState,
} from '@/components/dashboard/StatCard';
import { t } from '@/constants/translations';
import { buildTelLink, buildWhatsAppLink, cn, formatPKR, initials } from '@/lib/utils';

/* ------------------------------ Types ------------------------------ */

/** One member with fees still to pay (one row of the "Fees due" list). */
export interface PendingFeeItem {
  member_id: string;
  name: string;
  roll_no: string;
  photo_url: string | null;
  phone: string;
  /** WhatsApp number. Falls back to the phone number. */
  whatsapp?: string | null;
  /** How many months are unpaid. */
  months_due: number;
  /** Total still owed, whole PKR. */
  amount: number;
}

export interface PendingFeesListProps {
  items: readonly PendingFeeItem[];
  loading?: boolean;
  /** Error message. Shows the error state instead of the list. */
  error?: string | null;
  onRetry?: () => void;
  /** Rows shown before "View all". Default 6. */
  limit?: number;
  /** Gym name used in the WhatsApp reminder text. */
  gymName?: string;
  /** Link of "View all". Default /fees. */
  viewAllHref?: string;
  className?: string;
}

/* ------------------------------ Avatar ------------------------------ */

/** Round member photo with initials as fallback. Also used by PendingAdmissions. */
export function MemberAvatar({
  name,
  photoUrl,
  className,
}: {
  name: string;
  photoUrl?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState<boolean>(false);
  const showPhoto = Boolean(photoUrl) && !failed;

  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-near-black text-sm font-semibold text-accent',
        className,
      )}
    >
      {showPhoto && photoUrl ? (
        // Photos come from the gym's own storage; the optimiser is skipped so any host works.
        <Image src={photoUrl} alt="" fill sizes="44px" unoptimized onError={() => setFailed(true)} className="object-cover" />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/* ------------------------------ Text ------------------------------ */

function monthsLabel(count: number): string {
  return count === 1 ? '1 month' : `${count} months`;
}

/** WhatsApp reminder, English only. Amounts are written as Rs. */
function reminderText(item: PendingFeeItem, gymName?: string): string {
  const amount = formatPKR(item.amount);
  const months = monthsLabel(item.months_due);
  return `Assalam o Alaikum ${item.name}, a friendly reminder that your fees of ${amount} for ${months} are pending${gymName ? ` at ${gymName}` : ''}. Please visit the reception. Thank you.`;
}

/* ------------------------------ Component ------------------------------ */

/** "Fees due" list: who owes how much, with call and WhatsApp buttons. */
export function PendingFeesList({
  items,
  loading = false,
  error = null,
  onRetry,
  limit = 6,
  gymName,
  viewAllHref = '/fees',
  className,
}: PendingFeesListProps) {
  const visible = items.slice(0, Math.max(1, limit));

  return (
    <WidgetCard
      title={t('dashboard.lists.feesDue')}
      count={loading || error ? undefined : items.length}
      action={<WidgetLink href={viewAllHref} />}
      className={className}
    >
      {loading ? (
        <WidgetRowsSkeleton />
      ) : error ? (
        <WidgetState tone="error" title={t('states.error')} text={error} onRetry={onRetry} />
      ) : visible.length === 0 ? (
        <WidgetState tone="empty" title={t('dashboard.lists.allClear')} />
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((item) => {
            const tel = buildTelLink(item.phone);
            const whatsapp = buildWhatsAppLink(item.whatsapp || item.phone, reminderText(item, gymName));

            return (
              <li
                key={item.member_id}
                className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3 sm:flex-nowrap"
              >
                <MemberAvatar name={item.name} photoUrl={item.photo_url} />

                <div className="min-w-0 flex-1">
                  <Link
                    href={`/members/${item.member_id}`}
                    className="block truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {item.name}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                    <span className="font-mono">{item.roll_no}</span>
                    <span aria-hidden="true">·</span>
                    <span>{monthsLabel(item.months_due)}</span>
                  </p>
                </div>

                <p className="font-mono text-base font-semibold tabular text-danger">
                  {formatPKR(item.amount)}
                </p>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    iconOnly
                    size="sm"
                    variant="secondary"
                    icon={<Phone />}
                    aria-label={`${t('actions.call')}: ${item.name}`}
                    href={tel ?? undefined}
                    disabled={tel === null}
                    magnetic={false}
                  />
                  <Button
                    iconOnly
                    size="sm"
                    variant="secondary"
                    icon={<MessageCircle />}
                    aria-label={`${t('actions.whatsapp')}: ${item.name}`}
                    href={whatsapp ?? undefined}
                    target="_blank"
                    disabled={whatsapp === null}
                    magnetic={false}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </WidgetCard>
  );
}
