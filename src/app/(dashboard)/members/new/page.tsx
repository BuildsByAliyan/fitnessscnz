'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Banknote, CheckCircle2, ChevronRight, IdCard, MessageCircle, RefreshCw, ShieldAlert, UserPlus, UserRound } from 'lucide-react';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { MemberForm } from '@/components/forms/MemberForm';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { MEMBER_TYPE_LABELS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { firstMonthAmount } from '@/lib/fees';
import { buildWhatsAppLink, formatDate, formatPKR } from '@/lib/utils';
import type { Batch, Member, Package } from '@/types/member';

type LoadState = 'loading' | 'ready' | 'error';

/* ------------------------------ Small pieces ------------------------------ */

function PageHeader({ title, subtitle, backLabel }: { title: string; subtitle: string; backLabel: string }) {
  return (
    <header className="mb-6 flex flex-col gap-3 sm:mb-8">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
          <li>
            <Link
              href="/members"
              className="rounded-full transition-colors hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {backLabel}
            </Link>
          </li>
          <li aria-hidden="true">
            <ChevronRight className="size-4" />
          </li>
          <li aria-current="page" className="font-medium text-text">
            {title}
          </li>
        </ol>
      </nav>
      <div>
        <h1 className="text-balance text-3xl font-semibold tracking-display sm:text-4xl">{title}</h1>
        <p className="mt-2 max-w-2xl text-muted">{subtitle}</p>
      </div>
    </header>
  );
}

function FormSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite" aria-label="Loading the member form">
      {[240, 380, 220].map((height) => (
        <div key={height} className="skeleton" style={{ height }} />
      ))}
    </div>
  );
}

function MessagePanel({
  icon,
  title,
  body,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
      <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent [&>svg]:size-7">
        {icon}
      </span>
      <div className="max-w-md">
        <h2 className="text-xl font-semibold tracking-display">{title}</h2>
        <p className="mt-2 text-sm text-muted">{body}</p>
      </div>
      {children}
    </div>
  );
}

/* ------------------------------ Success view ------------------------------ */

