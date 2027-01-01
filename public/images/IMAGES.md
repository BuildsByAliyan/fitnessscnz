# Gymora images: replace list

All photos of the website live in `public/images/`. Their paths and alt texts are written in `src/constants/images.ts`.

## How to replace an image

1. Take your real photo and resize it to the size shown for that file in the table below.
2. Convert it to WebP (for example with squoosh.app). The share image stays JPG.
3. Give it EXACTLY the same file name and copy it into the same folder under `public/images`, overwriting the old file.
4. Restart `npm run dev` (or redeploy). No code change is needed.

Logo: replace `public/brand/logo.png` (and `logo-mark.png`) and regenerate the icons in `public/icons` if the artwork changes. See the README, section "Replacing the logo".

If a file is missing or broken, the site shows a dark box with the FS mark instead of a broken image.

## Status words

- **placeholder**: a designed stand-in. Replace it with a real photo.
- **final**: a real picture that is in use. Replace it only if you have a better one.

## Images (41 files)

| File | Folder | Size (px) | Max KB | Where it is used | Status |
|---|---|---|---|---|---|
| `hero-gym-floor-evening.webp` | `hero/` | 1920x1080 | 300 | Hero background (Hero.tsx) | final |
| `about-power-zone.webp` | `about/` | 1200x1500 | 150 | About zone card: Power zone | placeholder |
| `about-cardio-zone.webp` | `about/` | 1200x1500 | 150 | About zone card: Cardio zone | placeholder |
| `about-karate-dojo.webp` | `about/` | 1200x1500 | 150 | About zone card: Karate dojo | placeholder |
| `about-free-weights-zone.webp` | `about/` | 1200x1500 | 150 | About zone card: Free weights zone | placeholder |
| `treadmill.webp` | `machines/` | 1200x900 | 120 | Machines section card: Treadmill | final |
| `elliptical-cross-trainer.webp` | `machines/` | 1200x900 | 120 | Machines section card: Elliptical Cross Trainer | final |
| `spin-exercise-bike.webp` | `machines/` | 1200x900 | 120 | Machines section card: Spin Exercise Bike | final |
| `leg-press.webp` | `machines/` | 1200x900 | 120 | Machines section card: Leg Press Machine | final |
| `smith-machine.webp` | `machines/` | 1200x900 | 120 | Machines section card: Smith Machine | final |
| `lat-pulldown.webp` | `machines/` | 1200x900 | 120 | Machines section card: Lat Pulldown | final |
| `seated-cable-row.webp` | `machines/` | 1200x900 | 120 | Machines section card: Seated Cable Row | final |
| `cable-crossover.webp` | `machines/` | 1200x900 | 120 | Machines section card: Cable Crossover | final |
| `cable-fly.webp` | `machines/` | 1200x900 | 120 | Machines section card: Cable Fly | final |
| `chest-press.webp` | `machines/` | 1200x900 | 120 | Machines section card: Chest Press Machine | final |
| `incline-chest-press.webp` | `machines/` | 1200x900 | 120 | Machines section card: Incline Chest Press | final |
| `pec-deck-fly.webp` | `machines/` | 1200x900 | 120 | Machines section card: Pec Deck Fly | final |
| `shoulder-press.webp` | `machines/` | 1200x900 | 120 | Machines section card: Shoulder Press Machine | final |
| `leg-extension.webp` | `machines/` | 1200x900 | 120 | Machines section card: Leg Extension Machine | final |
| `leg-curl.webp` | `machines/` | 1200x900 | 120 | Machines section card: Leg Curl Machine | final |
| `hack-squat.webp` | `machines/` | 1200x900 | 120 | Machines section card: Hack Squat Machine | final |
| `preacher-curl-bench.webp` | `machines/` | 1200x900 | 120 | Machines section card: Preacher Curl Bench | final |
| `adjustable-bench-set.webp` | `machines/` | 1200x900 | 120 | Machines section card: Adjustable Bench Set | final |
| `dumbbell-rack.webp` | `machines/` | 1200x900 | 120 | Machines section card: Dumbbell Rack | final |
| `power-rack.webp` | `machines/` | 1200x900 | 120 | Machines section card: Power Rack | final |
| `karate-kids-class.webp` | `karate/` | 1600x1000 | 150 | Karate programs: kids group | final |
| `karate-adult-training.webp` | `karate/` | 1600x1000 | 150 | Karate programs: adults group | final |
| `karate-belt-grading.webp` | `karate/` | 1600x1000 | 150 | Karate programs: belt grading | final |
| `karate-coach-portrait.webp` | `karate/` | 800x1000 | 100 | Karate head coach card | final |
| `trainer-portrait-01.webp` | `trainers/` | 800x1000 | 100 | Trainers section card 1 | final |
| `trainer-portrait-02.webp` | `trainers/` | 800x1000 | 100 | Trainers section card 2 | final |
| `trainer-portrait-03.webp` | `trainers/` | 800x1000 | 100 | Trainers section card 3 | final |
| `gallery-photo-01.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 1 | placeholder |
| `gallery-photo-02.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 2 | placeholder |
| `gallery-photo-03.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 3 | placeholder |
| `gallery-photo-04.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 4 | placeholder |
| `gallery-photo-05.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 5 | placeholder |
| `gallery-photo-06.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 6 | placeholder |
| `gallery-photo-07.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 7 | placeholder |
| `gallery-photo-08.webp` | `gallery/` | 1200x(800 to 1500) | 150 | Gallery masonry tile 8 | placeholder |
| `og-share-1200x630.jpg` | `seo/` | 1200x630 | 200 | Open Graph / Twitter share image | final |

The hero is the only image that loads first. All other photos load as the visitor scrolls.

The share image (`seo/og-share-1200x630.jpg`) shows the TG logo, the gym name and one tagline line. If you replace it, keep the text large enough to read on a phone and do not put other brand logos in it.

Gallery tiles 03 and 07 are dark designed placeholders (the FS mark on a dark gradient). Replace them with real photos of your gym.


## Fitness SCNZ
The hero, about, gallery and machine pictures are SAMPLE stock photos so the website looks complete in the demo. Replace each file with a real photo of Fitness SCNZ (same file name, same shape) before the real launch. The trainer portraits are placeholders on purpose: no stranger's face is used for a trainer.
