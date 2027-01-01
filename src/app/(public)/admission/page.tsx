'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CalendarCheck, Clock, IdCard, MessageCircle, PhoneCall, RefreshCw, Wallet } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AdmissionForm,
  type AdmissionBatchOption,
  type AdmissionPackageOption,
} from '@/components/forms/AdmissionForm';
import { Navbar } from '@/components/layout/Navbar';
import { Button } from '@/components/ui/Button';
import { GYM_HOURS_TEXT, GYM_PRICING, MEMBER_TYPES } from '@/constants/config';
import { createClient } from '@/lib/supabase/client';
import { buildTelLink, buildWhatsAppLink, formatPKR } from '@/lib/utils';
import type { Gym, MemberType } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

type AdmissionGym = Pick<Gym, 'slug' | 'name' | 'logo_url' | 'phone' | 'whatsapp'>;

interface PackageRow {
  id: string;
  name: string;
  type: string;
  duration_months: number;
  price: number;
}

interface BatchRow {
  id: string;
  name: string;
  type: string;
  start_time: string | null;
  end_time: string | null;
}

interface AdmissionData {
  gym: AdmissionGym | null;
  packages: AdmissionPackageOption[];
  batches: AdmissionBatchOption[];
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: AdmissionData };

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const GYM_SLUG = process.env.NEXT_PUBLIC_DEFAULT_GYM_SLUG || 'fitness-scnz';

/** Labels that have no dictionary key. */
const COPY = {
  title: 'Join {gym}',
  subtitle: 'Apply online in two minutes. No payment now.',
  journeyTitle: 'How it works',
  journey: ['Apply online', 'We call you', 'Pay and get your card'],
  benefitsTitle: 'Good to know',
  benefits: [
    'We call or WhatsApp you within one working day',
    `Gym: ${formatPKR(GYM_PRICING.firstPayment)} to join (admission + first month), then ${formatPKR(GYM_PRICING.monthlyFee)} per month. Pay at the gym, not online`,
    GYM_HOURS_TEXT,
    'QR smart-entry card and WhatsApp receipts',
  ],
  helpTitle: 'Need help?',
  helpText: 'Prefer to talk? Call or message us and we will fill it in with you.',
  call: 'Call the gym',
  chat: 'WhatsApp',
  waMessage: 'Hello {gym}, I need help with the admission form.',
  loadFailed: 'We could not load the form',
  loadFailedHint: 'Check your internet connection and try again.',
  retry: 'Try again',
  noPackages: 'Online admission is not open right now',
  noPackagesHint: 'Please call or message the gym and we will add you.',
  formLabel: 'Admission form',
} as const;

const BENEFIT_ICONS: readonly ReactNode[] = [
  <PhoneCall key="call" aria-hidden="true" className="size-5" />,
  <Wallet key="fee" aria-hidden="true" className="size-5" />,
  <Clock key="hours" aria-hidden="true" className="size-5" />,
  <IdCard key="card" aria-hidden="true" className="size-5" />,
];

/* ------------------------------ Data ------------------------------ */

function isMemberType(value: string): value is MemberType {
  return (MEMBER_TYPES as readonly string[]).includes(value);
}

