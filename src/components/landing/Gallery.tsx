'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'framer-motion';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { SafeImage } from '@/components/ui/SafeImage';
import { IMAGES } from '@/constants/images';
import { t } from '@/constants/translations';
import { cn } from '@/lib/utils';

/* ------------------------------ Types ------------------------------ */

export interface GalleryImage {
  id: string;
  /** Public path or https URL. */
  src: string;
  /** Describes the photo for screen readers. Falls back to the caption. */
  alt?: string | null;
  /** Shown under the photo in the lightbox. */
  caption?: string | null;
}

export interface GalleryProps {
  /** Photos to show. Without any, the 8 built-in photos from the image map are shown. */
  images?: readonly GalleryImage[] | null;
  className?: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Different tile shapes in a repeating pattern make the columns look like a masonry wall. */
const TILE_SHAPES: readonly string[] = [
  'aspect-[3/4]',
  'aspect-square',
  'aspect-[4/5]',
  'aspect-[4/3]',
  'aspect-[2/3]',
  'aspect-[5/4]',
];

const SWIPE_DISTANCE_PX = 60;

/** Texts that have no dictionary key. Plain English, written here on purpose. */
const PHOTO_LABEL = 'Photo';
const OF_LABEL = 'of';
const VIEWER_LABEL = 'Photo viewer';

/** Shown when the gym has no photos of its own yet. Paths and alt texts come from the image map. */
const DEFAULT_IMAGES: readonly GalleryImage[] = IMAGES.gallery.map((asset, index) => ({
  id: `default-${index + 1}`,
  src: asset.src,
  alt: asset.alt,
}));

/* ------------------------------ Tile ------------------------------ */

interface TileProps {
  image: GalleryImage;
  index: number;
  label: string;
  onOpen: (index: number, trigger: HTMLElement) => void;
}

/**
 * Masonry tile. Lime duotone: the photo is turned gray and multiplied over a lime layer, so
 * black stays black and white becomes lime. On hover the real colours fade in.
 */
function Tile({ image, index, label, onOpen }: TileProps) {
  const reduceMotion = useReducedMotion();
  const shape = TILE_SHAPES[index % TILE_SHAPES.length];

  return (
    <motion.li
      className="mb-3 break-inside-avoid"
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.1 }}
    >
      {/* The clip-path reveal sits on an inner layer: the scroll trigger must watch an element that is never clipped. */}
      <motion.div
        variants={{
          hidden: { clipPath: 'inset(0 0 100% 0 round 24px)' },
          show: {
            clipPath: 'inset(0 0 0% 0 round 24px)',
            transition: { duration: reduceMotion ? 0 : 0.9, delay: reduceMotion ? 0 : (index % 4) * 0.08, ease: EASE },
          },
        }}
      >
        <button suppressHydrationWarning
          type="button"
          aria-label={label}
          onClick={(event) => onOpen(index, event.currentTarget)}
          className={cn(
            'group relative block w-full overflow-hidden rounded-card bg-accent',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-near-black',
            shape,
          )}
        >
          {/* Two layers: a lime duotone one, and the real colours that fade in on hover. */}
          <SafeImage
            src={image.src}
            alt=""
            fill
            sizes="(min-width: 1024px) 300px, (min-width: 768px) 33vw, 50vw"
            className="absolute inset-0 mix-blend-multiply"
            imageClassName="grayscale contrast-125 transition-[opacity,transform] duration-700 ease-out-expo group-hover:scale-105"
          />
          <SafeImage
            src={image.src}
            alt=""
            fill
            sizes="(min-width: 1024px) 300px, (min-width: 768px) 33vw, 50vw"
            className="absolute inset-0 opacity-0 transition-opacity duration-500 ease-out-expo group-hover:opacity-100 group-focus-visible:opacity-100"
            imageClassName="transition-[opacity,transform] duration-700 ease-out-expo group-hover:scale-105"
          />
        </button>
      </motion.div>
    </motion.li>
  );
}

/* ------------------------------ Lightbox ------------------------------ */

interface LightboxProps {
  images: readonly GalleryImage[];
  index: number;
  onClose: () => void;
  onStep: (delta: 1 | -1) => void;
}

