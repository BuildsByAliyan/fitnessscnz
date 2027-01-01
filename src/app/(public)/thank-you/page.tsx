'use client';

import { Suspense, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { CalendarCheck, CreditCard, IdCard, MessageCircle, PhoneCall, Printer, Download } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { AdmissionSlip } from '@/components/forms/AdmissionSlip';
import { Logo } from '@/components/ui/Logo';
import { loadAdmissionSlip, type AdmissionSlipData } from '@/lib/admissionSlip';
import { buildAdmissionSlipDocument, downloadPdf } from '@/lib/pdf';
import { GYM_PRICING } from '@/constants/config';
import { t } from '@/constants/translations';
import { createClient } from '@/lib/supabase/client';
import { buildWhatsAppLink, cn, formatPKR } from '@/lib/utils';
import type { Gym } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

type PublicGymContact = Pick<Gym, 'name' | 'phone' | 'whatsapp'>;

interface Step {
  icon: ReactNode;
  title: string;
  text: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const DEFAULT_GYM_NAME = 'Fitness SCNZ';
const GYM_SLUG = process.env.NEXT_PUBLIC_DEFAULT_GYM_SLUG || 'fitness-scnz';
const MAX_NAME_LENGTH = 40;

/** Labels that have no dictionary key. */
const COPY = {
  title: 'You are in. Thank you!',
  next: 'What happens next',
  steps: [
    { title: 'We call or WhatsApp you', text: 'Our team contacts you within one working day to confirm your details and timing.' },
    { title: 'Visit the gym', text: 'Come in for a quick tour, meet your coach and see the floor.' },
    {
      title: 'Pay at the front desk',
      text: `Gym: bring ${formatPKR(GYM_PRICING.firstPayment)} for admission and the first month, then ${formatPKR(GYM_PRICING.monthlyFee)} per month. Karate fees are shared on the call.`,
    },
    { title: 'Get your card', text: 'Your QR membership card is printed. Scan it at the door every time you train.' },
  ],
  whatsapp: 'Message us on WhatsApp',
  contact: 'See contact details',
  waMessage: 'Hello {gym}, I just submitted my admission form.',
  home: 'Back to home',
  print: 'Print admission form',
  download: 'Download PDF',
  downloading: 'Preparing PDF...',
  downloadFailed: 'The PDF could not be made. Use the print button instead.',
  printHint: 'Print this page on A4. It has two copies: one stays with the gym, one is yours. Sign both and bring them to the front desk.',
} as const;

const STEP_ICONS: readonly ReactNode[] = [
  <PhoneCall key="call" aria-hidden="true" className="size-5" />,
  <CalendarCheck key="visit" aria-hidden="true" className="size-5" />,
  <CreditCard key="pay" aria-hidden="true" className="size-5" />,
  <IdCard key="card" aria-hidden="true" className="size-5" />,
];

/* ------------------------------ Animated check ------------------------------ */

function AnimatedCheck({ reduceMotion }: { reduceMotion: boolean }) {
  return (
    <div className="relative flex size-28 items-center justify-center sm:size-32">
      {reduceMotion ? null : (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-accent/25"
          initial={{ scale: 0.8, opacity: 0.7 }}
          animate={{ scale: 1.7, opacity: 0 }}
          transition={{ duration: 1.6, ease: 'easeOut', delay: 0.5, repeat: 2 }}
        />
      )}
      <motion.span
        className="relative flex size-full items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_0_64px_-8px_rgb(var(--accent)/0.7)]"
        initial={{ scale: reduceMotion ? 1 : 0 }}
        animate={{ scale: 1 }}
        transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 14 }}
      >
        <svg viewBox="0 0 52 52" fill="none" aria-hidden="true" className="size-14 sm:size-16">
          <motion.path
            d="M14 27.5L22.5 36L38.5 17"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: reduceMotion ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.6, ease: EASE, delay: reduceMotion ? 0 : 0.3 }}
          />
        </svg>
      </motion.span>
    </div>
  );
}

/* ------------------------------ Content ------------------------------ */

