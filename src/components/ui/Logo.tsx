'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Anton } from 'next/font/google';
import { APP_NAME } from '@/constants/config';
import { BRAND_LIME, BRAND_NAME, BRAND_SHORT, BRAND_TAGLINE, LOGO_ALT, LOGO_RATIO, LOGO_SRC, BACKGROUND_COLOR } from '@/constants/brand';
import { cn } from '@/lib/utils';
import { t } from '@/constants/translations';
import type { Gym } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

/**
 * - mark: the gym monogram only (white FS mark for Fitness SCNZ, from public/brand/logo.png)
 * - lockup: monogram + the gym name as a heavy condensed wordmark ("FS FITNESS SCNZ"). Use in navbars, sidebar, footer.
 * - lockup-full: monogram + FITNESS SCNZ + FITNESS . KARATE, built from the logo file and text. Use on big brand surfaces only.
 * - gymora-wordmark: the product name "GYMORA" as styled text
 * - watermark: the gym name as a very large faint wordmark for page backgrounds (footer). Decorative, hidden from screen readers.
 *   It takes its colour from the text colour of the parent (`text-white/5`) and a fluid size unless `height` is given.
 */
export type LogoVariant = 'mark' | 'lockup' | 'lockup-full' | 'gymora-wordmark' | 'watermark';
export type LogoSize = 'sm' | 'md' | 'lg' | 'xl';

/** Only the branding fields are needed, so a full Gym row or a small subset both work. */
export type LogoGym = Pick<Gym, 'name'> & Partial<Pick<Gym, 'logo_url'>>;

export interface LogoProps {
  variant?: LogoVariant;
  size?: LogoSize;
  /** Exact height in px of the monogram (or of the artwork). Overrides `size`. The mark is never below 24 px. */
  height?: number;
  /** The gym whose logo is shown. Without it (or without a logo_url) the Fitness SCNZ files are used. */
  gym?: LogoGym | null;
  /** Text of the wordmark. Defaults to the gym name without spaces, e.g. "Fitness SCNZ" -> "FITNESS SCNZ". */
  wordmark?: string;
  /** Preload the image, for logos above the fold (navbar, login, hero). */
  priority?: boolean;
  /** Adds clear space around the logo (about the height of the letter T). */
  clearSpace?: boolean;
  /** Turns the artwork solid near-black, for the rare logo on a light background (receipts, print). */
  onLight?: boolean;
  className?: string;
}

/* ------------------------------ Assets and sizes ------------------------------ */

// Heavy condensed grotesque, the closest free match to the reference wordmark.
const wordmarkFont = Anton({ subsets: ['latin'], weight: '400', display: 'swap' });

const DEFAULT_WORDMARK = BRAND_SHORT;
/** Spelled-out gym name used for image alt text. */
const DEFAULT_ALT = BRAND_NAME;

const MIN_MARK_HEIGHT = 24;

const MARK_HEIGHTS: Record<LogoSize, number> = { sm: 24, md: 32, lg: 44, xl: 64 };
const FULL_HEIGHTS: Record<LogoSize, number> = { sm: 36, md: 48, lg: 72, xl: 112 };
const GYMORA_SIZES: Record<LogoSize, number> = { sm: 14, md: 18, lg: 26, xl: 40 };

/** Anton cap height is 0.859 em; the wordmark capitals are drawn at this share of the monogram height. */
const ANTON_CAP_HEIGHT = 0.859;
const WORDMARK_CAP_SHARE = 0.78;
const WORDMARK_GAP_SHARE = 0.34;

/** The slanted logo needs about this much room on each side, measured against its height. */
const CLEAR_SPACE_RATIO = 0.3;

/* ------------------------------ Helpers ------------------------------ */

function isLocalPath(url: string): boolean {
  return url.startsWith('/') && !url.startsWith('//');
}

/** Only absolute http(s) URLs and local paths are accepted from the database. */
function isUsableLogoUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return isLocalPath(trimmed) || /^https?:\/\//i.test(trimmed);
}

/** "Fitness SCNZ" -> "FITNESS SCNZ". Everything after "and" / "&" is dropped, spaces are removed. */
function deriveWordmark(gym: LogoGym | null | undefined, override?: string): string {
  const raw = override?.trim() || gym?.name?.trim();
  if (!raw) return DEFAULT_WORDMARK;
  const short = override ? raw : raw.replace(/\s+(and|&)\s+.*$/i, '');
  return short.replace(/\s+/g, '').toUpperCase() || DEFAULT_WORDMARK;
}

