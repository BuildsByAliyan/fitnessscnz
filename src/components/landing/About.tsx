'use client';

import { FEATURES } from '@/constants/config';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion } from 'framer-motion';
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, Dumbbell, Swords, Weight, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SafeImage } from '@/components/ui/SafeImage';
import { IMAGES, type ImageAsset } from '@/constants/images';
import { t } from '@/constants/translations';
import { cn } from '@/lib/utils';
import type { Gym } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

export type ZoneKey = 'power' | 'cardio' | 'karate' | 'freeWeights';

export interface AboutProps {
  /** Only the name is used, inside the statement. Fitness SCNZ defaults apply when empty. */
  gym?: Pick<Gym, 'name'> | null;
  /**
   * Optional photos for the zone cards (public path or https URL). A zone left out uses its built-in
   * image from IMAGES; a zone set to null shows built-in artwork instead of a photo.
   */
  images?: Partial<Record<ZoneKey, string | null>>;
  className?: string;
}

interface ZoneDef {
  key: ZoneKey;
  icon: LucideIcon;
  /** Soft lime glow for the artwork, one position per card so the row feels varied. */
  glow: string;
  asset: ImageAsset;
  title: string;
  text: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const DEFAULT_GYM_NAME = 'Fitness SCNZ';
const CARD_GAP_PX = 16;
const FALLBACK_STEP_PX = 320;

/** Zone texts that have no dictionary key. Plain English, written here on purpose. */
const POWER_TEXT = 'Weight machines and a power rack for serious strength work.';
const FREE_WEIGHTS_TITLE = 'Free weights zone';
const FREE_WEIGHTS_TEXT = 'Dumbbell rack and benches for focused strength training.';

/** The welcome statement under the About heading. */
function buildStatement(gymName: string): string {
  return `Welcome to ${gymName}. Open 24 hours, with the machines and space you need to train for strength and fitness.`;
}

const ALL_ZONES: readonly ZoneDef[] = [
  {
    key: 'power',
    icon: Dumbbell,
    glow: 'bg-[radial-gradient(80%_60%_at_20%_15%,rgb(255_31_61/0.32),transparent_70%)]',
    asset: IMAGES.about.power,
    title: t('site.about.zones.power.title'),
    text: POWER_TEXT,
  },
  {
    key: 'cardio',
    icon: Activity,
    glow: 'bg-[radial-gradient(80%_60%_at_85%_20%,rgb(255_31_61/0.32),transparent_70%)]',
    asset: IMAGES.about.cardio,
    title: t('site.about.zones.cardio.title'),
    text: t('site.about.zones.cardio.text'),
  },
  {
    key: 'karate',
    icon: Swords,
    glow: 'bg-[radial-gradient(80%_60%_at_50%_0%,rgb(255_31_61/0.32),transparent_70%)]',
    asset: IMAGES.about.karate,
    title: t('site.about.zones.karate.title'),
    text: t('site.about.zones.karate.text'),
  },
  {
    key: 'freeWeights',
    icon: Weight,
    glow: 'bg-[radial-gradient(80%_60%_at_25%_85%,rgb(255_31_61/0.28),transparent_70%)]',
    asset: IMAGES.about.freeWeights,
    title: FREE_WEIGHTS_TITLE,
    text: FREE_WEIGHTS_TEXT,
  },
];

/** The karate zone is only shown when the karate section is switched on. */
const ZONES: readonly ZoneDef[] = ALL_ZONES.filter((zone) => zone.key !== 'karate' || FEATURES.karate);

/* ------------------------------ Zone card ------------------------------ */

interface ZoneCardProps {
  zone: ZoneDef;
  /** Public path or URL. null or empty means built-in artwork. */
  image: string | null;
  index: number;
}

function ZoneCard({ zone, image, index }: ZoneCardProps) {
  const reduceMotion = useReducedMotion();
  const Icon = zone.icon;

  return (
    <motion.li
      className="relative h-[26rem] w-[78vw] max-w-[22.5rem] shrink-0 select-none overflow-hidden rounded-card bg-near-black sm:w-[20rem] short:h-[22rem] lg:h-[28rem] lg:w-[22.5rem]"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.7, delay: reduceMotion ? 0 : index * 0.08, ease: EASE }}
    >
      {/* Photo with lime wash (SafeImage shows the TG fallback if the file is missing), or the built-in artwork */}
      {image ? (
        <>
          <SafeImage
            src={image}
            alt={zone.asset.alt}
            fill
            sizes="(min-width: 1024px) 360px, 78vw"
            className="absolute inset-0"
            imageClassName="grayscale-[0.35] contrast-110"
          />
          <div aria-hidden="true" className="absolute inset-0 bg-accent/10 mix-blend-overlay" />
        </>
      ) : (
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-dark-gray to-near-black">
          <div className={cn('absolute inset-0', zone.glow)} />
          <div className="absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.04)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.04)_1px,transparent_1px)] bg-[size:40px_40px] [mask-image:radial-gradient(ellipse_at_50%_30%,black,transparent_75%)]" />
          <Icon className="absolute left-1/2 top-[34%] size-40 -translate-x-1/2 -translate-y-1/2 text-white/10" strokeWidth={1} />
        </div>
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-near-black/90 via-near-black/30 to-transparent" />

      <div className="relative flex h-full flex-col justify-between p-4">
        <span className="self-start rounded-full bg-white px-4 py-2 text-sm font-semibold leading-none text-near-black">
          {zone.title}
        </span>
        <div className="flex items-end justify-between gap-4">
          <p className="text-lg leading-snug text-white">{zone.text}</p>
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md"
          >
            <ArrowUpRight className="size-5" />
          </span>
        </div>
      </div>
    </motion.li>
  );
}

/* ------------------------------ Carousel ------------------------------ */

interface CarouselArrowProps {
  direction: 'previous' | 'next';
  label: string;
  disabled: boolean;
  onClick: () => void;
}

/** Round arrow for the white section: outlined for previous, solid black for next, like the reference. */
function CarouselArrow({ direction, label, disabled, onClick }: CarouselArrowProps) {
  const Icon = direction === 'previous' ? ArrowLeft : ArrowRight;
  return (
    <button suppressHydrationWarning
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'flex size-12 items-center justify-center rounded-full transition-colors duration-300 ease-out-expo focus-visible:outline-near-black disabled:cursor-not-allowed disabled:opacity-40',
        direction === 'previous'
          ? 'border border-near-black text-near-black hover:bg-near-black hover:text-white disabled:hover:bg-transparent disabled:hover:text-near-black'
          : 'bg-near-black text-white hover:bg-lime hover:text-near-black disabled:hover:bg-near-black disabled:hover:text-white',
      )}
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  );
}