function ThankYouContent() {
  const reduceMotion = useReducedMotion() ?? false;
  const params = useSearchParams();
  const copy = COPY;

  const rawName = params.get('name')?.trim().slice(0, MAX_NAME_LENGTH) ?? '';
  const [gym, setGym] = useState<PublicGymContact | null>(null);
  const [slip, setSlip] = useState<AdmissionSlipData | null>(null);
  const [pdfBusy, setPdfBusy] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  // What the visitor typed is kept in this tab only, to print the admission form.
  useEffect(() => {
    setSlip(loadAdmissionSlip());
  }, []);

  // Only the public columns of the gym are read, through the public view.
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const { data } = await createClient()
          .from('v_public_gyms')
          .select('name, phone, whatsapp')
          .eq('slug', GYM_SLUG)
          .maybeSingle();
        if (!cancelled && data) setGym(data as PublicGymContact);
      } catch {
        // The page works without it: the WhatsApp button falls back to the contact section.
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const gymName = gym?.name?.trim() || DEFAULT_GYM_NAME;
  const whatsappHref = buildWhatsAppLink(gym?.whatsapp || gym?.phone, copy.waMessage.replace('{gym}', gymName));

  const title = rawName ? t('site.admission.thankYouTitle', { name: rawName }) : copy.title;

  const steps: Step[] = copy.steps.map((step, i) => ({ ...step, icon: STEP_ICONS[i] }));

  const listVariants: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: reduceMotion ? 0 : 0.1, delayChildren: reduceMotion ? 0 : 0.9 } },
  };
  const itemVariants: Variants = {
    hidden: { opacity: 0, y: reduceMotion ? 0 : 24 },
    show: { opacity: 1, y: 0, transition: { duration: reduceMotion ? 0 : 0.6, ease: EASE } },
  };

  return (
    <main
      id="main"
      className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-near-black px-4 py-16 text-white sm:px-6 sm:py-24 print:block print:min-h-0 print:overflow-visible print:bg-white print:p-0"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-0 size-[40rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/10 blur-3xl print:hidden"
      />

      <div className="relative mx-auto flex w-full max-w-3xl flex-col items-center gap-10 text-center print:hidden">
        <Link href="/" aria-label={gymName} className="inline-flex items-center rounded-xl">
          <Logo variant="lockup" size="md" gym={gym} />
        </Link>

        <div className="flex flex-col items-center gap-8">
          <AnimatedCheck reduceMotion={reduceMotion} />
          <motion.div
            className="flex flex-col items-center gap-4"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.7, ease: EASE, delay: reduceMotion ? 0 : 0.5 }}
            role="status"
          >
            <h1 className="text-[clamp(2rem,5vw,3.75rem)] font-semibold leading-[1.05] tracking-display text-balance">
              {title}
            </h1>
            <p className="max-w-xl text-lg text-muted-gray">{t('site.admission.thankYouText')}</p>
          </motion.div>
        </div>

        <section aria-labelledby="next-steps" className="w-full text-start">
          <h2 id="next-steps" className="pill-label mb-4 text-white">
            {copy.next}
          </h2>
          <motion.ol
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            variants={listVariants}
            initial="hidden"
            animate="show"
          >
            {steps.map((step, i) => (
              <motion.li key={step.title} variants={itemVariants} className="bento flex gap-4 p-5 sm:p-6">
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative flex size-11 shrink-0 items-center justify-center rounded-full',
                    i === 0 ? 'bg-accent text-accent-ink' : 'bg-near-black text-accent',
                  )}
                >
                  {step.icon}
                </span>
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-base font-semibold text-white">
                    <span className="me-2 font-mono text-sm text-muted-gray">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    {step.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-gray">{step.text}</p>
                </div>
              </motion.li>
            ))}
          </motion.ol>
        </section>

        <motion.div
          className="flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row"
          initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.6, ease: EASE, delay: reduceMotion ? 0 : 1.4 }}
        >
          <Button
            href={whatsappHref ?? '/#contact'}
            target={whatsappHref ? '_blank' : undefined}
            rel={whatsappHref ? 'noopener noreferrer' : undefined}
            variant="primary"
            size="lg"
            icon={<MessageCircle aria-hidden="true" className="size-5" />}
          >
            {whatsappHref ? copy.whatsapp : copy.contact}
          </Button>
          <Button href="/" variant="secondary" size="lg">
            {copy.home}
          </Button>
        </motion.div>

        {slip ? (
          <div className="flex w-full flex-col items-center gap-3">
            <p className="max-w-xl text-sm text-muted-gray">{copy.printHint}</p>
            <div className="flex w-full flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Button
                variant="primary"
                size="lg"
                arrow={false}
                icon={<Download aria-hidden="true" className="size-5" />}
                disabled={pdfBusy}
                onClick={async () => {
                  setPdfBusy(true);
                  setPdfError(null);
                  try {
                    await downloadPdf(
                      (options) => buildAdmissionSlipDocument({ gymName, gymPhone: gym?.phone, data: slip }, options),
                      `admission-form-${slip.ref}.pdf`,
                    );
                  } catch {
                    setPdfError(copy.downloadFailed);
                  } finally {
                    setPdfBusy(false);
                  }
                }}
              >
                {pdfBusy ? copy.downloading : copy.download}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                arrow={false}
                icon={<Printer aria-hidden="true" className="size-5" />}
                onClick={() => window.print()}
              >
                {copy.print}
              </Button>
            </div>
            {pdfError ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {pdfError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {slip ? (
        <div className="mt-10 w-full max-w-[210mm] print:mt-0">
          <AdmissionSlip data={slip} gymName={gymName} gymPhone={gym?.phone} />
        </div>
      ) : null}
    </main>
  );
}

/* ------------------------------ Page ------------------------------ */

/** Shown after the admission form is saved. An optional ?name= makes the title personal. */
export default function ThankYouPage() {
  return (
    <Suspense fallback={<main className="min-h-dvh bg-near-black" aria-busy="true" />}>
      <ThankYouContent />
    </Suspense>
  );
}