function CreatedMember({
  member,
  gymName,
  firstPayment,
  onAddAnother,
}: {
  member: Member;
  gymName: string;
  /** First month incl. the admission fee, or null when the package is not known. */
  firstPayment: number | null;
  onAddAnother: () => void;
}) {
  const welcomeLink = useMemo<string | null>(() => {
    const message = [
      `Welcome to ${gymName}, ${member.name}!`,
      `Your roll number is ${member.roll_no}.`,
      member.expiry_date ? `Your membership is valid until ${formatDate(member.expiry_date)}.` : null,
      'Please bring your member card and scan it at the gate every visit. See you at the gym!',
    ]
      .filter((line): line is string => line !== null)
      .join(' ');
    return buildWhatsAppLink(member.whatsapp ?? member.phone, message);
  }, [gymName, member]);

  return (
    <div className="flex flex-col gap-5">
      <div
        role="status"
        className="flex items-start gap-3 rounded-3xl border border-accent/40 bg-accent/10 p-4 text-sm"
      >
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden="true" />
        <p>{t('members.rollAssigned', { roll: member.roll_no })}</p>
      </div>

      <section className="rounded-4xl border border-border/40 bg-surface p-6 sm:p-8" aria-label="New member">
        <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
          <MemberAvatar name={member.name} photoUrl={member.photo_url} className="size-24 text-2xl sm:size-28" />

          <div className="min-w-0 flex-1">
            <p className="font-mono text-4xl font-semibold tabular-nums text-accent sm:text-5xl">{member.roll_no}</p>
            <h2 className="mt-2 truncate text-2xl font-semibold tracking-display">{member.name}</h2>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted">
              <Badge variant="active" dot>
                {MEMBER_TYPE_LABELS[member.type]}
              </Badge>
              <span>Joined {formatDate(member.join_date)}</span>
              {member.expiry_date && <span>Valid until {formatDate(member.expiry_date)}</span>}
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          {/* Optional: the fees screen opens on the join month, where the first payment (admission + first month) is received. */}
          <Button
            href={`/fees?member=${member.id}&month=${Number(member.join_date.slice(5, 7))}&year=${Number(member.join_date.slice(0, 4))}`}
            variant="primary"
            size="lg"
            icon={<Banknote className="size-5" aria-hidden="true" />}
          >
            {firstPayment !== null ? `Receive first payment now (${formatPKR(firstPayment)})` : 'Receive first payment now'}
          </Button>
          <Button href={`/members/${member.id}/card`} variant="secondary" size="lg" arrow={false} magnetic={false} icon={<IdCard className="size-5" aria-hidden="true" />}>
            {t('members.card')}
          </Button>
          {welcomeLink ? (
            <Button
              href={welcomeLink}
              target="_blank"
              rel="noopener noreferrer"
              variant="secondary"
              size="lg"
              arrow={false}
              magnetic={false}
              icon={<MessageCircle className="size-5" aria-hidden="true" />}
            >
              {t('actions.whatsapp')} welcome
            </Button>
          ) : null}
          <Button
            href={`/members/${member.id}`}
            variant="secondary"
            size="lg"
            arrow={false}
            magnetic={false}
            icon={<UserRound className="size-5" aria-hidden="true" />}
          >
            {t('actions.viewProfile')}
          </Button>
          <Button type="button" variant="ghost" size="lg" arrow={false} magnetic={false} icon={<UserPlus className="size-5" aria-hidden="true" />} onClick={onAddAnother}>
            Add another member
          </Button>
        </div>

        {!welcomeLink && (
          <p className="mt-4 text-[13px] text-muted">
            The WhatsApp welcome message needs a valid phone number. Edit the member to add one.
          </p>
        )}
      </section>
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function NewMemberPage() {
  const router = useRouter();
  const { gym, profile, role, loading: authLoading, error: authError } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const [state, setState] = useState<LoadState>('loading');
  const [packages, setPackages] = useState<Package[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [created, setCreated] = useState<Member | null>(null);
  /** Changing the key gives the form a clean start for the next member. */
  const [formKey, setFormKey] = useState<number>(0);

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    setState('loading');

    const supabase = createClient();
    const [packagesResult, batchesResult] = await Promise.all([
      supabase.from('packages').select('*').eq('gym_id', gymId).eq('is_active', true).order('sort_order', { ascending: true }),
      supabase.from('batches').select('*').eq('gym_id', gymId).eq('is_active', true).order('start_time', { ascending: true }),
    ]);

    if (packagesResult.error || batchesResult.error) {
      setState('error');
      return;
    }
    setPackages((packagesResult.data ?? []) as Package[]);
    setBatches((batchesResult.data ?? []) as Batch[]);
    setState('ready');
  }, [gymId]);

  useEffect(() => {
    void load();
  }, [load]);

  const header = <PageHeader title={t('members.addTitle')} subtitle="Fill in the details. The roll number is created automatically." backLabel={t('members.title')} />;

  if (authLoading) {
    return (
      <>
        {header}
        <FormSkeleton />
      </>
    );
  }

  if (!profile || !gymId || authError) {
    return (
      <>
        {header}
        <MessagePanel
          icon={<ShieldAlert />}
          title="We could not check your account"
          body={authError ?? 'Please log in again to add members.'}
        >
          <Button href="/login" variant="primary" size="md">
            Log in
          </Button>
        </MessagePanel>
      </>
    );
  }

  if (role === 'trainer') {
    return (
      <>
        {header}
        <MessagePanel
          icon={<ShieldAlert />}
          title="Only the owner and reception can add members"
          body="Ask the owner or the receptionist to register this member."
        />
      </>
    );
  }

  if (created) {
    return (
      <>
        {header}
        <CreatedMember
          member={created}
          gymName={gym?.name ?? 'our gym'}
          firstPayment={(() => {
            const pkg = packages.find((item) => item.id === created.package_id);
            return pkg ? firstMonthAmount(pkg) : null;
          })()}
          onAddAnother={() => {
            setCreated(null);
            setFormKey((key) => key + 1);
          }}
        />
      </>
    );
  }

  if (state === 'loading') {
    return (
      <>
        {header}
        <FormSkeleton />
      </>
    );
  }

  if (state === 'error') {
    return (
      <>
        {header}
        <MessagePanel
          icon={<RefreshCw />}
          title="Could not load the form"
          body="The packages and batches did not load. Check your internet connection and try again."
        >
          <Button type="button" variant="primary" size="md" onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </MessagePanel>
      </>
    );
  }

  if (packages.length === 0) {
    return (
      <>
        {header}
        <MessagePanel
          icon={<UserPlus />}
          title="Add a package first"
          body="A member needs a package (for example Gym - Monthly) so the fee and expiry date can be set. The owner can add packages in Settings."
        >
          <Button href="/settings" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('nav.settings')}
          </Button>
        </MessagePanel>
      </>
    );
  }

  return (
    <>
      {header}
      <MemberForm
        key={formKey}
        mode="create"
        gymId={gymId}
        packages={packages}
        batches={batches}
        onSuccess={setCreated}
        onCancel={() => router.push('/members')}
      />
    </>
  );
}
