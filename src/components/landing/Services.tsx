'use client';

import { useMemo } from 'react';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { Award, CalendarClock, Clock, Dumbbell, QrCode, Smartphone, Snowflake, type LucideIcon } from 'lucide-react';
import type { LogoGym } from '@/components/ui/Logo';
import { GYM_CLOSED_DAYS, GYM_OPEN_24H, GYM_SESSIONS, GYM_WORKING_DAYS } from '@/constants/config';
import { t, type TranslationKey } from '@/constants/translations';
import { cn, formatTime12h } from '@/lib/utils';

/* ------------------------------ Types ------------------------------ */

export interface ServicesProps {
  /** Kept for compatibility. The centre tile shows a photo only. */
  gym?: LogoGym | null;
  className?: string;
}

interface FeatureTile {
  id: string;
  icon: LucideIcon;
  textKey: TranslationKey;
  /** row = icon left, text right (wide tiles). stack = icon on top, text below (small tiles). */
  layout: 'row' | 'stack';
  /** Grid placement: 2 columns on phones, 12 on large screens. */
  placement: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Hours tile: built from GYM_SESSIONS so the website, footer and settings always agree. */
const DAY_NAMES: Record<string, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};
const FIRST_WORKING_DAY = GYM_WORKING_DAYS[0];
const LAST_WORKING_DAY = GYM_WORKING_DAYS[GYM_WORKING_DAYS.length - 1];
const HOURS_DAYS_TEXT = GYM_OPEN_24H ? 'Every day' : `${DAY_NAMES[FIRST_WORKING_DAY]} - ${DAY_NAMES[LAST_WORKING_DAY]}`;
const HOURS_CLOSED_TEXT = GYM_OPEN_24H ? 'Never closed' : `Closed on ${GYM_CLOSED_DAYS.map((day) => DAY_NAMES[day]).join(', ')}`;
const HOURS_LINES: readonly string[] = GYM_OPEN_24H
  ? ['Open 24 hours']
  : GYM_SESSIONS.map((session) => `${formatTime12h(session.start)} - ${formatTime12h(session.end)}`);

const FEATURE_TILES: readonly FeatureTile[] = [
  { id: 'coaches', icon: Award, textKey: 'site.services.coaches', layout: 'row', placement: 'col-span-2 lg:col-span-4 lg:col-start-1 lg:row-start-1' },
  { id: 'open', icon: Smartphone, textKey: 'site.services.belts', layout: 'row', placement: 'col-span-2 lg:col-span-4 lg:col-start-1 lg:row-start-2' },
];

const SIDE_TILES: readonly FeatureTile[] = [
  { id: 'machines', icon: Dumbbell, textKey: 'site.services.machines', layout: 'stack', placement: 'col-span-1 lg:col-span-2 lg:col-start-9 lg:row-start-1' },
  { id: 'timings', icon: CalendarClock, textKey: 'site.services.timings', layout: 'stack', placement: 'col-span-1 lg:col-span-2 lg:col-start-11 lg:row-start-1' },
  { id: 'qr', icon: QrCode, textKey: 'site.services.qr', layout: 'row', placement: 'col-span-2 lg:col-span-4 lg:col-start-9 lg:row-start-2' },
];

const HALL_TILE: FeatureTile = {
  id: 'hall',
  icon: Snowflake,
  textKey: 'site.services.hall',
  layout: 'stack',
  placement: 'col-span-1 lg:col-span-2 lg:col-start-3 lg:row-start-3',
};

const PROGRAMS_PLACEMENT = 'col-span-1 lg:col-span-2 lg:col-start-1 lg:row-start-3';
const HOURS_PLACEMENT = 'col-span-2 lg:col-span-4 lg:col-start-9 lg:row-start-3';
const CENTER_PLACEMENT = 'col-span-2 lg:col-span-4 lg:col-start-5 lg:row-start-1 lg:row-span-3';

/* ------------------------------ Tiles ------------------------------ */

/** Icon and text tile. The icon turns lime and the tile lifts on hover. */
function Tile({ tile, text }: { tile: FeatureTile; text: string }) {
  const Icon = tile.icon;
  const isRow = tile.layout === 'row';

  return (
    <div
      className={cn(
        'bento group flex h-full min-h-[9.5rem] break-words hover:-translate-y-1',
        isRow ? 'items-center gap-5 p-6' : 'flex-col justify-between gap-6 p-5',
      )}
    >
      <Icon
        aria-hidden="true"
        strokeWidth={1.5}
        className={cn('shrink-0 text-white transition-colors duration-300 group-hover:text-accent', isRow ? 'size-11' : 'size-9')}
      />
      <p className={cn('leading-snug text-white', isRow ? 'text-lg' : 'text-base')}>{text}</p>
    </div>
  );
}

