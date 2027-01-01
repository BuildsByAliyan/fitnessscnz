'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { animate, motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Logo, type LogoGym } from '@/components/ui/Logo';
import { IMAGES } from '@/constants/images';
import { t } from '@/constants/translations';
import { cn } from '@/lib/utils';

/* ------------------------------ Types ------------------------------ */

/** Gym fields the hero reads. A full Gym row fits this shape. */
export interface HeroGym extends LogoGym {
  phone?: string | null;
  whatsapp?: string | null;
  city?: string | null;
}

export interface HeroProps {
  /** The gym shown on the page. Fitness SCNZ defaults apply when empty. */
  gym?: HeroGym | null;
  /**
   * Hero photo (public path or https URL). Leave it out to use the built-in hero image,
   * or pass null to show the built-in dark artwork instead of a photo.
   */
  imageSrc?: string | null;
  /**
   * Real number of active members. Pass it only when it comes from the database:
   * without a positive number the member stat is replaced by a neutral one, never by an invented figure.
   */
  memberCount?: number;
  className?: string;
}

interface ProofItem {
  id: string;
  /** Plain text value, or a number that counts up on mount. */
  value: string | { count: number; suffix: string };
  label: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const HEADLINE_KEYS = ['site.hero.line1', 'site.hero.line2', 'site.hero.line3'] as const;

/** The count-up never starts at zero. It begins at this share of the final number. */
const COUNT_START_SHARE = 0.6;

/**
 * Headline size: fluid with width and height, capped by width on phones so "Stay disciplined." fits one line.
 * The leading class must come AFTER this size in cn(): tailwind-merge drops an earlier leading-* when a text-size follows it.
 */
const HEADLINE_SIZE =
  'text-[clamp(2rem,min(10.5vw,4vw_+_4svh),5.5rem)] short:text-[clamp(2rem,min(10.5vw,3vw_+_3svh),3.75rem)]';

/** Slim proof row texts. Plain English constants, written here because they have no dictionary key. */
const PROGRAMS_VALUE = '24/7';
const PROGRAMS_LABEL = 'Day and night';
const DAYS_VALUE = 'Daily';
const DAYS_LABEL = 'No closing hour';
const QR_VALUE = 'QR';
const QR_LABEL = 'Smart entry and attendance';

/* ------------------------------ Count-up ------------------------------ */

interface CountUpProps {
  to: number;
  suffix?: string;
  duration?: number;
}

/**
 * Counts up as soon as it mounts. The final number is what the server renders and what reduced-motion
 * visitors see, and the animation starts near the final number, so "0+" is never visible.
 */
function CountUp({ to, suffix = '', duration = 1.4 }: CountUpProps) {
  const reduceMotion = useReducedMotion();
  const [value, setValue] = useState<number>(to);

  useEffect(() => {
    if (reduceMotion) {
      setValue(to);
      return;
    }
    const controls = animate(Math.round(to * COUNT_START_SHARE), to, {
      duration,
      ease: EASE,
      onUpdate: (latest) => setValue(Math.round(latest)),
    });
    return () => controls.stop();
  }, [to, duration, reduceMotion]);

  return (
    <span className="tabular-nums">
      {value.toLocaleString('en-US')}
      {suffix}
    </span>
  );
}

/* ------------------------------ Proof row ------------------------------ */

function ProofRow({ items, delay }: { items: readonly ProofItem[]; delay: number }) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.ul
      className="glass grid grid-cols-3 divide-x divide-white/15 overflow-hidden"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.8, delay: reduceMotion ? 0 : delay, ease: EASE }}
    >
      {items.map((item) => (
        <li key={item.id} className="min-w-0 px-3 py-3 sm:px-6 sm:py-4 short:py-2.5">
          <p className="truncate font-mono text-lg font-semibold leading-none tracking-display text-white sm:text-2xl short:text-lg">
            {typeof item.value === 'string' ? item.value : <CountUp to={item.value.count} suffix={item.value.suffix} />}
          </p>
          <p className="mt-1.5 text-xs leading-snug text-white/80 sm:text-sm">{item.label}</p>
        </li>
      ))}
    </motion.ul>
  );
}

/* ------------------------------ Hero ------------------------------ */

/**
 * Top of the landing page: one full screen, full-bleed dark hero with a rounded bottom edge.
 * It holds the 3-line headline, one supporting line, two buttons and one slim proof row.
 * The fixed navbar floats over the top of it.
 */
