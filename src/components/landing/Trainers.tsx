'use client';

import { useMemo } from 'react';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { SafeImage } from '@/components/ui/SafeImage';
import { BELTS } from '@/constants/config';
import { IMAGES } from '@/constants/images';
import { t } from '@/constants/translations';
import { cn } from '@/lib/utils';
import type { BeltKey, MemberType } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

/** One coach on the website. The page maps its trainer profiles to this shape. */
export interface PublicTrainer {
  /** Alt text of the photo. Defaults to "Portrait of {name}". */
  photo_alt?: string | null;
  id: string;
  name: string;
  /** Fitness coach or karate coach. Decides the role label and whether a belt is shown. */
  kind: MemberType;
  /** Own role text, e.g. "Head coach". Replaces the default label. */
  title?: string | null;
  /** Years of coaching experience. Hidden when missing or zero. */
  years?: number | null;
  /** Belt of a karate coach, shown as a coloured chip. */
  belt?: BeltKey | null;
  /** Photo (public path or https URL). A dark card with the FS mark is shown without it. */
  photo_url?: string | null;
}

export interface TrainersProps {
  /** Coaches to show. Without any, the sample coaches below are shown until the gym adds its own. */
  trainers?: readonly PublicTrainer[] | null;
  className?: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Labels that have no dictionary key. Plain English, written here on purpose. */
const FITNESS_COACH_LABEL = 'Fitness coach';
const KARATE_COACH_LABEL = 'Karate coach';

/**
 * SAMPLE CONTENT. Three generic gym coaches shown until the gym adds its own trainer profiles.
 * Gym coaches are men. The karate head coach has his own card in the karate section. Replace before launch.
 * Photos come from the image map and are placeholders too.
 */
const SAMPLE_TRAINERS: readonly (PublicTrainer & { photo_alt: string })[] = [
  {
    id: 'sample-coach-1',
    name: 'Coach Ahmed',
    kind: 'gym',
    title: 'Head fitness coach',
    years: 8,
    photo_url: IMAGES.trainers[0].src,
    photo_alt: IMAGES.trainers[0].alt,
  },
  {
    id: 'sample-coach-2',
    name: 'Coach Bilal',
    kind: 'gym',
    title: 'Strength coach',
    years: 6,
    photo_url: IMAGES.trainers[1].src,
    photo_alt: IMAGES.trainers[1].alt,
  },
  {
    id: 'sample-coach-3',
    name: 'Coach Usman',
    kind: 'gym',
    title: 'Cardio and fitness coach',
    years: 5,
    photo_url: IMAGES.trainers[2].src,
    photo_alt: IMAGES.trainers[2].alt,
  },
];

/** Reveal panel stays open on touch screens, where there is no hover. */
const TOUCH_OPEN = '[@media(hover:none)]:translate-y-0';

/* ------------------------------ Trainer card ------------------------------ */

interface TrainerCardProps {
  trainer: PublicTrainer;
  role: string;
  variants: Variants;
}

/** Photo card. A lime panel with experience and belt slides up on hover and keyboard focus. */
function TrainerCard({ trainer, role, variants }: TrainerCardProps) {
  const years = trainer.years && trainer.years > 0 ? trainer.years : null;
  const belt = trainer.kind === 'karate' && trainer.belt ? BELTS.find((item) => item.key === trainer.belt) : undefined;

  return (
    <motion.li
      variants={variants}
      tabIndex={0}
      className="group relative aspect-[3/4] overflow-hidden rounded-card bg-near-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <SafeImage
        src={trainer.photo_url}
        alt={trainer.photo_alt?.trim() || `Portrait of ${trainer.name}`}
        fill
        sizes="(min-width: 1024px) 400px, (min-width: 640px) 33vw, 94vw"
        className="absolute inset-0"
        imageClassName="grayscale transition-[filter,transform,opacity] duration-700 ease-out-expo group-hover:scale-105 group-hover:grayscale-0 group-focus-visible:grayscale-0"
      />
      <div aria-hidden="true" className="absolute inset-0 bg-accent/10 mix-blend-overlay" />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-near-black/90 via-near-black/20 to-transparent"
      />

      {/* Resting state: role pill and name. Hidden from screen readers; the panel below has the same text. */}
      <div aria-hidden="true" className="absolute inset-0 flex flex-col justify-between p-4">
        <span className="self-start rounded-full bg-white px-3 py-1.5 text-xs font-semibold leading-none text-near-black sm:text-sm">
          {role}
        </span>
        <span className="text-xl font-semibold leading-snug tracking-display text-white">
          {trainer.name}
        </span>
      </div>

      {/* Reveal panel. Text on lime is always near black. */}
      <div
        className={cn(
          'absolute inset-x-0 bottom-0 flex translate-y-full flex-col gap-3 bg-accent p-4 text-accent-ink transition-transform duration-500 ease-out-expo',
          'group-hover:translate-y-0 group-focus-visible:translate-y-0 motion-reduce:transition-none',
          TOUCH_OPEN,
        )}
      >
        <div className="flex flex-col gap-0.5">
          <span className="text-xl font-semibold leading-snug tracking-display">{trainer.name}</span>
          <span className="text-sm font-medium">{role}</span>
        </div>
        {years !== null || belt ? (
          <div className="flex flex-wrap items-center gap-2">
            {years !== null ? (
              <span className="rounded-full bg-near-black px-3 py-1.5 text-xs font-semibold leading-none text-accent">
                {t('site.trainers.experience', { years })}
              </span>
            ) : null}
            {belt ? (
              <span
                className="rounded-full border border-near-black/30 px-3 py-1.5 text-xs font-semibold leading-none"
                style={{ backgroundColor: belt.color, color: belt.ink }}
              >
                {t(`belts.${belt.key}`)}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </motion.li>
  );
}

/* ------------------------------ Trainers ------------------------------ */

/** Coach cards with photo, role, experience and, for karate coaches, the belt. Details are revealed on hover. */
export function Trainers({ trainers, className }: TrainersProps) {
  const reduceMotion = useReducedMotion();

  const list = useMemo<readonly PublicTrainer[]>(
    () => (trainers && trainers.length > 0 ? trainers : SAMPLE_TRAINERS),
    [trainers],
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
      hidden: { opacity: 0, y: reduceMotion ? 0 : 24, scale: reduceMotion ? 1 : 0.96 },
      show: { opacity: 1, y: 0, scale: 1, transition: { duration: reduceMotion ? 0 : 0.6, ease: EASE } },
    }),
    [reduceMotion],
  );

  const roleFor = (trainer: PublicTrainer): string =>
    trainer.title?.trim() || (trainer.kind === 'karate' ? KARATE_COACH_LABEL : FITNESS_COACH_LABEL);

  return (
    <section id="trainers" aria-labelledby="trainers-title" className={cn('bg-white text-near-black', className)}>
      <div className="mx-auto max-w-content px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32">
        <header className="flex flex-col items-start gap-5">
          <span className="pill-label text-near-black">{t('site.trainers.label')}</span>
          <h2
            id="trainers-title"
            className="max-w-2xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance"
          >
            {t('site.trainers.title')}
          </h2>
        </header>

        <div className="mt-10 sm:mt-14">
          <motion.ul
            className={cn(
              'grid gap-3',
              list.length === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4',
            )}
            variants={gridVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.1 }}
          >
            {list.map((trainer) => (
              <TrainerCard key={trainer.id} trainer={trainer} role={roleFor(trainer)} variants={cardVariants} />
            ))}
          </motion.ul>
        </div>
      </div>
    </section>
  );
}

export default Trainers;