/** Big number tile such as "2 programs". */
function NumberTile({ value, text }: { value: string; text: string }) {
  return (
    <div className="bento group flex h-full min-h-[9.5rem] flex-col justify-between gap-4 break-words p-5 hover:-translate-y-1">
      <span className="font-mono text-6xl font-semibold leading-none tracking-display text-white transition-colors duration-300 group-hover:text-accent">
        {value}
      </span>
      <p className="text-base leading-snug text-white">{text}</p>
    </div>
  );
}

/** Opening hours as two short lines, one per session, with the working days above and the closed day below. */
function HoursTile({ days, lines, closed }: { days: string; lines: readonly string[]; closed: string }) {
  return (
    <div className="bento group flex h-full min-h-[9.5rem] items-center gap-5 p-6 hover:-translate-y-1">
      <Clock
        aria-hidden="true"
        strokeWidth={1.5}
        className="size-11 shrink-0 text-white transition-colors duration-300 group-hover:text-accent"
      />
      <div className="min-w-0">
        <p className="font-mono text-sm uppercase tracking-widest text-muted-gray">{days}</p>
        <ul className="mt-1.5 space-y-0.5">
          {lines.map((line) => (
            <li key={line} className="text-xl font-semibold leading-snug tracking-display text-white">
              {line}
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-sm text-muted-gray">{closed}</p>
      </div>
    </div>
  );
}

/** Centre tile: only the red FS logo on a dark background (no photo). */
function CenterTile() {
  const mask = "url('/brand/logo-mark.png')";

  return (
    <div className="relative flex h-full min-h-[22rem] items-center justify-center overflow-hidden rounded-card bg-gradient-to-br from-near-black to-[#1A2018]">
      <div aria-hidden="true" className="absolute inset-0 bg-accent/5" />
      <div
        role="img"
        aria-label="Fitness SCNZ logo"
        className="relative aspect-square w-3/5 max-w-[18rem] bg-accent"
        style={{
          WebkitMaskImage: mask,
          maskImage: mask,
          WebkitMaskRepeat: 'no-repeat',
          maskRepeat: 'no-repeat',
          WebkitMaskPosition: 'center',
          maskPosition: 'center',
          WebkitMaskSize: 'contain',
          maskSize: 'contain',
        }}
      />
    </div>
  );
}

/* ------------------------------ Services ------------------------------ */

/** Dark bento grid with the gym's selling points, the FS logo in the middle and number tiles. */
export function Services({ className }: ServicesProps) {
  const reduceMotion = useReducedMotion();

  const gridVariants = useMemo<Variants>(
    () => ({
      hidden: {},
      show: { transition: { staggerChildren: reduceMotion ? 0 : 0.07 } },
    }),
    [reduceMotion],
  );

  const tileVariants = useMemo<Variants>(
    () => ({
      hidden: { opacity: 0, scale: reduceMotion ? 1 : 0.92 },
      show: { opacity: 1, scale: 1, transition: { duration: reduceMotion ? 0 : 0.7, ease: EASE } },
    }),
    [reduceMotion],
  );

  const renderTile = (tile: FeatureTile) => (
    <motion.div key={tile.id} variants={tileVariants} className={tile.placement}>
      <Tile tile={tile} text={t(tile.textKey)} />
    </motion.div>
  );

  return (
    <section
      id="services"
      aria-labelledby="services-title"
      className={cn('scroll-mt-24 bg-white px-2 pb-2 sm:px-3 sm:pb-3', className)}
    >
      <div className="surface-dark rounded-4xl bg-soft-black p-3 text-white sm:p-4 lg:p-6">
        <div className="mx-auto max-w-content">
          <header className="flex flex-col items-start gap-5 px-2 pb-8 pt-4 sm:px-4 sm:pb-10 sm:pt-6">
            <span className="pill-label text-white">{t('site.services.label')}</span>
            <h2
              id="services-title"
              className="max-w-3xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance text-white"
            >
              {t('site.services.title')}
            </h2>
          </header>

          <motion.div
            className="grid grid-cols-2 gap-3 lg:auto-rows-[minmax(9.5rem,auto)] lg:grid-cols-12"
            variants={gridVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.15 }}
          >
            {FEATURE_TILES.map(renderTile)}

            <motion.div variants={tileVariants} className={CENTER_PLACEMENT}>
              <CenterTile />
            </motion.div>

            {SIDE_TILES.map(renderTile)}

            <motion.div variants={tileVariants} className={PROGRAMS_PLACEMENT}>
              <NumberTile value={t('site.services.programsValue')} text={t('site.services.programsText')} />
            </motion.div>

            {renderTile(HALL_TILE)}

            <motion.div variants={tileVariants} className={HOURS_PLACEMENT}>
              <HoursTile days={HOURS_DAYS_TEXT} lines={HOURS_LINES} closed={HOURS_CLOSED_TEXT} />
            </motion.div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

export default Services;