export function Hero({ gym, imageSrc, memberCount, className }: HeroProps) {
  const reduceMotion = useReducedMotion();
  const heroRef = useRef<HTMLDivElement>(null);
  const [imageFailed, setImageFailed] = useState<boolean>(false);

  const photoSrc = imageSrc === undefined ? IMAGES.hero.src : imageSrc;
  const showPhoto = Boolean(photoSrc) && !imageFailed;

  // Background parallax. The range is flat for reduced motion, so server and client markup match.
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ['start start', 'end start'] });
  const parallaxY = useTransform(scrollYProgress, [0, 1], ['0%', reduceMotion ? '0%' : '10%']);

  const hasMembers = typeof memberCount === 'number' && Number.isFinite(memberCount) && memberCount > 0;
  const firstItem: ProofItem = hasMembers
    ? { id: 'members', value: { count: Math.round(memberCount), suffix: '+' }, label: t('site.hero.membersLabel') }
    : { id: 'programs', value: PROGRAMS_VALUE, label: PROGRAMS_LABEL };
  const proofItems: readonly ProofItem[] = [
    firstItem,
    { id: 'days', value: DAYS_VALUE, label: DAYS_LABEL },
    { id: 'qr', value: QR_VALUE, label: QR_LABEL },
  ];

  return (
    <section id="top" aria-label={gym?.name?.trim() || undefined} className={cn('bg-white', className)}>
      <div
        ref={heroRef}
        className="relative isolate flex h-svh min-h-[32rem] flex-col overflow-hidden rounded-b-4xl bg-near-black text-white"
      >
        {/* Background: hero photo, or the built-in artwork when there is no photo */}
        <motion.div aria-hidden="true" style={{ y: parallaxY }} className="absolute inset-x-0 -top-[10%] -z-10 h-[120%]">
          <motion.div
            className="absolute inset-0"
            initial={{ scale: 1.06 }}
            animate={{ scale: 1 }}
            transition={{ duration: reduceMotion ? 0 : 2.2, ease: EASE }}
          >
            {showPhoto && photoSrc ? (
              <>
                <Image
                  src={photoSrc}
                  alt=""
                  fill
                  priority
                  quality={75}
                  sizes="100vw"
                  onError={() => setImageFailed(true)}
                  className="object-cover grayscale-[0.3] contrast-110"
                />
                <div className="absolute inset-0 bg-accent/10 mix-blend-overlay" />
              </>
            ) : (
              <>
                <div className="absolute inset-0 bg-[radial-gradient(60%_70%_at_75%_35%,rgb(255_31_61/0.2),transparent_70%)]" />
                <div className="absolute inset-0 bg-[radial-gradient(45%_50%_at_8%_100%,rgb(255_31_61/0.1),transparent_70%)]" />
                <div className="absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.04)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.04)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
                <div className="absolute right-[4%] top-1/2 origin-right -translate-y-1/2 scale-[0.6] opacity-[0.08] sm:scale-100">
                  <Logo variant="mark" gym={gym} height={360} />
                </div>
              </>
            )}
          </motion.div>
          {/* Dark gradients keep the text readable (WCAG AA) on top of any photo */}
          <div className="absolute inset-0 bg-gradient-to-r from-near-black/90 via-near-black/55 to-near-black/10" />
          <div className="absolute inset-0 bg-gradient-to-t from-near-black via-near-black/40 to-near-black/30" />
        </motion.div>

        <div className="relative z-10 mx-auto flex w-full max-w-content flex-1 flex-col justify-between gap-6 px-5 pb-5 pt-24 sm:px-8 sm:pb-6 sm:pt-28 lg:px-10 short:gap-3 short:pb-4 short:pt-20">
          {/* Headline, one supporting line and the two buttons, centred in the space above the proof row */}
          <div className="flex flex-1 flex-col justify-center">
            <h1 className={cn('max-w-4xl font-semibold tracking-display text-white', HEADLINE_SIZE, 'leading-[1.05]')}>
              {HEADLINE_KEYS.map((key, index) => (
                <span key={key} className="block overflow-hidden pb-[0.08em]">
                  <motion.span
                    className="block"
                    initial={{ y: '110%' }}
                    animate={{ y: 0 }}
                    transition={{ duration: reduceMotion ? 0 : 0.9, delay: reduceMotion ? 0 : 0.15 + index * 0.1, ease: EASE }}
                  >
                    {t(key)}
                  </motion.span>
                </span>
              ))}
            </h1>

            <motion.p
              className="mt-4 max-w-xl text-base leading-relaxed text-white/85 text-pretty sm:mt-6 sm:text-lg short:mt-3 short:text-base"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.8, delay: reduceMotion ? 0 : 0.5, ease: EASE }}
            >
              {t('site.hero.proofText')}
            </motion.p>

            <motion.div
              className="mt-6 flex flex-wrap items-center gap-3 sm:mt-8 short:mt-4"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.8, delay: reduceMotion ? 0 : 0.6, ease: EASE }}
            >
              <Button href="/admission" size="lg">
                {t('site.hero.joinNow')}
              </Button>
              <Button href="#about" variant="secondary" size="lg">
                {t('site.hero.aboutGym')}
              </Button>
            </motion.div>
          </div>

          <ProofRow items={proofItems} delay={0.75} />
        </div>
      </div>
    </section>
  );
}

export default Hero;
