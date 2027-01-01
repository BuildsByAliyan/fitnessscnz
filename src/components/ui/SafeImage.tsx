'use client';

import { useCallback, useState } from 'react';
import Image from 'next/image';
import { Logo } from '@/components/ui/Logo';
import { cn } from '@/lib/utils';

/** 8x8 near-black PNG (#0C1010), used as the blurred placeholder so the box never flashes white. */
const DARK_BLUR_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mPkERBgwAaYGHCAwSkBACkMADw/L7G1AAAAAElFTkSuQmCC';

const ROUNDED_CLASSES = {
  none: '',
  sm: 'rounded-lg',
  md: 'rounded-xl',
  lg: 'rounded-2xl',
  xl: 'rounded-3xl',
  full: 'rounded-full',
} as const;

export type SafeImageRounded = keyof typeof ROUNDED_CLASSES;

export interface SafeImageProps {
  /** Image path or URL. An empty value shows the fallback straight away. */
  src: string | null | undefined;
  /** Short, meaningful description. An empty string marks the picture as decorative. */
  alt: string;
  /** Fill the parent (which needs a size) instead of using width and height. */
  fill?: boolean;
  /** With width and height the box keeps that shape (no layout shift) and is as wide as its parent. */
  width?: number;
  height?: number;
  /** Required for responsive images, for example "(min-width: 1024px) 33vw, 100vw". */
  sizes?: string;
  /** Only for the hero picture. Everything else lazy-loads. */
  priority?: boolean;
  rounded?: SafeImageRounded;
  /** Classes of the outer box (size, position, margins). */
  className?: string;
  /** Classes of the picture itself, for example "object-top". The default is object-cover. */
  imageClassName?: string;
  /** Skip the Next.js optimiser. Switched on by itself for remote, data and blob URLs. */
  unoptimized?: boolean;
}

/** The size of the FS mark in the fallback, relative to the box is not known, so a small fixed size is used. */
const FALLBACK_MARK_HEIGHT = 36;

function isRemoteOrInline(src: string): boolean {
  return /^(https?:)?\/\//i.test(src) || src.startsWith('data:') || src.startsWith('blob:');
}

/**
 * The one component that draws photos. It can never show the browser's broken image icon or raw alt text:
 * if the file is missing, fails to load or the source is empty, a dark gradient with the FS mark is shown instead.
 * The picture fades in when it has loaded (opacity only, instant for people who prefer reduced motion).
 */
export function SafeImage({
  src,
  alt,
  fill = false,
  width,
  height,
  sizes,
  priority = false,
  rounded = 'none',
  className,
  imageClassName,
  unoptimized,
}: SafeImageProps) {
  const cleanSrc = src?.trim() || null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  // A picture that finished loading before React took over (server render) never fires onLoad, so check it here.
  const imageRef = useCallback(
    (node: HTMLImageElement | null) => {
      if (!node || !cleanSrc || !node.complete) return;
      if (node.naturalWidth > 0) setLoadedSrc(cleanSrc);
      else setFailedSrc(cleanSrc);
    },
    [cleanSrc],
  );

  const failed = cleanSrc === null || failedSrc === cleanSrc;
  const loaded = cleanSrc !== null && loadedSrc === cleanSrc;

  const boxStyle = !fill && width && height ? { aspectRatio: `${width} / ${height}` } : undefined;

  return (
    <div
      className={cn(
        'relative isolate block overflow-hidden bg-gradient-to-br from-near-black to-[#1A2018]',
        fill ? 'size-full' : 'w-full',
        ROUNDED_CLASSES[rounded],
        className,
      )}
      style={boxStyle}
      {...(failed ? { role: alt ? 'img' : undefined, 'aria-label': alt || undefined, 'aria-hidden': alt ? undefined : true } : {})}
    >
      {failed ? (
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center opacity-40">
          <Logo variant="mark" height={FALLBACK_MARK_HEIGHT} />
        </span>
      ) : (
        <Image
          ref={imageRef}
          src={cleanSrc}
          alt={alt}
          fill
          sizes={sizes}
          priority={priority}
          placeholder="blur"
          blurDataURL={DARK_BLUR_DATA_URL}
          unoptimized={unoptimized ?? isRemoteOrInline(cleanSrc)}
          onLoad={() => setLoadedSrc(cleanSrc)}
          onError={() => setFailedSrc(cleanSrc)}
          className={cn(
            'object-cover transition-opacity duration-500 ease-out motion-reduce:transition-none',
            loaded ? 'opacity-100' : 'opacity-0',
            imageClassName,
          )}
        />
      )}
    </div>
  );
}