/** "Fitness SCNZ" -> "FITNESS SCNZ" (spaces kept), for the large watermark. */
function deriveWatermarkText(gym: LogoGym | null | undefined, override?: string): string {
  const raw = override?.trim() || gym?.name?.trim();
  if (!raw) return 'FITNESS SCNZ';
  const short = override ? raw : raw.replace(/\s+(and|&)\s+.*$/i, '');
  return short.toUpperCase();
}

/* ------------------------------ Pieces ------------------------------ */

interface ArtworkProps {
  height: number;
  gym: LogoGym | null | undefined;
  priority: boolean;
  onLight: boolean;
  /** Decorative when a visible text label sits next to it. */
  decorative?: boolean;
}

/** Drawn when no logo file can be loaded, so a broken image icon never shows: a red rounded square with "FS". */
function FallbackMark({ height, decorative }: { height: number; decorative: boolean }) {
  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : LOGO_ALT}
      aria-hidden={decorative ? true : undefined}
      className={cn(wordmarkFont.className, 'inline-flex shrink-0 select-none items-center justify-center uppercase')}
      style={{
        width: height,
        height,
        borderRadius: Math.round(height * 0.22),
        backgroundColor: BRAND_LIME,
        color: BACKGROUND_COLOR,
        fontSize: height * 0.6,
        lineHeight: 1,
        letterSpacing: '-0.02em',
      }}
    >
      FS
    </span>
  );
}

/** The monogram image. The gym's own logo_url takes over when it loads; if every file fails, a drawn FS is shown instead. */
function Artwork({ height, gym, priority, onLight, decorative = false }: ArtworkProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [bundledFailed, setBundledFailed] = useState(false);

  const customUrl = isUsableLogoUrl(gym?.logo_url) ? gym.logo_url.trim() : null;
  const useCustom = customUrl !== null && customUrl !== failedUrl;

  if (!useCustom && bundledFailed) return <FallbackMark height={height} decorative={decorative} />;

  const src = useCustom ? customUrl : LOGO_SRC;

  // next/image needs a width. It is a hint for the bundled file; the style keeps the real shape from the height (width: auto).
  const width = Math.round(height * LOGO_RATIO);
  const alt = decorative ? '' : gym?.name ? `${gym.name} logo` : LOGO_ALT;

  return (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={height}
      priority={priority}
      // Remote logos come from any host the owner pasted, so skip the optimiser allow-list for them.
      unoptimized={useCustom && !isLocalPath(src)}
      onError={useCustom ? () => setFailedUrl(customUrl) : () => setBundledFailed(true)}
      className={cn('block shrink-0 object-contain', onLight && 'brightness-0')}
      style={{ height, width: 'auto', maxWidth: 'none' }}
    />
  );
}

/** Heavy condensed capitals with tight tracking, like the reference wordmark. */
function Wordmark({ text, capHeight, onLight }: { text: string; capHeight: number; onLight: boolean }) {
  return (
    <span
      lang="en"
      className={cn(
        wordmarkFont.className,
        'select-none whitespace-nowrap uppercase',
        onLight ? 'text-near-black' : 'text-text',
      )}
      // line-height 1 centres Anton capitals in the box, so they line up with the monogram.
      style={{ fontSize: capHeight / ANTON_CAP_HEIGHT, lineHeight: 1, letterSpacing: '-0.015em' }}
    >
      {text}
    </span>
  );
}

/** Large faint gym name. The colour comes from the parent (`text-current`), so the footer decides how faint it is. */
function WatermarkText({ text, fontSize }: { text: string; fontSize?: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        wordmarkFont.className,
        'pointer-events-none block select-none whitespace-nowrap uppercase tracking-tight text-current',
        // Fluid by default: never wider than the viewport, so the page edge never crops it.
        fontSize === undefined && 'text-[clamp(4rem,17vw,16rem)]',
      )}
      // Line height is inline because tailwind-merge would drop a leading-* class that comes before the text-[clamp()] size.
      style={fontSize === undefined ? { lineHeight: 1 } : { fontSize, lineHeight: 1 }}
    >
      {text}
    </span>
  );
}

