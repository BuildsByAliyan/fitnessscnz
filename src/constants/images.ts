/**
 * Every image path and alt text on the site lives here, and nowhere else.
 * Components import from IMAGES and never type a path by hand.
 *
 * To use a real photo, put it at the same path with the same file name (see public/images/IMAGES.md).
 * No code change is needed. Keep the width and height below in sync if you change the shape of a photo.
 */

export interface ImageAsset {
  src: string;
  alt: string;
  width: number;
  height: number;
}

/** Folder that holds all site images. */
export const IMAGES_BASE_PATH = '/images';

function image(path: string, alt: string, width: number, height: number): ImageAsset {
  return { src: `${IMAGES_BASE_PATH}/${path}`, alt, width, height };
}

/** The 20 machines and equipment cards of the website, in display order. The id is also the file name. */
export const MACHINE_IDS = [
  'treadmill',
  'elliptical-cross-trainer',
  'spin-exercise-bike',
  'leg-press',
  'smith-machine',
  'lat-pulldown',
  'seated-cable-row',
  'cable-crossover',
  'cable-fly',
  'chest-press',
  'incline-chest-press',
  'pec-deck-fly',
  'shoulder-press',
  'leg-extension',
  'leg-curl',
  'hack-squat',
  'preacher-curl-bench',
  'adjustable-bench-set',
  'dumbbell-rack',
  'power-rack',
] as const;

export type MachineId = (typeof MACHINE_IDS)[number];

const MACHINE_ALTS: Record<MachineId, string> = {
  'treadmill': 'Treadmill at Fitness SCNZ',
  'elliptical-cross-trainer': 'Elliptical Cross Trainer at Fitness SCNZ',
  'spin-exercise-bike': 'Spin Exercise Bike at Fitness SCNZ',
  'leg-press': 'Leg Press Machine at Fitness SCNZ',
  'smith-machine': 'Smith Machine at Fitness SCNZ',
  'lat-pulldown': 'Lat Pulldown at Fitness SCNZ',
  'seated-cable-row': 'Seated Cable Row at Fitness SCNZ',
  'cable-crossover': 'Cable Crossover at Fitness SCNZ',
  'cable-fly': 'Cable Fly at Fitness SCNZ',
  'chest-press': 'Chest Press Machine at Fitness SCNZ',
  'incline-chest-press': 'Incline Chest Press (Upper Chest) at Fitness SCNZ',
  'pec-deck-fly': 'Pec Deck Fly at Fitness SCNZ',
  'shoulder-press': 'Shoulder Press Machine at Fitness SCNZ',
  'leg-extension': 'Leg Extension Machine at Fitness SCNZ',
  'leg-curl': 'Leg Curl Machine at Fitness SCNZ',
  'hack-squat': 'Hack Squat Machine at Fitness SCNZ',
  'preacher-curl-bench': 'Preacher Curl Bench at Fitness SCNZ',
  'adjustable-bench-set': 'Adjustable Bench Set at Fitness SCNZ',
  'dumbbell-rack': 'Dumbbell Rack (5 to 50 kg) at Fitness SCNZ',
  'power-rack': 'Power Rack at Fitness SCNZ',
};

const machines = Object.fromEntries(
  MACHINE_IDS.map((id) => [id, image(`machines/${id}.webp`, MACHINE_ALTS[id], 1200, 900)]),
) as Record<MachineId, ImageAsset>;

export const IMAGES = {
  hero: image('hero/hero-gym-floor-evening.webp', 'The gym floor at Fitness SCNZ', 1920, 1080),
  about: {
    power: image('about/about-power-zone.webp', 'Weight machines in the power zone', 1200, 1500),
    cardio: image('about/about-cardio-zone.webp', 'Treadmills and bikes in the cardio zone', 1200, 1500),
    karate: image('about/about-karate-dojo.webp', 'Training area at Fitness SCNZ', 1200, 1500),
    freeWeights: image('about/about-free-weights-zone.webp', 'Dumbbell rack and benches in the free weights zone', 1200, 1500),
  },
  machines,
  karate: {
    kids: image('karate/karate-kids-class.webp', 'Training session', 1600, 1000),
    adults: image('karate/karate-adult-training.webp', 'Training session', 1600, 1000),
    belt: image('karate/karate-belt-grading.webp', 'Training session', 1600, 1000),
    coach: image('karate/karate-coach-portrait.webp', 'Coach portrait', 800, 1000),
  },
  trainers: [
    image('trainers/trainer-portrait-01.webp', 'Gym trainer 1 portrait', 800, 1000),
    image('trainers/trainer-portrait-02.webp', 'Gym trainer 2 portrait', 800, 1000),
    image('trainers/trainer-portrait-03.webp', 'Gym trainer 3 portrait', 800, 1000),
  ],
  gallery: [
    image('gallery/gallery-photo-01.webp', 'Wide view of the gym floor', 1200, 1000),
    image('gallery/gallery-photo-02.webp', 'Close-up of barbells and plates', 1200, 1300),
    image('gallery/gallery-photo-03.webp', 'Men doing cable exercises', 1200, 900),
    image('gallery/gallery-photo-04.webp', 'Training at Fitness SCNZ', 1200, 1500),
    image('gallery/gallery-photo-05.webp', 'Treadmill row with evening light', 1200, 1100),
    image('gallery/gallery-photo-06.webp', 'Training at Fitness SCNZ', 1200, 800),
    image('gallery/gallery-photo-07.webp', 'Dumbbell rack close-up', 1200, 1400),
    image('gallery/gallery-photo-08.webp', 'Reception and entrance area of a modern gym', 1200, 1200),
  ],
  seo: {
    share: image('seo/og-share-1200x630.jpg', 'Fitness SCNZ - Open 24 hours, Shah Faisal Town, Karachi', 1200, 630),
  },
} as const satisfies Record<string, ImageAsset | readonly ImageAsset[] | Record<string, ImageAsset>>;

/** Image of a machine card. Returns null for an id that has no picture (for example a machine added later). */
export function getMachineImage(id: string): ImageAsset | null {
  return (MACHINE_IDS as readonly string[]).includes(id) ? machines[id as MachineId] : null;
}

/** Same as getMachineImage, but an unknown id gets a neutral equipment picture instead of null. */
export function getMachineImageOrDefault(id: string): ImageAsset {
  return getMachineImage(id) ?? IMAGES.machines['adjustable-bench-set'];
}
