'use client';

import { useMemo } from 'react';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { Clock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SafeImage } from '@/components/ui/SafeImage';
import { BATCH_AUDIENCE_LABELS, BELTS } from '@/constants/config';
import { IMAGES, type ImageAsset } from '@/constants/images';
import { t } from '@/constants/translations';
import { cn, formatClock } from '@/lib/utils';
import type { BatchAudience, BeltKey, Weekday } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

export type KarateAgeKey = 'kids' | 'teens' | 'adults';

/** Head coach shown on the coach card. Every field is optional; the card has a no-name layout. */
export interface KarateCoach {
  name?: string | null;
  /** Coach belt, shown as a small coloured chip. */
  belt?: BeltKey | null;
  /** Photo (public path or https URL). The built-in portrait is shown without it. */
  photo_url?: string | null;
}

/** The fields of a karate batch the website needs. A full Batch row fits this shape. */
export interface KarateBatchInfo {
  id: string;
  name: string;
  days: readonly Weekday[];
  /** "HH:MM" 24 hour */
  start_time: string;
  /** "HH:MM" 24 hour */
  end_time: string;
  /** Who the batch is for. Shown as a chip with the label from BATCH_AUDIENCE_LABELS. */
  audience?: BatchAudience;
}

export interface KarateProgramsProps {
  coach?: KarateCoach | null;
  /** Karate batches from the database. Built-in timings are shown when empty or missing. */
  batches?: readonly KarateBatchInfo[] | null;
  /** Age range per group, written as shown on screen, e.g. "5-12". Defaults apply to missing groups. */
  ageRanges?: Partial<Record<KarateAgeKey, string>>;
  className?: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const AGE_KEYS: readonly KarateAgeKey[] = ['kids', 'teens', 'adults'];

/** Starting ranges. The gym can override them through the `ageRanges` prop. */
const DEFAULT_AGE_RANGES: Readonly<Record<KarateAgeKey, string>> = {
  kids: '5-12',
  teens: '13-17',
  adults: '18+',
};

/** Matches the karate batch in seed.sql. */
const FALLBACK_BATCHES: readonly KarateBatchInfo[] = [
  { id: 'demo-karate-evening', name: 'Karate Evening', days: ['mon', 'wed', 'fri'], start_time: '17:00', end_time: '19:00', audience: 'mixed' },
];

/** Texts that have no dictionary key. Plain English, written here on purpose. */
const YEARS_LABEL = 'years';
const COACH_TEXT = 'Certified instructors guide every batch, from the first stance to the black belt.';
const BATCH_EMPTY_TEXT = 'Batch timings will be announced soon.';
const STEP_LABEL = 'Step';
const COACH_FALLBACK_NAME = 'Head Coach';
const COACH_TITLE = 'Karate instructor';
const BATCH_MORE_TEXT = 'More batches will be added.';
const INTRO_TEXT = 'Karate is open to boys, girls, men and women. Pick a batch that fits your age and start from the white belt.';

interface WhoCard {
  asset: ImageAsset;
  title: string;
  text: string;
}

/** The two photo cards under the heading. They say that both boys and girls, men and women train karate. */
const WHO_CARDS: readonly WhoCard[] = [
  { asset: IMAGES.karate.kids, title: 'Boys and girls', text: 'Kids and teens learn discipline, balance and confidence.' },
  { asset: IMAGES.karate.adults, title: 'Men and women', text: 'Adults train for fitness, focus and self defence.' },
];

/* ------------------------------ Belt ladder ------------------------------ */

/** Eight steps from white to black. The lime track fills step by step as the ladder scrolls into view. */
function BeltLadder() {
  const reduceMotion = useReducedMotion();

  const listVariants = useMemo<Variants>(
    () => ({
      hidden: {},
      show: { transition: { staggerChildren: reduceMotion ? 0 : 0.14 } },
    }),
    [reduceMotion],
  );

  const stepVariants = useMemo<Variants>(
    () => ({
      hidden: { opacity: 0, y: reduceMotion ? 0 : 16 },
      show: { opacity: 1, y: 0, transition: { duration: reduceMotion ? 0 : 0.6, ease: EASE } },
    }),
    [reduceMotion],
  );

  const trackVariants = useMemo<Variants>(
    () => ({
      hidden: { scaleX: reduceMotion ? 1 : 0 },
      show: { scaleX: 1, transition: { duration: reduceMotion ? 0 : 0.7, ease: EASE } },
    }),
    [reduceMotion],
  );

  return (
    <motion.ol
      className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-4 lg:grid-cols-8"
      variants={listVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.1 }}
    >
      {BELTS.map((belt, index) => (
        <motion.li key={belt.key} variants={stepVariants} className="flex flex-col gap-3">
          {/* Track segment with the step number */}
          <div className="flex items-center gap-2" aria-hidden="true">
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold',
                index === BELTS.length - 1 ? 'bg-white text-near-black' : 'bg-accent text-accent-ink',
              )}
            >
              {index + 1}
            </span>
            <span className="relative h-1 flex-1 overflow-hidden rounded-full bg-white/10">
              {index < BELTS.length - 1 ? (
                <motion.span
                  variants={trackVariants}
                  className="absolute inset-0 origin-left rounded-full bg-accent"
                />
              ) : null}
            </span>
          </div>

          {/* Belt swatch */}
          <span
            aria-hidden="true"
            className="relative block h-6 w-full overflow-hidden rounded-md border border-white/25"
            style={{ backgroundColor: belt.color }}
          >
            <span className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 bg-black/20" />
          </span>

          <span className="flex flex-col gap-0.5">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-gray">
              {STEP_LABEL} {index + 1}
            </span>
            <span className="text-base font-semibold leading-snug text-white">{t(`belts.${belt.key}`)}</span>
          </span>
        </motion.li>
      ))}
    </motion.ol>
  );
}