/** Full-screen viewer: Esc closes, arrow keys and swipe move between photos, Tab stays inside. */
function Lightbox({ images, index, onClose, onStep }: LightboxProps) {
  const reduceMotion = useReducedMotion();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const image = images[index];
  const canStep = images.length > 1;

  // Focus the close button and lock page scroll while the viewer is open.
  useEffect(() => {
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowRight' && canStep) {
        event.preventDefault();
        onStep(1);
      } else if (event.key === 'ArrowLeft' && canStep) {
        event.preventDefault();
        onStep(-1);
      } else if (event.key === 'Tab') {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])');
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canStep, onClose, onStep]);

  const onDragEnd = (_event: PointerEvent | MouseEvent | TouchEvent, info: PanInfo): void => {
    if (!canStep) return;
    if (info.offset.x <= -SWIPE_DISTANCE_PX) onStep(1);
    else if (info.offset.x >= SWIPE_DISTANCE_PX) onStep(-1);
  };

  if (!image) return null;

  const description = image.alt?.trim() || image.caption?.trim() || `${PHOTO_LABEL} ${index + 1}`;

  return (
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={VIEWER_LABEL}
      className="fixed inset-0 z-[100] flex flex-col bg-near-black/95 text-white backdrop-blur-xl"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.3, ease: EASE }}
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-4 p-4 sm:p-6">
        <span className="font-mono text-sm text-muted-gray">
          {index + 1} {OF_LABEL} {images.length}
        </span>
        <button suppressHydrationWarning
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t('site.gallery.close')}
          className="flex size-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-300 hover:bg-white hover:text-near-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      {/* Photo. The backdrop click closes; the photo itself can be dragged to swipe. */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-4 sm:px-20"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <motion.div
          key={image.id}
          className="relative h-full w-full cursor-grab active:cursor-grabbing"
          drag={canStep ? 'x' : false}
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.2}
          onDragEnd={onDragEnd}
          initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: reduceMotion ? 0 : 0.4, ease: EASE }}
        >
          <SafeImage
            src={image.src}
            alt={description}
            fill
            sizes="100vw"
            className="bg-none"
            imageClassName="select-none object-contain"
          />
        </motion.div>

        {canStep ? (
          <>
            <button suppressHydrationWarning
              type="button"
              onClick={() => onStep(-1)}
              aria-label={t('site.gallery.previous')}
              className="absolute left-3 top-1/2 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-300 hover:bg-white hover:text-near-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex"
            >
              <ArrowLeft aria-hidden="true" className="size-5" />
            </button>
            <button suppressHydrationWarning
              type="button"
              onClick={() => onStep(1)}
              aria-label={t('site.gallery.next')}
              className="absolute right-3 top-1/2 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-accent-ink transition-opacity duration-300 hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:flex"
            >
              <ArrowRight aria-hidden="true" className="size-5" />
            </button>
          </>
        ) : null}
      </div>

      {/* Caption and phone arrows */}
      <div className="flex items-center justify-between gap-4 p-4 sm:p-6">
        <p className="min-h-[1.5rem] flex-1 text-center text-sm text-white/80 sm:text-base">{image.caption?.trim() || ''}</p>
      </div>
      {canStep ? (
        <div className="flex items-center justify-center gap-3 pb-6 sm:hidden">
          <button suppressHydrationWarning
            type="button"
            onClick={() => onStep(-1)}
            aria-label={t('site.gallery.previous')}
            className="flex size-12 items-center justify-center rounded-full bg-white/10 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ArrowLeft aria-hidden="true" className="size-5" />
          </button>
          <button suppressHydrationWarning
            type="button"
            onClick={() => onStep(1)}
            aria-label={t('site.gallery.next')}
            className="flex size-12 items-center justify-center rounded-full bg-accent text-accent-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <ArrowRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      ) : null}
    </motion.div>
  );
}

/* ------------------------------ Gallery ------------------------------ */

/** Masonry wall of gym photos in lime duotone, with a keyboard and swipe friendly lightbox. */
export function Gallery({ images, className }: GalleryProps) {
  const list = useMemo<readonly GalleryImage[]>(
    () => (images && images.length > 0 ? images : DEFAULT_IMAGES),
    [images],
  );

  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [mounted, setMounted] = useState<boolean>(false);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => setMounted(true), []);

  const open = useCallback((index: number, trigger: HTMLElement): void => {
    triggerRef.current = trigger;
    setOpenIndex(index);
  }, []);

  const close = useCallback((): void => {
    setOpenIndex(null);
    // Give focus back to the tile that opened the viewer.
    triggerRef.current?.focus();
  }, []);

  const step = useCallback(
    (delta: 1 | -1): void => {
      setOpenIndex((current) => {
        if (current === null || list.length === 0) return current;
        return (current + delta + list.length) % list.length;
      });
    },
    [list.length],
  );

  // Close the viewer if the photo list shrinks below the open photo.
  const viewerIndex = openIndex !== null && openIndex < list.length ? openIndex : null;

  return (
    <section id="gallery" aria-labelledby="gallery-title" className={cn('bg-white text-near-black', className)}>
      <div className="mx-auto max-w-content px-4 pb-20 sm:px-6 sm:pb-28 lg:px-8 lg:pb-36">
        <header className="flex flex-col items-start gap-5">
          <span className="pill-label text-near-black">{t('site.gallery.label')}</span>
          <h2
            id="gallery-title"
            className="max-w-2xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance"
          >
            {t('site.gallery.title')}
          </h2>
        </header>

        <div className="mt-10 sm:mt-14">
          <ul className="columns-2 gap-3 md:columns-3 lg:columns-4">
            {list.map((image, index) => (
              <Tile
                key={image.id}
                image={image}
                index={index}
                label={image.alt?.trim() || image.caption?.trim() || `${PHOTO_LABEL} ${index + 1}`}
                onOpen={open}
              />
            ))}
          </ul>
        </div>
      </div>

      {mounted
        ? createPortal(
            <AnimatePresence>
              {viewerIndex !== null ? <Lightbox images={list} index={viewerIndex} onClose={close} onStep={step} /> : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </section>
  );
}

export default Gallery;
