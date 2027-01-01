import type { HTMLAttributes } from 'react';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import type { FeeCellStatus } from '@/types/fee';
import type { MemberStatus } from '@/types/member';
import { BELTS } from '@/constants/config';

/* ------------------------------ Types ------------------------------ */

export type BadgeVariant =
  | 'active'
  | 'inactive'
  | 'unpaid'
  | 'paid'
  | 'partial'
  | 'frozen'
  | 'expiring'
  | 'info'
  | 'outline'
  | 'belt';

export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: BadgeSize;
  /** Small status dot before the text. */
  dot?: boolean;
  /** Makes the dot pulse, for live states such as "inside now". */
  pulse?: boolean;
  /** Karate belt key ("white", "yellow", ...). Only used with variant="belt": it sets the badge colours and the default text. */
  belt?: string;
}

type BeltDefinition = (typeof BELTS)[number];

function findBelt(key: string | undefined): BeltDefinition | undefined {
  return key ? BELTS.find((item) => item.key === key) : undefined;
}

/** Text used when no children are given. */
const DEFAULT_LABELS: Partial<Record<BadgeVariant, string>> = {
  active: 'Active',
  inactive: 'Inactive',
  unpaid: 'Unpaid',
  paid: 'Paid',
  partial: 'Partial',
  frozen: 'Frozen',
  expiring: 'Expiring soon',
};

/* ------------------------------ Styles ------------------------------ */

const badgeStyles = cva(
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border font-semibold leading-none',
  {
    variants: {
      variant: {
        // Green: the member is in good standing.
        active: 'border-success/40 bg-success/15 text-success',
        // Green: money received.
        paid: 'border-success bg-success text-near-black',
        // Status colours are used for state only.
        inactive: 'border-danger/30 bg-danger/15 text-danger',
        unpaid: 'border-danger/30 bg-danger/15 text-danger',
        partial: 'border-warning/30 bg-warning/15 text-warning',
        expiring: 'border-warning/30 bg-warning/15 text-warning',
        frozen: 'border-border/50 bg-text/10 text-muted',
        info: 'border-border/50 bg-tile text-white',
        // Colours come from the belt itself (inline style), so only the shape is set here.
        belt: 'border-white/20',
        // Outlined section label, e.g. "Sport center". Size comes from the .pill-label class.
        outline: 'pill-label border-current font-medium',
      },
      size: {
        sm: 'px-2.5 py-1 text-xs',
        md: 'px-3 py-1.5 text-[13px]',
      },
    },
    defaultVariants: { variant: 'info', size: 'md' },
  },
);

/* ------------------------------ Component ------------------------------ */

/** Pill badge for statuses and labels. Server-component friendly (no client code). */
export function Badge({
  variant = 'info',
  size = 'md',
  dot = false,
  pulse = false,
  belt,
  className,
  style,
  children,
  ...rest
}: BadgeProps) {
  const beltDefinition = variant === 'belt' ? findBelt(belt) : undefined;
  const content = children ?? (beltDefinition ? `${beltDefinition.label} belt` : DEFAULT_LABELS[variant]);
  const isOutline = variant === 'outline';
  const beltStyle = beltDefinition ? { backgroundColor: beltDefinition.color, color: beltDefinition.ink } : undefined;

  return (
    <span
      {...rest}
      style={beltStyle ? { ...beltStyle, ...style } : style}
      className={cn(badgeStyles({ variant, size }), isOutline && 'px-4 py-1.5 text-sm', className)}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn('size-1.5 shrink-0 rounded-full bg-current', pulse && 'animate-pulse-lime')}
        />
      )}
      {content}
    </span>
  );
}

/** The outlined pill that sits above a section title. Inherits the text colour of its surroundings. */
export function SectionLabel({ className, children, ...rest }: Omit<BadgeProps, 'variant' | 'size' | 'dot' | 'pulse' | 'belt'>) {
  return (
    <Badge variant="outline" className={className} {...rest}>
      {children}
    </Badge>
  );
}

/* ------------------------------ Status helpers ------------------------------ */

/** Props that make a Badge show a karate belt, e.g. <Badge {...beltBadgeProps(member.belt)} />. */
export function beltBadgeProps(belt: string | null | undefined): Pick<BadgeProps, 'variant' | 'belt'> {
  return { variant: 'belt', belt: belt ?? undefined };
}

/** Badge look for a member status. Pair it with MEMBER_STATUS_LABELS for the text. */
export function memberStatusVariant(status: MemberStatus): BadgeVariant {
  switch (status) {
    case 'active':
      return 'active';
    case 'frozen':
      return 'frozen';
    case 'left':
      return 'frozen';
    case 'inactive':
    case 'expired':
      return 'inactive';
  }
}

/** Badge look for a fee month. Pair it with FEE_STATUS_LABELS for the text. */
export function feeStatusVariant(status: FeeCellStatus): BadgeVariant {
  switch (status) {
    case 'paid':
      return 'paid';
    case 'unpaid':
      return 'unpaid';
    case 'partial':
      return 'partial';
    case 'waived':
      return 'info';
    case 'not_due':
      return 'frozen';
  }
}