/* ------------------------------ Who card ------------------------------ */

/** Photo card with ONE caption (title and line). SafeImage shows dark artwork if the photo cannot load. */
function WhoPhotoCard({ card }: { card: WhoCard }) {
  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-card bg-near-black sm:aspect-[16/9] lg:aspect-[16/8]">
      <SafeImage
        src={card.asset.src}
        alt={card.asset.alt}
        fill
        sizes="(min-width: 1280px) 600px, (min-width: 1024px) 48vw, 94vw"
        className="absolute inset-0"
        imageClassName="grayscale-[0.3] contrast-110"
      />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-near-black/90 via-near-black/40 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-5">
        <h3 className="text-xl font-semibold tracking-display text-white">{card.title}</h3>
        <p className="text-sm leading-snug text-white/85">{card.text}</p>
      </div>
    </div>
  );
}

/* ------------------------------ Coach card ------------------------------ */

/** Portrait card: photo fills the card, name and title sit on a dark overlay, so it weighs the same as its neighbours. */
function CoachCard({ coach }: { coach: KarateCoach | null | undefined }) {
  const realName = coach?.name?.trim() || '';
  const photo = coach?.photo_url?.trim() || IMAGES.karate.coach.src;
  const belt = coach?.belt ? BELTS.find((item) => item.key === coach.belt) : undefined;

  return (
    <div className="relative h-full min-h-[24rem] overflow-hidden rounded-card bg-near-black">
      <SafeImage
        src={photo}
        alt={IMAGES.karate.coach.alt}
        fill
        sizes="(min-width: 1280px) 340px, (min-width: 1024px) 25vw, 94vw"
        className="absolute inset-0"
        imageClassName="object-top grayscale-[0.2] contrast-110"
      />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-near-black/95 via-near-black/45 to-transparent" />

      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-3 p-6">
        {realName ? <span className="pill-label w-fit text-white">{t('site.karate.coach')}</span> : null}
        <div className="flex flex-col gap-1">
          <span className="text-2xl font-semibold leading-tight tracking-display text-white">
            {realName || COACH_FALLBACK_NAME}
          </span>
          <span className="text-sm font-medium text-accent">{COACH_TITLE}</span>
        </div>
        <p className="text-sm leading-relaxed text-white/80">{COACH_TEXT}</p>
        {belt ? (
          <span
            className="inline-flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold"
            style={{ backgroundColor: belt.color, color: belt.ink }}
          >
            {t(`belts.${belt.key}`)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------ Karate programs ------------------------------ */

/** Karate section: age groups, belt ladder from white to black, head coach and batch timings. */
export function KaratePrograms({ coach, batches, ageRanges, className }: KarateProgramsProps) {
  const reduceMotion = useReducedMotion();

  const shownBatches = useMemo<readonly KarateBatchInfo[]>(
    () => (batches && batches.length > 0 ? batches : FALLBACK_BATCHES),
    [batches],
  );

  const gridVariants = useMemo<Variants>(
    () => ({
      hidden: {},
      show: { transition: { staggerChildren: reduceMotion ? 0 : 0.08 } },
    }),
    [reduceMotion],
  );

  const tileVariants = useMemo<Variants>(
    () => ({
      hidden: { opacity: 0, scale: reduceMotion ? 1 : 0.94 },
      show: { opacity: 1, scale: 1, transition: { duration: reduceMotion ? 0 : 0.7, ease: EASE } },
    }),
    [reduceMotion],
  );

  return (
    <section
      id="karate"
      aria-labelledby="karate-title"
      className={cn('scroll-mt-24 bg-white px-2 pb-2 sm:px-3 sm:pb-3', className)}
    >
      <div className="surface-dark rounded-4xl bg-soft-black p-3 text-white sm:p-4 lg:p-6">
        <div className="mx-auto max-w-content">
          <header className="flex flex-col gap-6 px-2 pb-8 pt-4 sm:px-4 sm:pb-10 sm:pt-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-col items-start gap-5">
              <span className="pill-label text-white">{t('site.karate.label')}</span>
              <h2
                id="karate-title"
                className="max-w-3xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance text-white"
              >
                {t('site.karate.title')}
              </h2>
              <p className="max-w-xl text-base leading-relaxed text-muted-gray">{INTRO_TEXT}</p>
            </div>
            <Button href="/admission" variant="primary" size="lg">
              {t('site.hero.joinNow')}
            </Button>
          </header>

          <motion.div
            className="grid grid-cols-1 gap-3 lg:grid-cols-12"
            variants={gridVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.1 }}
          >
            {/* Who can join: photos for boys and girls, men and women */}
            {WHO_CARDS.map((card) => (
              <motion.div key={card.title} variants={tileVariants} className="lg:col-span-6">
                <WhoPhotoCard card={card} />
              </motion.div>
            ))}

            {/* Age groups */}
            <motion.div variants={tileVariants} className="lg:col-span-5">
              <div className="bento flex h-full flex-col gap-5 p-6 hover:scale-100 hover:-translate-y-1">
                <h3 className="text-sm font-medium uppercase tracking-wide text-muted-gray">{t('site.karate.ageGroups')}</h3>
                <ul className="flex flex-1 flex-col divide-y divide-white/10">
                  {AGE_KEYS.map((key) => (
                    <li key={key} className="flex flex-1 items-center justify-between gap-4 py-4">
                      <span className="text-xl font-semibold tracking-display text-white">{t(`site.karate.${key}`)}</span>
                      <span className="flex items-baseline gap-2 whitespace-nowrap">
                        <span className="font-mono text-4xl font-semibold leading-none tracking-display text-accent">
                          {ageRanges?.[key]?.trim() || DEFAULT_AGE_RANGES[key]}
                        </span>
                        <span className="text-sm text-muted-gray">{YEARS_LABEL}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </motion.div>

            {/* Coach */}
            <motion.div variants={tileVariants} className="lg:col-span-3">
              <CoachCard coach={coach} />
            </motion.div>

            {/* Batch timings */}
            <motion.div variants={tileVariants} className="lg:col-span-4">
              <div className="bento flex h-full flex-col gap-5 p-6 hover:scale-100 hover:-translate-y-1">
                <h3 className="flex items-center gap-2 text-sm font-medium uppercase tracking-wide text-muted-gray">
                  <Clock aria-hidden="true" strokeWidth={1.75} className="size-4" />
                  {t('site.karate.batches')}
                </h3>
                {shownBatches.length === 0 ? (
                  <p className="text-sm text-muted-gray">{BATCH_EMPTY_TEXT}</p>
                ) : (
                  <ul className="flex flex-col gap-4">
                    {shownBatches.map((batch) => (
                      <li key={batch.id} className="flex flex-col gap-3 rounded-3xl bg-near-black/60 p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <span className="text-base font-semibold text-white">{batch.name}</span>
                          <span className="font-mono text-sm text-accent">
                            {formatClock(batch.start_time)} - {formatClock(batch.end_time)}
                          </span>
                        </div>
                        <ul className="flex flex-wrap gap-1.5">
                          {batch.audience ? (
                            <li className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-ink">
                              {BATCH_AUDIENCE_LABELS[batch.audience]}
                            </li>
                          ) : null}
                          {batch.days.map((day) => (
                            <li
                              key={day}
                              className="rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-white"
                            >
                              {t(`weekdays.${day}`)}
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
                {shownBatches.length === 1 ? (
                  <p className="mt-auto rounded-3xl border border-dashed border-white/15 px-4 py-3 text-sm text-muted-gray">
                    {BATCH_MORE_TEXT}
                  </p>
                ) : null}
              </div>
            </motion.div>

            {/* Belt ladder */}
            <motion.div variants={tileVariants} className="lg:col-span-12">
              <div className="bento flex flex-col gap-8 p-6 hover:scale-100 sm:p-8">
                <h3 className="text-sm font-medium uppercase tracking-wide text-muted-gray">{t('site.karate.beltLadder')}</h3>
                <BeltLadder />
              </div>
            </motion.div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

export default KaratePrograms;