/** Image for one zone: the override from props, else the built-in image. null means artwork. */
function resolveImage(zone: ZoneDef, images: AboutProps['images']): string | null {
  const override = images?.[zone.key];
  return override === undefined ? zone.asset.src : override;
}

function ZoneCarousel({ images, action }: { images: AboutProps['images']; action: ReactNode }) {
  const reduceMotion = useReducedMotion();
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLUListElement>(null);
  const x = useMotionValue(0);
  const [maxDrag, setMaxDrag] = useState<number>(0);
  const [atStart, setAtStart] = useState<boolean>(true);
  const [atEnd, setAtEnd] = useState<boolean>(false);

  // How far the track can travel: its full width minus the visible width.
  const measure = useCallback((): void => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;
    const max = Math.max(0, track.scrollWidth - viewport.clientWidth);
    setMaxDrag(max);
    if (x.get() < -max) x.set(-max);
  }, [x]);

  useEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (trackRef.current) observer.observe(trackRef.current);
    return () => observer.disconnect();
  }, [measure]);

  const syncEdges = useCallback(
    (value: number): void => {
      setAtStart(value >= -2);
      setAtEnd(value <= -maxDrag + 2);
    },
    [maxDrag],
  );

  useMotionValueEvent(x, 'change', syncEdges);

  useEffect(() => {
    syncEdges(x.get());
  }, [maxDrag, syncEdges, x]);

  const scrollByCard = useCallback(
    (direction: 1 | -1): void => {
      const first = trackRef.current?.firstElementChild;
      const step = first instanceof HTMLElement ? first.offsetWidth + CARD_GAP_PX : FALLBACK_STEP_PX;
      const target = Math.max(-maxDrag, Math.min(0, x.get() - direction * step));
      if (reduceMotion) {
        x.set(target);
        return;
      }
      animate(x, target, { duration: 0.7, ease: EASE });
    },
    [maxDrag, reduceMotion, x],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      scrollByCard(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      scrollByCard(-1);
    }
  };

  return (
    <div className="min-w-0">
      <div
        ref={viewportRef}
        role="region"
        aria-roledescription="carousel"
        aria-label={t('site.about.label')}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="overflow-hidden rounded-card focus-visible:outline-near-black"
      >
        <motion.ul
          ref={trackRef}
          drag="x"
          dragConstraints={{ left: -maxDrag, right: 0 }}
          dragElastic={0.08}
          style={{ x }}
          className="flex w-max cursor-grab gap-4 active:cursor-grabbing"
        >
          {ZONES.map((zone, index) => (
            <ZoneCard key={zone.key} zone={zone} image={resolveImage(zone, images)} index={index} />
          ))}
        </motion.ul>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
        {action}
        <div className="flex items-center gap-3">
          <CarouselArrow direction="previous" label={t('site.about.previous')} disabled={atStart} onClick={() => scrollByCard(-1)} />
          <CarouselArrow direction="next" label={t('site.about.next')} disabled={atEnd} onClick={() => scrollByCard(1)} />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ About ------------------------------ */

/**
 * White section under the hero: outlined label, big statement, black "More" pill
 * and a draggable carousel of zone cards (power, cardio, karate, free weights).
 */
export function About({ gym, images, className }: AboutProps) {
  const reduceMotion = useReducedMotion();
  const gymName = gym?.name?.trim() || DEFAULT_GYM_NAME;

  const reveal = {
    initial: { opacity: 0, y: 24 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.3 },
  } as const;

  return (
    <section
      id="about"
      aria-labelledby="about-statement"
      className={cn('scroll-mt-24 overflow-x-clip bg-white text-near-black', className)}
    >
      <div className="mx-auto flex max-w-content flex-col gap-10 px-4 py-16 sm:px-6 md:gap-12 md:py-24 lg:gap-14 lg:px-8 lg:py-28 short:py-16">
        <div className="flex flex-col items-start gap-6">
          <motion.span {...reveal} transition={{ duration: reduceMotion ? 0 : 0.7, ease: EASE }} className="pill-label text-near-black">
            {t('site.about.label')}
          </motion.span>

          <motion.h2
            id="about-statement"
            {...reveal}
            transition={{ duration: reduceMotion ? 0 : 0.8, delay: reduceMotion ? 0 : 0.08, ease: EASE }}
            className="max-w-[26ch] text-[clamp(1.75rem,3.4vw,3rem)] font-semibold leading-[1.15] tracking-display text-balance text-near-black sm:max-w-3xl lg:max-w-5xl"
          >
            {buildStatement(gymName)}
          </motion.h2>
        </div>

        <ZoneCarousel
          images={images}
          action={
            <Button href="#services" variant="secondary" arrow>
              {t('site.about.more')}
            </Button>
          }
        />
      </div>
    </section>
  );
}

export default About;
