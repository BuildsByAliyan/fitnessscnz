'use client';

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion, type PanInfo, type Variants } from 'framer-motion';
import { ArrowLeft, ArrowRight, Quote, Star } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { t } from '@/constants/translations';
import { cn, initials } from '@/lib/utils';
import type { MemberType } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

export interface Testimonial {
  id: string;
  name: string;
  /** Short line under the name, e.g. "Gym member, 2 years". */
  role: string;
  /** What the member said. */
  quote: string;
  /** 1 to 5. Other values are clamped into that range. */
  rating: number;
  type?: MemberType;
}

export interface TestimonialsProps {
  /** Real reviews. The built-in sample stories are shown when empty or missing. */
  testimonials?: readonly Testimonial[] | null;
  /** Milliseconds between automatic slides. Default 7000. Use 0 to turn auto-play off. */
  autoPlayMs?: number;
  className?: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const DEFAULT_AUTOPLAY_MS = 7000;
/** A swipe counts when it travels this far, or is a fast flick. */
const SWIPE_DISTANCE = 70;
const SWIPE_VELOCITY = 450;

/**
 * SAMPLE CONTENT. These stories are placeholders shown until the gym adds real reviews.
 * Replace them (or add real reviews in the database) before launch.
 * Gym members are men; one story is from the parent of a karate student.
 */
const FALLBACK_STORIES: readonly Testimonial[] = [
  {
    id: 'sample-1',
    rating: 5,
    type: 'gym',
    name: 'Hamza Ali',
    role: 'Gym member, 2 years',
    quote:
      'The coaches here actually watch your form and push you the right amount. I lost 14 kg in six months, and the QR card means no queue at the door.',
  },
  {
    id: 'sample-2',
    rating: 5,
    type: 'karate',
    name: 'Sana Raza',
    role: 'Parent of a karate student',
    quote:
      'My son started as a shy white belt. A year later he is a confident green belt who greets everyone with respect. The discipline shows at home and at school.',
  },
  {
    id: 'sample-3',
    rating: 5,
    type: 'gym',
    name: 'Bilal Ahmed',
    role: 'Gym member, 8 months',
    quote:
      'Clean hall, working AC and machines that get repaired quickly. Fees are clear and I receive a receipt on WhatsApp every month.',
  },
  {
    id: 'sample-4',
    rating: 5,
    type: 'gym',
    name: 'Usman Khalid',
    role: 'Gym member, 1 year',
    quote:
      'The evening session runs until 1 AM, so I can train properly after work. The hall is never too crowded and the free weights area has everything I need.',
  },
];

/** Labels that have no dictionary key. Plain English, written here on purpose. */
const RATING_LABEL = '{n} out of 5 stars';
const GO_TO_LABEL = 'Show story {n}';
const REGION_LABEL = 'Member stories';

/* ------------------------------ Helpers ------------------------------ */

function clampRating(value: number): number {
  if (!Number.isFinite(value)) return 5;
  return Math.min(5, Math.max(1, Math.round(value)));
}

function wrap(index: number, length: number): number {
  return ((index % length) + length) % length;
}

/* ------------------------------ Stars ------------------------------ */

function Stars({ rating, label }: { rating: number; label: string }) {
  return (
    <div role="img" aria-label={label} className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden="true"
          strokeWidth={1.75}
          className={cn('size-5', n <= rating ? 'fill-accent text-accent' : 'fill-transparent text-border-gray')}
        />
      ))}
    </div>
  );
}

/* ------------------------------ Avatar ------------------------------ */

/** Initials on a lime circle. No photos, so there are no fake faces and nothing that can fail to load. */
function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-14 shrink-0 items-center justify-center rounded-full bg-accent text-lg font-semibold text-accent-ink"
    >
      {initials(name)}
    </span>
  );
}

/* ------------------------------ Testimonials ------------------------------ */