/** Reads the gym, active packages and batches from the public views (readable without login). */
async function loadAdmissionData(): Promise<AdmissionData> {
  const supabase = createClient();
  const [gymResult, packageResult, batchResult] = await Promise.all([
    supabase.from('v_public_gyms').select('slug, name, logo_url, phone, whatsapp').eq('slug', GYM_SLUG).maybeSingle(),
    supabase
      .from('v_public_packages')
      .select('id, name, type, duration_months, price')
      .eq('gym_slug', GYM_SLUG)
      .order('sort_order', { ascending: true }),
    supabase
      .from('v_public_batches')
      .select('id, name, type, start_time, end_time')
      .eq('gym_slug', GYM_SLUG)
      .order('start_time', { ascending: true }),
  ]);

  // The packages are the heart of the form: without them the page is an error, not an empty form.
  if (packageResult.error) throw new Error(packageResult.error.message);

  const packages: AdmissionPackageOption[] = ((packageResult.data ?? []) as PackageRow[]).flatMap((row) =>
    isMemberType(row.type)
      ? [{ id: row.id, name: row.name, type: row.type, duration_months: row.duration_months, price: row.price }]
      : [],
  );

  const batches: AdmissionBatchOption[] = ((batchResult.data ?? []) as BatchRow[]).flatMap((row) =>
    isMemberType(row.type)
      ? [{ id: row.id, name: row.name, type: row.type, start_time: row.start_time, end_time: row.end_time }]
      : [],
  );

  return { gym: (gymResult.data as AdmissionGym | null) ?? null, packages, batches };
}

/* ------------------------------ Pieces ------------------------------ */

function FormSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-hidden="true">
      <div className="skeleton h-3 w-full" />
      <div className="skeleton h-8 w-2/3" />
      {[0, 1, 2, 3].map((n) => (
        <div key={n} className="skeleton h-14 w-full" />
      ))}
      <div className="skeleton h-14 w-full" />
    </div>
  );
}

interface NoticeProps {
  title: string;
  hint: string;
  action?: ReactNode;
}

function Notice({ title, hint, action }: NoticeProps) {
  return (
    <div role="alert" className="flex min-h-[20rem] flex-col items-center justify-center gap-4 p-4 text-center">
      <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-near-black text-warning">
        <CalendarCheck className="size-7" />
      </span>
      <h2 className="text-xl font-semibold tracking-display text-white">{title}</h2>
      <p className="max-w-sm text-muted-gray">{hint}</p>
      {action}
    </div>
  );
}

/* ------------------------------ Content ------------------------------ */

