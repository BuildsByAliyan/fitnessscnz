'use client';

import {
  forwardRef,
  useCallback,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type FocusEvent as ReactFocusEvent,
  type FocusEventHandler,
  type PointerEventHandler,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/* ------------------------------ Types ------------------------------ */

export type ButtonVariant = 'primary' | 'secondary' | 'white' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

/** Props that clash between React DOM events and framer-motion events. */
type MotionSafe<T> = Omit<
  T,
  'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart' | 'onAnimationEnd' | 'onAnimationIteration' | 'style'
>;

interface BaseProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner and blocks clicks. */
  loading?: boolean;
  /** Circular arrow icon on the right. Defaults to true for the primary variant only. */
  arrow?: boolean;
  /** Button drifts slightly toward the mouse. Mouse only, off with reduced motion. Default true. */
  magnetic?: boolean;
  fullWidth?: boolean;
  className?: string;
}

type ContentProps =
  | {
      /** Square (round) button with only an icon. An aria-label is required. */
      iconOnly: true;
      'aria-label': string;
      icon: ReactNode;
      children?: never;
    }
  | {
      iconOnly?: false;
      /** Optional icon shown before the label. */
      icon?: ReactNode;
      children: ReactNode;
    };

type ButtonAsButton = BaseProps &
  ContentProps &
  MotionSafe<ButtonHTMLAttributes<HTMLButtonElement>> & { href?: undefined };

type ButtonAsLink = BaseProps &
  ContentProps &
  MotionSafe<AnchorHTMLAttributes<HTMLAnchorElement>> & { href: string; disabled?: boolean };

export type ButtonProps = ButtonAsButton | ButtonAsLink;

/* ------------------------------ Styles ------------------------------ */

const buttonStyles = cva(
  [
    'relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-full font-semibold',
    'transition-[background-color,border-color,color,box-shadow,opacity] duration-300 ease-out-expo',
    // Lime ring on dark surfaces; globals.css switches it to near-black on the white page.
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
    'disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50',
    'aria-busy:cursor-progress',
  ],
  {
    variants: {
      variant: {
        // Lime pill, near-black text. Glow only on hover.
        primary:
          'bg-accent text-accent-ink hover:shadow-[0_0_36px_-8px_rgb(var(--accent)/0.7)]',
        // Dark pill, lime border on hover.
        secondary:
          'border border-border/50 bg-tile text-white hover:border-accent focus-visible:border-accent',
        white: 'bg-white text-near-black hover:bg-lime-tint',
        ghost: 'bg-transparent text-text hover:bg-text/10',
        // Near-black text keeps AA contrast on the bright dark-theme red; white on the darker light-theme red.
        danger:
          'bg-danger text-near-black hover:brightness-110 [.light_&]:text-white [.light_.bento_&]:text-near-black [.light_.surface-dark_&]:text-near-black',
      },
      size: {
        // 36 px on desktop, 44 px on phones so every button is an easy tap target.
        sm: 'h-9 gap-2 text-sm max-sm:min-h-11',
        md: 'h-11 gap-2.5 text-sm',
        lg: 'h-14 gap-3 text-base',
      },
      layout: {
        label: '',
        arrow: '',
        icon: 'p-0',
      },
    },
    compoundVariants: [
      { size: 'sm', layout: 'label', class: 'px-4' },
      { size: 'md', layout: 'label', class: 'px-5' },
      { size: 'lg', layout: 'label', class: 'px-7' },
      { size: 'sm', layout: 'arrow', class: 'ps-4 pe-1' },
      { size: 'md', layout: 'arrow', class: 'ps-5 pe-1.5' },
      { size: 'lg', layout: 'arrow', class: 'ps-7 pe-2' },
      { size: 'sm', layout: 'icon', class: 'size-9 max-sm:size-11' },
      { size: 'md', layout: 'icon', class: 'size-11' },
      { size: 'lg', layout: 'icon', class: 'size-14' },
    ],
    defaultVariants: { variant: 'primary', size: 'md', layout: 'label' },
  },
);

const arrowCircleStyles = cva('flex shrink-0 items-center justify-center rounded-full', {
  variants: {
    variant: {
      primary: 'bg-accent-ink text-white',
      secondary: 'bg-white text-near-black',
      white: 'bg-near-black text-white',
      ghost: 'bg-text text-bg',
      danger: 'bg-near-black text-white',
    },
    size: { sm: 'size-7', md: 'size-8', lg: 'size-10' },
  },
  defaultVariants: { variant: 'primary', size: 'md' },
});

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];
const MAGNET_STRENGTH = 0.22;
const MAGNET_LIMIT = 8;
const LIFT_PX = 2;

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

function isExternalHref(href: string, target?: string): boolean {
  return target === '_blank' || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);
}

const MotionLink = motion.create(Link);

/* ------------------------------ Component ------------------------------ */

/**
 * Gymora button. Renders a <button>, or a link when `href` is given.
 * Primary = lime pill with a circular arrow that rotates on hover; the button lifts 2 px and drifts toward the mouse.
 */