/** Large quote slider: swipe or drag, arrow buttons, dots, and auto-play that pauses on hover and focus. */
export function Testimonials({ testimonials, autoPlayMs = DEFAULT_AUTOPLAY_MS, className }: TestimonialsProps) {
  const reduceMotion = useReducedMotion();

  const stories = useMemo<readonly Testimonial[]>(
    () => (testimonials && testimonials.length > 0 ? testimonials : FALLBACK_STORIES),
    [testimonials],
  );

  const [index, setIndex] = useState<number>(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [hovered, setHovered] = useState<boolean>(false);
  const [focused, setFocused] = useState<boolean>(false);

  const total = stories.length;
  const position = total > 0 ? wrap(index, total) : 0;
  const current = stories[position];
  const canSlide = total > 1;
  const autoPlay = canSlide && !reduceMotion && autoPlayMs > 0 && !hovered && !focused;

  const go = useCallback(
    (step: 1 | -1): void => {
      setDirection(step);
      setIndex((value) => wrap(value + step, total));
    },
    [total],
  );

  const goTo = useCallback(
    (target: number): void => {
      setDirection(target >= position ? 1 : -1);
      setIndex(wrap(target, total));
    },
    [position, total],
  );

  // The timer restarts after every manual move, so a story is never cut short right after a click.
  useEffect(() => {
    if (!autoPlay) return undefined;
    const timer = window.setInterval(() => go(1), autoPlayMs);
    return () => window.clearInterval(timer);
  }, [autoPlay, autoPlayMs, go, index]);

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo): void => {
    if (!canSlide) return;
    const travelled = info.offset.x;
    const flick = info.velocity.x;
    if (Math.abs(travelled) < SWIPE_DISTANCE && Math.abs(flick) < SWIPE_VELOCITY) return;
    const towardsLeft = travelled !== 0 ? travelled < 0 : flick < 0;
    // Dragging left shows the next story.
    go(towardsLeft ? 1 : -1);
  };

  const slideVariants = useMemo<Variants>(() => {
    const distance = reduceMotion ? 0 : 56;
    return {
      enter: (dir: 1 | -1) => ({ opacity: 0, x: dir * distance }),
      center: { opacity: 1, x: 0, transition: { duration: reduceMotion ? 0 : 0.6, ease: EASE } },
      exit: (dir: 1 | -1) => ({
        opacity: 0,
        x: dir * -distance,
        transition: { duration: reduceMotion ? 0 : 0.35, ease: EASE },
      }),
    };
  }, [reduceMotion]);

  if (!current) return null;

  const rating = clampRating(current.rating);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!canSlide) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(-1);
    }
  };

  return (
    <section
      id="testimonials"
      aria-labelledby="testimonials-title"
      className={cn('scroll-mt-24 bg-white px-2 pb-2 sm:px-3 sm:pb-3', className)}
    >
      <div className="mx-auto max-w-content px-3 py-16 sm:px-6 sm:py-24 lg:py-32">
        <header className="flex flex-col items-start gap-5">
          <span className="pill-label text-near-black">{t('site.testimonials.label')}</span>
          <h2
            id="testimonials-title"
            className="max-w-3xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance text-near-black"
          >
            {t('site.testimonials.title')}
          </h2>
        </header>

        <div
          className="mt-10 rounded-4xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-near-black sm:mt-14"
          role="region"
          aria-roledescription="carousel"
          aria-label={REGION_LABEL}
          tabIndex={0}
          onKeyDown={handleKeyDown}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocusCapture={() => setFocused(true)}
          onBlurCapture={() => setFocused(false)}
        >
          <div className="surface-dark relative overflow-hidden rounded-4xl bg-soft-black p-6 text-white sm:p-10 lg:p-14">
            <Quote
              aria-hidden="true"
              strokeWidth={1.5}
              className="pointer-events-none absolute right-6 top-6 size-24 rotate-180 text-accent/10 sm:size-40"
            />

            <div className="relative min-h-[22rem] sm:min-h-[18rem]" aria-live={autoPlay ? 'off' : 'polite'}>
              <AnimatePresence mode="wait" custom={direction} initial={false}>
                <motion.figure
                  key={current.id}
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  drag={canSlide ? 'x' : false}
                  dragDirectionLock
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.18}
                  onDragEnd={handleDragEnd}
                  aria-roledescription="slide"
                  aria-label={`${position + 1} / ${total}`}
                  className="flex cursor-grab flex-col justify-between gap-10 active:cursor-grabbing"
                  style={{ touchAction: 'pan-y' }}
                >
                  <div className="flex flex-col gap-6">
                    <Stars rating={rating} label={RATING_LABEL.replace('{n}', String(rating))} />
                    <blockquote className="max-w-4xl text-[clamp(1.375rem,2.8vw,2.375rem)] font-medium leading-[1.25] tracking-[-0.02em] text-balance">
                      <p>{current.quote}</p>
                    </blockquote>
                  </div>

                  <figcaption className="flex items-center gap-4">
                    <Avatar name={current.name} />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-base font-semibold text-white">{current.name}</span>
                      <span className="text-sm text-muted-gray">{current.role}</span>
                    </span>
                  </figcaption>
                </motion.figure>
              </AnimatePresence>
            </div>
          </div>

          {canSlide ? (
            <div className="mt-6 flex items-center justify-between gap-4">
              <div className="flex items-center gap-1">
                {stories.map((story, dot) => {
                  const on = dot === position;
                  return (
                    <button suppressHydrationWarning
                      key={story.id}
                      type="button"
                      aria-label={GO_TO_LABEL.replace('{n}', String(dot + 1))}
                      aria-current={on ? 'true' : undefined}
                      onClick={() => goTo(dot)}
                      className="group flex h-8 items-center px-1"
                    >
                      <span
                        className={cn(
                          'block h-2 rounded-full transition-[width,background-color] duration-500 ease-out-expo',
                          on ? 'w-8 bg-near-black' : 'w-2 bg-border-gray group-hover:bg-muted-gray',
                        )}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  iconOnly
                  variant="secondary"
                  size="md"
                  magnetic={false}
                  aria-label={t('site.testimonials.previous')}
                  icon={<ArrowLeft aria-hidden="true" className="size-5" />}
                  onClick={() => go(-1)}
                />
                <Button
                  iconOnly
                  variant="primary"
                  size="md"
                  magnetic={false}
                  aria-label={t('site.testimonials.next')}
                  icon={<ArrowRight aria-hidden="true" className="size-5" />}
                  onClick={() => go(1)}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default Testimonials;
