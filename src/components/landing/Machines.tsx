'use client';

import { useMemo, useState } from 'react';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { Activity, Dumbbell, LayoutGrid, Weight, type LucideIcon } from 'lucide-react';
import { SafeImage } from '@/components/ui/SafeImage';
import { IMAGES, type MachineId } from '@/constants/images';
import { t, type TranslationKey } from '@/constants/translations';
import { cn } from '@/lib/utils';
import type { MachineCondition } from '@/types/machine';

/* ------------------------------ Types ------------------------------ */

/** Karate gear is not a gym machine, so there is no karate category on this section. */
export type MachineCategory = 'cardio' | 'strength' | 'weights';

type MachineFilter = 'all' | MachineCategory;

/** The fields the public website reads. A full Machine row from the database fits this shape. */
export interface PublicMachine {
  id: string;
  name: string;
  /** Photo (public path or https URL). Without it, a dark card with the FS mark is shown. */
  photo_url?: string | null;
  /** Only machines in good condition are shown to visitors. Missing means good. */
  condition?: MachineCondition;
  /** Overrides the category guessed from the name. */
  category?: MachineCategory;
  /** Short line under the name, for example the muscles it trains. */
  target?: string | null;
}

export interface MachinesProps {
  /**
   * Equipment from the database. The website shows the built-in list of 20 machines
   * unless the database has at least that many to show.
   */
  machines?: readonly PublicMachine[] | null;
  className?: string;
}

interface FilterDef {
  key: MachineFilter;
  icon: LucideIcon;
}

interface ShownMachine {
  id: string;
  name: string;
  target: string | null;
  photo: string | null;
  category: MachineCategory;
}