/** Plain styled text "GYMORA" in Inter ExtraBold italic, used until a real Gymora logo exists. */
function GymoraWordmark({ fontSize }: { fontSize: number }) {
  return (
    <span
      role="img"
      aria-label={APP_NAME}
      lang="en"
      className="inline-block select-none font-sans font-extrabold italic uppercase leading-none text-text"
      style={{ fontSize, letterSpacing: '0.18em' }}
    >
      <span aria-hidden="true">{APP_NAME}</span>
    </span>
  );
}

/* ------------------------------ Logo ------------------------------ */

/**
 * The only component in the app that renders logos. The bundled file path comes from src/constants/brand.ts.
 * A gym's own `logo_url` replaces the bundled monogram; if it fails to load the bundled file takes over, and if that fails a drawn FS is shown.
 * The shipped PNG is made for dark backgrounds.
 */
export function Logo({
  variant = 'lockup',
  size = 'md',
  height,
  gym,
  wordmark,
  priority = false,
  clearSpace = false,
  onLight = false,
  className,
}: LogoProps) {
  const sizeTable = variant === 'lockup-full' ? FULL_HEIGHTS : MARK_HEIGHTS;
  const requested = height ?? (variant === 'gymora-wordmark' ? GYMORA_SIZES[size] : sizeTable[size]);
  const renderedHeight = variant === 'lockup-full' || variant === 'gymora-wordmark' ? requested : Math.max(MIN_MARK_HEIGHT, requested);
  const padding = clearSpace ? Math.round(renderedHeight * CLEAR_SPACE_RATIO) : 0;

  if (variant === 'watermark') {
    return (
      <span aria-hidden="true" className={cn('block', className)}>
        <WatermarkText text={deriveWatermarkText(gym, wordmark)} fontSize={height} />
      </span>
    );
  }

  if (variant === 'gymora-wordmark') {
    return (
      <span className={cn('inline-flex items-center', className)} style={{ padding }}>
        <GymoraWordmark fontSize={renderedHeight} />
      </span>
    );
  }

  if (variant === 'lockup') {
    const text = deriveWordmark(gym, wordmark);
    return (
      <span
        aria-label={gym?.name ?? DEFAULT_ALT}
        role="img"
        className={cn('inline-flex shrink-0 items-center', className)}
        style={{ padding, gap: Math.round(renderedHeight * WORDMARK_GAP_SHARE) }}
      >
        <Artwork height={renderedHeight} gym={gym} priority={priority} onLight={onLight} decorative />
        <Wordmark text={text} capHeight={renderedHeight * WORDMARK_CAP_SHARE} onLight={onLight} />
      </span>
    );
  }

  if (variant === 'lockup-full') {
    const text = deriveWatermarkText(gym, wordmark);
    const tagline = Math.max(10, Math.round(renderedHeight * 0.14));
    return (
      <span
        aria-label={gym?.name ?? DEFAULT_ALT}
        role="img"
        className={cn('inline-flex shrink-0 items-center', className)}
        style={{ padding, gap: Math.round(renderedHeight * WORDMARK_GAP_SHARE) }}
      >
        <Artwork height={renderedHeight} gym={gym} priority={priority} onLight={onLight} decorative />
        <span className="flex flex-col" style={{ gap: Math.round(renderedHeight * 0.08) }}>
          <Wordmark text={text} capHeight={renderedHeight * 0.42} onLight={onLight} />
          <span
            lang="en"
            className="select-none whitespace-nowrap font-semibold"
            style={{ fontSize: tagline, letterSpacing: '0.22em', color: onLight ? undefined : BRAND_LIME }}
          >
            {BRAND_TAGLINE}
          </span>
        </span>
      </span>
    );
  }

  return (
    <span className={cn('inline-flex shrink-0 items-center', className)} style={{ padding }}>
      <Artwork height={renderedHeight} gym={gym} priority={priority} onLight={onLight} />
    </span>
  );
}

/* ------------------------------ Powered by ------------------------------ */

/** Small "Powered by Gymora" credit for the login page and the sidebar. */
export function PoweredByGymora({ className }: { className?: string }) {
  return <span className={cn('text-xs font-medium tracking-wide text-muted', className)}>{t('auth.poweredBy')}</span>;
}