function AdmissionContent() {
  const router = useRouter();
  const params = useSearchParams();
  const reduceMotion = useReducedMotion();
  const copy = COPY;

  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const packageParam = params.get('package');

  const load = useCallback(async (): Promise<void> => {
    setState({ status: 'loading' });
    try {
      setState({ status: 'ready', data: await loadAdmissionData() });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const gym = state.status === 'ready' ? state.data.gym : null;
  const gymName = gym?.name?.trim() || 'Fitness SCNZ';
  const callHref = buildTelLink(gym?.phone || gym?.whatsapp);
  const chatHref = buildWhatsAppLink(gym?.whatsapp || gym?.phone, copy.waMessage.replace('{gym}', gymName));

  // A package id from the pricing section is only used when it really exists, so a stale link never breaks the form.
  const initialPackageId =
    state.status === 'ready' && packageParam && state.data.packages.some((pkg) => pkg.id === packageParam)
      ? packageParam
      : null;

  const rise = {
    initial: { opacity: 0, y: reduceMotion ? 0 : 24 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: reduceMotion ? 0 : 0.7, ease: EASE },
  } as const;

  return (
    <>
      <Navbar variant="public" minimal gym={gym} />

      <main id="main" className="min-h-dvh bg-white px-2 pb-2 pt-24 sm:px-3 sm:pb-3 sm:pt-28">
        <div className="surface-dark mx-auto max-w-content rounded-4xl bg-soft-black p-3 text-white sm:p-4 lg:p-6">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
            {/* Side panel: benefits and contact */}
            <motion.aside {...rise} className="flex flex-col gap-3 lg:sticky lg:top-28 lg:self-start">
              <div className="flex flex-col gap-5 rounded-card bg-tile p-6 sm:p-8">
                <h1 className="text-[clamp(1.875rem,3.4vw,2.875rem)] font-semibold leading-[1.05] tracking-display text-balance">
                  {copy.title.replace('{gym}', gymName)}
                </h1>
                <p className="text-muted-gray">{copy.subtitle}</p>
              </div>

              <div className="flex flex-col gap-5 rounded-card bg-tile p-6 sm:p-8">
                <h2 className="pill-label w-fit text-white">{copy.journeyTitle}</h2>
                <ol className="flex flex-col gap-3 sm:flex-row sm:gap-2 lg:flex-col lg:gap-3">
                  {copy.journey.map((label, i) => (
                    <li key={label} className="flex flex-1 items-center gap-3">
                      <span
                        aria-hidden="true"
                        className={`flex size-8 shrink-0 items-center justify-center rounded-full font-mono text-sm font-semibold ${
                          i === 0 ? 'bg-accent text-accent-ink' : 'bg-near-black text-muted-gray'
                        }`}
                      >
                        {i + 1}
                      </span>
                      <span className="text-sm font-medium leading-snug text-white">{label}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="flex flex-col gap-5 rounded-card bg-tile p-6 sm:p-8">
                <h2 className="pill-label w-fit text-white">{copy.benefitsTitle}</h2>
                <ul className="flex flex-col gap-4">
                  {copy.benefits.map((benefit, i) => (
                    <li key={benefit} className="flex items-center gap-4">
                      <span
                        aria-hidden="true"
                        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-near-black text-accent"
                      >
                        {BENEFIT_ICONS[i]}
                      </span>
                      <span className="text-sm font-medium leading-snug text-white">{benefit}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Hidden while there is no phone or WhatsApp number, so the card is never an empty promise. */}
              {callHref || chatHref ? (
              <div className="flex flex-col gap-4 rounded-card bg-accent p-6 text-accent-ink sm:p-8">
                <h2 className="text-xl font-semibold tracking-display">{copy.helpTitle}</h2>
                <p className="text-sm text-accent-ink/80">{copy.helpText}</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  {callHref ? (
                    <Button
                      href={callHref}
                      variant="secondary"
                      size="md"
                      icon={<PhoneCall aria-hidden="true" className="size-4" />}
                    >
                      {copy.call}
                    </Button>
                  ) : null}
                  {chatHref ? (
                    <Button
                      href={chatHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      variant="white"
                      size="md"
                      icon={<MessageCircle aria-hidden="true" className="size-4" />}
                    >
                      {copy.chat}
                    </Button>
                  ) : null}
                </div>
              </div>
              ) : null}
            </motion.aside>

            {/* The form */}
            <motion.section
              {...rise}
              transition={{ ...rise.transition, delay: reduceMotion ? 0 : 0.1 }}
              aria-label={copy.formLabel}
              aria-busy={state.status === 'loading'}
              className="rounded-card bg-tile p-5 sm:p-8"
            >
              {state.status === 'loading' ? <FormSkeleton /> : null}

              {state.status === 'error' ? (
                <Notice
                  title={copy.loadFailed}
                  hint={copy.loadFailedHint}
                  action={
                    <Button
                      variant="primary"
                      size="md"
                      arrow={false}
                      icon={<RefreshCw aria-hidden="true" className="size-4" />}
                      onClick={() => void load()}
                    >
                      {copy.retry}
                    </Button>
                  }
                />
              ) : null}

              {state.status === 'ready' && state.data.packages.length === 0 ? (
                <Notice title={copy.noPackages} hint={copy.noPackagesHint} />
              ) : null}

              {state.status === 'ready' && state.data.packages.length > 0 ? (
                <AdmissionForm
                  gymSlug={gym?.slug ?? GYM_SLUG}
                  packages={state.data.packages}
                  batches={state.data.batches}
                  initialPackageId={initialPackageId}
                  onSuccess={() => router.push('/thank-you')}
                />
              ) : null}
            </motion.section>
          </div>
        </div>
      </main>
    </>
  );
}

/* ------------------------------ Page ------------------------------ */

/** Online admission: benefits and contact on one side, the 3-step form on the other. Success goes to /thank-you. */
export default function AdmissionPage() {
  return (
    <Suspense fallback={<main className="min-h-dvh bg-white" aria-busy="true" />}>
      <AdmissionContent />
    </Suspense>
  );
}