interface BuiltInMachine {
  id: MachineId;
  name: string;
  category: MachineCategory;
  target: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Number of machine cards the website shows by default. */
export const MACHINES_SHOWN = 20;

const FILTERS: readonly FilterDef[] = [
  { key: 'all', icon: LayoutGrid },
  { key: 'cardio', icon: Activity },
  { key: 'strength', icon: Dumbbell },
  { key: 'weights', icon: Weight },
];

const MARQUEE_KEYS = [
  'site.marquee.strength',
  'site.marquee.cardio',
  'site.marquee.karate',
  'site.marquee.discipline',
  'site.marquee.fitness',
] as const satisfies readonly TranslationKey[];

/** Labels that have no dictionary key. Plain English, written here on purpose. */
const WEIGHTS_LABEL = 'Free weights';
const FILTER_GROUP_LABEL = 'Filter equipment by type';
const EMPTY_TEXT = 'No equipment in this category yet.';
const EMPTY_ACTION = 'Show all equipment';

/** The 20 machines of the website, in display order. The id is also the image file name. */
const BUILT_IN_MACHINES: readonly BuiltInMachine[] = [
  { id: 'treadmill', name: 'Treadmill', category: 'cardio', target: 'Running and walking cardio' },
  { id: 'elliptical-cross-trainer', name: 'Elliptical Cross Trainer', category: 'cardio', target: 'Low impact full body cardio' },
  { id: 'spin-exercise-bike', name: 'Spin Exercise Bike', category: 'cardio', target: 'Cycling cardio and legs' },
  { id: 'leg-press', name: 'Leg Press Machine', category: 'strength', target: 'Quads, glutes and hamstrings' },
  { id: 'smith-machine', name: 'Smith Machine', category: 'strength', target: 'Guided squats, presses and rows' },
  { id: 'lat-pulldown', name: 'Lat Pulldown', category: 'strength', target: 'Back width (lats)' },
  { id: 'seated-cable-row', name: 'Seated Cable Row', category: 'strength', target: 'Mid back thickness' },
  { id: 'cable-crossover', name: 'Cable Crossover', category: 'strength', target: 'Chest, shoulders and arms with adjustable cables' },
  { id: 'cable-fly', name: 'Cable Fly', category: 'strength', target: 'Chest stretch and squeeze' },
  { id: 'chest-press', name: 'Chest Press Machine', category: 'strength', target: 'Mid chest and triceps' },
  { id: 'incline-chest-press', name: 'Incline Chest Press (Upper Chest)', category: 'strength', target: 'Upper chest' },
  { id: 'pec-deck-fly', name: 'Pec Deck Fly', category: 'strength', target: 'Chest isolation' },
  { id: 'shoulder-press', name: 'Shoulder Press Machine', category: 'strength', target: 'Shoulders' },
  { id: 'leg-extension', name: 'Leg Extension Machine', category: 'strength', target: 'Quadriceps' },
  { id: 'leg-curl', name: 'Leg Curl Machine', category: 'strength', target: 'Hamstrings' },
  { id: 'hack-squat', name: 'Hack Squat Machine', category: 'strength', target: 'Quads and glutes' },
  { id: 'preacher-curl-bench', name: 'Preacher Curl Bench', category: 'weights', target: 'Biceps' },
  { id: 'adjustable-bench-set', name: 'Adjustable Bench Set', category: 'weights', target: 'Flat, incline and decline free weight work' },
  { id: 'dumbbell-rack', name: 'Dumbbell Rack (5 to 50 kg)', category: 'weights', target: 'Full dumbbell range' },
  { id: 'power-rack', name: 'Power Rack', category: 'weights', target: 'Squats, bench and heavy barbell work' },
];

/* ------------------------------ Helpers ------------------------------ */

/** True for karate gear, which this section does not show. */
function isKarateGear(name: string): boolean {
  return /karate|heavy bag|punch|kick|dojo|\bmat\b/.test(name.toLowerCase());
}

/** Group a machine by its name when no category is given. */
function inferCategory(name: string): MachineCategory {
  const value = name.toLowerCase();
  if (/treadmill|elliptical|bike|cycle|rower|rowing|stepper|cardio|cross trainer/.test(value)) return 'cardio';
  if (/dumbbell|barbell|bench|plate|kettlebell|rack|free weight/.test(value)) return 'weights';
  return 'strength';
}

/** The 20 built-in machines, each with its image from the image map. */
function builtInMachines(): ShownMachine[] {
  return BUILT_IN_MACHINES.map((machine) => ({
    id: machine.id,
    name: machine.name,
    target: machine.target,
    photo: IMAGES.machines[machine.id].src,
    category: machine.category,
  }));
}

/** Database machines that visitors may see. Karate gear and machines that are not in good condition are left out. */
function databaseMachines(machines: readonly PublicMachine[]): ShownMachine[] {
  return machines
    .filter((machine) => (!machine.condition || machine.condition === 'good') && !isKarateGear(machine.name))
    .map((machine) => ({
      id: machine.id,
      name: machine.name,
      target: machine.target?.trim() || null,
      photo: machine.photo_url?.trim() || null,
      category: machine.category ?? inferCategory(machine.name),
    }));
}

function filterLabel(key: MachineFilter): string {
  switch (key) {
    case 'all':
      return t('terms.all');
    case 'cardio':
      return t('site.marquee.cardio');
    case 'strength':
      return t('site.marquee.strength');
    case 'weights':
      return WEIGHTS_LABEL;
  }
}

/* ------------------------------ Machine card ------------------------------ */

interface MachineCardProps {
  machine: ShownMachine;
  variants: Variants;
}

/** Photo on top, caption below. Both parts grow with their content, so no caption is ever cut off and rows stay even. */
function MachineCard({ machine, variants }: MachineCardProps) {
  return (
    <motion.li variants={variants} className="group flex flex-col overflow-hidden rounded-card bg-near-black">
      <div className="relative aspect-[4/3] w-full overflow-hidden">
        <SafeImage
          src={machine.photo}
          alt={machine.name}
          fill
          sizes="(min-width: 1280px) 290px, (min-width: 1024px) 24vw, (min-width: 640px) 46vw, 92vw"
          className="absolute inset-0"
          imageClassName="grayscale-[0.3] contrast-110 transition-[opacity,transform] duration-700 ease-out-expo group-hover:scale-105"
        />
        <div aria-hidden="true" className="absolute inset-0 bg-accent/10 mix-blend-overlay" />
        <span className="absolute left-3 top-3 rounded-full bg-white px-3 py-1.5 text-xs font-semibold leading-none text-near-black">
          {filterLabel(machine.category)}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4 text-white transition-colors duration-500 ease-out-expo group-hover:bg-accent group-hover:text-accent-ink">
        <h3 className="text-base font-semibold leading-snug tracking-display">{machine.name}</h3>
        {machine.target ? <p className="text-sm leading-snug opacity-85">{machine.target}</p> : null}
      </div>
    </motion.li>
  );
}

/* ------------------------------ Machines ------------------------------ */

/** Equipment gallery: keyword marquee, category filter chips and a grid of 20 machine cards. */
export function Machines({ machines, className }: MachinesProps) {
  const reduceMotion = useReducedMotion();
  const [filter, setFilter] = useState<MachineFilter>('all');

  const shown = useMemo<ShownMachine[]>(() => {
    const fromDatabase = machines && machines.length > 0 ? databaseMachines(machines) : [];
    return fromDatabase.length >= MACHINES_SHOWN ? fromDatabase : builtInMachines();
  }, [machines]);

  const counts = useMemo<Record<MachineFilter, number>>(() => {
    const result: Record<MachineFilter, number> = { all: shown.length, cardio: 0, strength: 0, weights: 0 };
    for (const machine of shown) result[machine.category] += 1;
    return result;
  }, [shown]);

  const visible = useMemo<ShownMachine[]>(
    () => (filter === 'all' ? shown : shown.filter((machine) => machine.category === filter)),
    [shown, filter],
  );

  const gridVariants = useMemo<Variants>(
    () => ({
      hidden: {},
      show: { transition: { staggerChildren: reduceMotion ? 0 : 0.05 } },
    }),
    [reduceMotion],
  );

  const cardVariants = useMemo<Variants>(
    () => ({
      hidden: { opacity: 0, y: reduceMotion ? 0 : 24, scale: reduceMotion ? 1 : 0.96 },
      show: { opacity: 1, y: 0, scale: 1, transition: { duration: reduceMotion ? 0 : 0.5, ease: EASE } },
    }),
    [reduceMotion],
  );

  return (
    <section id="machines" aria-labelledby="machines-title" className={cn('bg-white text-near-black', className)}>
      {/* Keyword marquee. Decorative. */}
      <div aria-hidden="true" className="overflow-hidden bg-near-black py-5">
        <div className="flex w-max animate-marquee">
          {[0, 1].map((copyIndex) => (
            <ul key={copyIndex} className="flex shrink-0 items-center">
              {MARQUEE_KEYS.map((key, index) => (
                <li key={key} className="flex items-center">
                  <span
                    className={cn(
                      'px-6 text-2xl font-semibold uppercase tracking-display sm:text-4xl',
                      index % 2 === 0 ? 'text-white' : 'text-transparent [-webkit-text-stroke:1px_rgb(255_255_255/0.55)]',
                    )}
                  >
                    {t(key)}
                  </span>
                  <span className="size-2 rounded-full bg-accent" />
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-content px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-28">
        <header className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col items-start gap-5">
            <span className="pill-label text-near-black">{t('site.machines.label')}</span>
            <h2
              id="machines-title"
              className="max-w-2xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance"
            >
              {t('site.machines.title')}
            </h2>
            <p className="max-w-xl text-base leading-relaxed text-muted-gray">{t('site.machines.subtitle')}</p>
          </div>

          {/* Category chips */}
          <div role="group" aria-label={FILTER_GROUP_LABEL} className="flex flex-wrap gap-2 lg:max-w-md lg:justify-end">
            {FILTERS.map((item) => {
              const Icon = item.icon;
              const active = filter === item.key;
              const count = counts[item.key];
              return (
                <button suppressHydrationWarning
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  disabled={count === 0 && item.key !== 'all'}
                  onClick={() => setFilter(item.key)}
                  className={cn(
                    'inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors duration-300 ease-out-expo',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-near-black',
                    'disabled:cursor-not-allowed disabled:opacity-40',
                    active
                      ? 'border-near-black bg-near-black text-white'
                      : 'border-near-black/20 bg-transparent text-near-black hover:border-near-black',
                  )}
                >
                  <Icon aria-hidden="true" strokeWidth={1.75} className={cn('size-4', active && 'text-accent')} />
                  <span>{filterLabel(item.key)}</span>
                  <span className={cn('font-mono text-xs', active ? 'text-white/70' : 'text-muted-gray')}>{count}</span>
                </button>
              );
            })}
          </div>
        </header>

        <div className="mt-10 sm:mt-14" aria-live="polite">
          {visible.length === 0 ? (
            <div className="flex min-h-[14rem] flex-col items-center justify-center gap-4 rounded-card border border-dashed border-near-black/20 p-8 text-center">
              <Dumbbell aria-hidden="true" strokeWidth={1.25} className="size-10 text-muted-gray" />
              <p className="text-base text-muted-gray">{EMPTY_TEXT}</p>
              <button suppressHydrationWarning
                type="button"
                onClick={() => setFilter('all')}
                className="inline-flex h-11 items-center rounded-full border border-near-black px-5 text-sm font-semibold text-near-black transition-colors duration-300 hover:bg-near-black hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-near-black"
              >
                {EMPTY_ACTION}
              </button>
            </div>
          ) : (
            <motion.ul
              key={filter}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
              variants={gridVariants}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.05 }}
            >
              {visible.map((machine) => (
                <MachineCard key={machine.id} machine={machine} variants={cardVariants} />
              ))}
            </motion.ul>
          )}
        </div>
      </div>
    </section>
  );
}

export default Machines;