export const Button = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(function Button(props, ref) {
  const {
    variant = 'primary',
    size = 'md',
    loading = false,
    arrow,
    magnetic = true,
    fullWidth = false,
    className,
    iconOnly = false,
    icon,
    children,
    ...rest
  } = props;

  const reduceMotion = useReducedMotion();
  const elementRef = useRef<HTMLElement | null>(null);
  const [active, setActive] = useState<boolean>(false);

  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const springX = useSpring(x, { stiffness: 240, damping: 20, mass: 0.4 });
  const springY = useSpring(y, { stiffness: 240, damping: 20, mass: 0.4 });

  const href = typeof rest.href === 'string' ? rest.href : undefined;
  const isLink = href !== undefined;
  const isDisabled = Boolean(rest.disabled) || loading;
  const showArrow = !iconOnly && (arrow ?? variant === 'primary');
  const motionAllowed = !reduceMotion && !isDisabled;

  const setRefs = useCallback(
    (node: HTMLButtonElement | HTMLAnchorElement | null): void => {
      elementRef.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  // The button owns these handlers for its motion effects, so the caller's versions are chained here.
  const userHandlers = rest as {
    onPointerEnter?: PointerEventHandler<HTMLElement>;
    onPointerMove?: PointerEventHandler<HTMLElement>;
    onPointerLeave?: PointerEventHandler<HTMLElement>;
    onFocus?: FocusEventHandler<HTMLElement>;
    onBlur?: FocusEventHandler<HTMLElement>;
  };

  const handlePointerEnter = (event: ReactPointerEvent<HTMLElement>): void => {
    userHandlers.onPointerEnter?.(event);
    setActive(true);
    if (motionAllowed && event.pointerType === 'mouse') y.set(-LIFT_PX);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>): void => {
    userHandlers.onPointerMove?.(event);
    const element = elementRef.current;
    if (!motionAllowed || !magnetic || !element || event.pointerType !== 'mouse') return;
    const rect = element.getBoundingClientRect();
    const offsetX = (event.clientX - (rect.left + rect.width / 2)) * MAGNET_STRENGTH;
    const offsetY = (event.clientY - (rect.top + rect.height / 2)) * MAGNET_STRENGTH;
    x.set(clamp(offsetX, MAGNET_LIMIT));
    y.set(clamp(offsetY, MAGNET_LIMIT) - LIFT_PX);
  };

  const handlePointerLeave = (event: ReactPointerEvent<HTMLElement>): void => {
    userHandlers.onPointerLeave?.(event);
    setActive(false);
    x.set(0);
    y.set(0);
  };

  const classes = cn(
    buttonStyles({ variant, size, layout: iconOnly ? 'icon' : showArrow ? 'arrow' : 'label' }),
    fullWidth && 'w-full',
    className,
  );

  const spinner = <Loader2 className="size-4 animate-spin" aria-hidden="true" />;

  const content: ReactNode = iconOnly ? (
    loading ? (
      spinner
    ) : (
      <span aria-hidden="true" className="flex items-center justify-center [&>svg]:size-5">
        {icon}
      </span>
    )
  ) : (
    <>
      {loading && !showArrow ? (
        spinner
      ) : icon ? (
        <span aria-hidden="true" className="flex shrink-0 items-center [&>svg]:size-4">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{children}</span>
      {showArrow && (
        <motion.span
          className={arrowCircleStyles({ variant, size })}
          animate={{ rotate: active && motionAllowed ? 45 : 0 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          aria-hidden="true"
        >
          {loading ? spinner : <ArrowUpRight className="size-4" />}
        </motion.span>
      )}
    </>
  );

  const motionProps = {
    className: classes,
    style: { x: springX, y: springY },
    onPointerEnter: handlePointerEnter,
    onPointerMove: handlePointerMove,
    onPointerLeave: handlePointerLeave,
    onFocus: (event: ReactFocusEvent<HTMLElement>): void => {
      userHandlers.onFocus?.(event);
      setActive(true);
    },
    onBlur: (event: ReactFocusEvent<HTMLElement>): void => {
      userHandlers.onBlur?.(event);
      setActive(false);
    },
    'aria-busy': loading || undefined,
  } as const;

  if (isLink) {
    const linkProps = rest as MotionSafe<AnchorHTMLAttributes<HTMLAnchorElement>> & { href: string; disabled?: boolean };
    const { href: linkHref, disabled: _disabled, onClick, target, rel, ...anchorRest } = linkProps;
    void _disabled;

    const handleClick = (event: ReactMouseEvent<HTMLAnchorElement>): void => {
      if (isDisabled) {
        event.preventDefault();
        return;
      }
      onClick?.(event);
    };

    const sharedLinkProps = {
      ...anchorRest,
      ...motionProps,
      onClick: handleClick,
      'aria-disabled': isDisabled || undefined,
      tabIndex: isDisabled ? -1 : anchorRest.tabIndex,
    };

    if (isExternalHref(linkHref, target)) {
      return (
        <motion.a
          {...sharedLinkProps}
          ref={setRefs}
          href={linkHref}
          target={target}
          rel={target === '_blank' ? (rel ?? 'noopener noreferrer') : rel}
        >
          {content}
        </motion.a>
      );
    }

    return (
      <MotionLink {...sharedLinkProps} ref={setRefs} href={linkHref} target={target} rel={rel}>
        {content}
      </MotionLink>
    );
  }

  const buttonProps = rest as MotionSafe<ButtonHTMLAttributes<HTMLButtonElement>>;
  const { type = 'button', disabled: _buttonDisabled, ...buttonRest } = buttonProps;
  void _buttonDisabled;

  return (
    // suppressHydrationWarning: browser extensions (autofill, password managers) add attributes such as fdprocessedid to buttons before React loads.
    <motion.button {...buttonRest} {...motionProps} ref={setRefs} type={type} disabled={isDisabled} suppressHydrationWarning>
      {content}
    </motion.button>
  );
});
