'use client';

import { useMemo } from 'react';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { Check, Tag } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { FEATURES, GYM_PRICING, KARATE_PRICING } from '@/constants/config';
import { t } from '@/constants/translations';
import { cn, formatPKR } from '@/lib/utils';
import type { MemberType } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

/** The fields of a package the website needs. A full Package row from the database fits this shape. */
export interface PublicPackage {
  id: string;
  type: MemberType;
  duration_months: number;
  /** Integer PKR for the whole duration. */
  price: number;
  /** One-time admission fee, added to the first month only. Missing means the gym default (gym) or none (karate). */
  admission_fee?: number;
  features: readonly string[];
  /** Missing means active. Inactive packages are never shown. */
  is_active?: boolean;
  sort_order?: number;
}

export interface PricingProps {
  /** Packages from the database. Built-in Fitness SCNZ prices are shown when empty or missing. */
  packages?: readonly PublicPackage[] | null;
  className?: string;
}

/** What one card shows. */
interface PlanModel {
  type: 'gym' | 'karate';
  /** Package id sent to the admission form. Null for built-in prices. */
  packageId: string | null;
  /** Normal fee for one month. */
  monthly: number;
  /** One-time admission fee. 0 means none. */
  admission: number;
  features: readonly string[];
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const PLAN_TYPES: readonly ('gym' | 'karate')[] = FEATURES.karate ? ['gym', 'karate'] : ['gym'];


const FALLBACK_FEATURES: Readonly<Record<'gym' | 'karate', readonly string[]>> = {
  gym: ['Full gym floor access', 'Cardio, strength and free weight zones', 'QR card entry and attendance'],
  karate: ['3 classes per week', 'Belt grading by performance (exam fee per belt)', 'Trained and certified coaches'],
};

/** Texts that have no dictionary key. Plain English, written here on purpose. */
const TO_JOIN_LABEL = 'to join';
const ADMISSION_PLUS_FIRST_MONTH = 'Admission + first month';
const THEN_LABEL = 'Then';
const PER_MONTH_LABEL = 'per month';

/* ------------------------------ Helpers ------------------------------ */

/**
 * The card for one program. Uses the one-month package from the database when there is one
 * (else the shortest active package), and falls back to the built-in prices. Longer packages are not shown.
 */
function buildPlan(type: 'gym' | 'karate', packages: readonly PublicPackage[]): PlanModel {
  const candidates = packages
    .filter((plan) => plan.type === type && plan.is_active !== false && plan.duration_months > 0)
    .sort((a, b) => a.duration_months - b.duration_months || (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const pick = candidates[0];

  if (!pick) {
    return {
      type,
      packageId: null,
      monthly: type === 'gym' ? GYM_PRICING.monthlyFee : KARATE_PRICING.monthlyFee,
      admission: type === 'gym' ? GYM_PRICING.admissionFee : KARATE_PRICING.admissionFee,
      features: FALLBACK_FEATURES[type],
    };
  }

  return {
    type,
    packageId: pick.id,
    monthly: Math.round(pick.price / pick.duration_months),
    admission: pick.admission_fee ?? (type === 'gym' ? GYM_PRICING.admissionFee : KARATE_PRICING.admissionFee),
    features: pick.features.length > 0 ? pick.features : FALLBACK_FEATURES[type],
  };
}

function admissionHref(plan: PlanModel): string {
  if (!plan.packageId) return '/admission';
  return `/admission?package=${encodeURIComponent(plan.packageId)}`;
}

/* ------------------------------ Plan card ------------------------------ */

interface PlanCardProps {
  plan: PlanModel;
  highlighted: boolean;
  variants: Variants;
}

function PlanCard({ plan, highlighted, variants }: PlanCardProps) {
  const hasAdmission = plan.admission > 0;
  const firstPayment = plan.monthly + plan.admission;
  const muted = highlighted ? 'text-accent-ink/75' : 'text-muted-gray';

  return (
    <motion.li
      variants={variants}
      className={cn(
        'relative flex flex-col gap-6 rounded-card p-6 transition-transform duration-500 ease-out-expo hover:-translate-y-1 sm:p-8',
        highlighted ? 'bg-accent text-accent-ink' : 'bg-tile text-white',
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xl font-semibold tracking-display">{t(`terms.${plan.type}`)}</h3>
        {highlighted ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-near-black px-3 py-1.5 text-xs font-semibold leading-none text-accent">
            <Tag aria-hidden="true" strokeWidth={2} className="size-3.5" />
            {t('site.pricing.popular')}
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-mono text-4xl font-semibold leading-none tracking-display sm:text-5xl">
            {formatPKR(hasAdmission ? firstPayment : plan.monthly)}
          </span>
          <span className={cn('text-base font-medium', muted)}>{hasAdmission ? TO_JOIN_LABEL : PER_MONTH_LABEL}</span>
        </p>
        {hasAdmission ? (
          <>
            <p className={cn('text-sm', muted)}>{ADMISSION_PLUS_FIRST_MONTH}</p>
            <p className="mt-2 text-base">
              {THEN_LABEL} <span className="font-mono font-semibold">{formatPKR(plan.monthly)}</span> {PER_MONTH_LABEL}
            </p>
          </>
        ) : null}
      </div>

      <ul className={cn('flex flex-1 flex-col gap-3 border-t pt-6', highlighted ? 'border-accent-ink/20' : 'border-white/10')}>
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-3 text-sm leading-snug">
            <span
              aria-hidden="true"
              className={cn(
                'mt-px flex size-5 shrink-0 items-center justify-center rounded-full',
                highlighted ? 'bg-near-black text-accent' : 'bg-accent text-accent-ink',
              )}
            >
              <Check strokeWidth={3} className="size-3" />
            </span>
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <Button href={admissionHref(plan)} variant={highlighted ? 'secondary' : 'primary'} size="lg" fullWidth>
        {t('site.hero.joinNow')}
      </Button>
    </motion.li>
  );
}

/* ------------------------------ Pricing ------------------------------ */

/** Two plan cards: Gym (lime, Rs 1000 to join then Rs 800 per month) and Karate. Join goes to /admission. */
export function Pricing({ packages, className }: PricingProps) {
  const reduceMotion = useReducedMotion();

  const plans = useMemo<PlanModel[]>(
    () => PLAN_TYPES.map((type) => buildPlan(type, packages ?? [])),
    [packages],
  );

  const gridVariants = useMemo<Variants>(
    () => ({
      hidden: {},
      show: { transition: { staggerChildren: reduceMotion ? 0 : 0.08 } },
    }),
    [reduceMotion],
  );

  const cardVariants = useMemo<Variants>(
    () => ({
      hidden: { opacity: 0, scale: reduceMotion ? 1 : 0.94, y: reduceMotion ? 0 : 20 },
      show: { opacity: 1, scale: 1, y: 0, transition: { duration: reduceMotion ? 0 : 0.7, ease: EASE } },
    }),
    [reduceMotion],
  );

  return (
    <section id="plans" aria-labelledby="pricing-title" className={cn('bg-white px-2 pb-2 sm:px-3 sm:pb-3', className)}>
      <div className="surface-dark rounded-4xl bg-soft-black p-3 text-white sm:p-4 lg:p-6">
        <div className="mx-auto max-w-content">
          <header className="flex flex-col items-start gap-5 px-2 pb-8 pt-4 sm:px-4 sm:pb-10 sm:pt-6">
            <span className="pill-label text-white">{t('site.pricing.label')}</span>
            <h2
              id="pricing-title"
              className="max-w-3xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance text-white"
            >
              {t('site.pricing.title')}
            </h2>
          </header>

          <motion.ul
            className={cn('mx-auto grid grid-cols-1 gap-3', PLAN_TYPES.length > 1 ? 'max-w-4xl md:grid-cols-2' : 'max-w-md')}
            variants={gridVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.1 }}
          >
            {plans.map((plan) => (
              <PlanCard key={plan.type} plan={plan} highlighted={plan.type === 'gym'} variants={cardVariants} />
            ))}
          </motion.ul>

          <p className="px-2 pb-2 pt-6 text-center text-sm text-muted-gray sm:px-4">{t('site.pricing.note')}</p>
        </div>
      </div>
    </section>
  );
}

export default Pricing;
