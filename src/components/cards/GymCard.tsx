'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import Image from 'next/image';
import { Check } from 'lucide-react';
import { TemplateFace } from '@/components/cards/TemplateFace';
import { Logo } from '@/components/ui/Logo';
import { MONTH_LABELS_SHORT } from '@/constants/config';
import { cn, formatDate, initials } from '@/lib/utils';
import type { FeeCellStatus, FeeGridYear, FeeMonthCell } from '@/types/fee';
import type { Gym, MemberWithRelations } from '@/types/member';

/*
 * Printable member card, 88.9 x 50.8 mm (the size of the card artwork in public/brand).
 *
 * Every face is drawn on a fixed 428 x 270 px canvas (5 px per mm). `ScaledCard` shrinks or enlarges that
 * canvas for the screen preview and for print, so the artwork never reflows. Colours are fixed brand colours,
 * not theme tokens, so a card looks the same in the dark and the light dashboard theme.
 *
 * The shared building blocks below are also used by KarateCard.tsx.
 */

/* ------------------------------ Size ------------------------------ */

export const CARD_WIDTH_MM = 88.9;
export const CARD_HEIGHT_MM = 50.8;

/** Design canvas in px. The ratio is 16 : 9, the same as the card artwork (88.9 x 50.8 mm). */
export const CARD_DESIGN_WIDTH = 500;
export const CARD_DESIGN_HEIGHT = 286;

/** CSS px per mm is 96 / 25.4. Scale that turns the design canvas into exactly 85.6 mm wide. */
export const CARD_PRINT_SCALE = (CARD_WIDTH_MM * (96 / 25.4)) / CARD_DESIGN_WIDTH;

/* ------------------------------ Palette (fixed brand colours) ------------------------------ */

export const CARD_COLORS = {
  nearBlack: '#0C1010',
  softBlack: '#141414',
  darkGray: '#222222',
  borderGray: '#474743',
  mutedGray: '#8D8D87',
  white: '#FFFFFF',
  lime: '#FF1F3D',
  danger: '#FF4D4D',
  warning: '#FFB020',
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Print colours must not be dropped by the browser ("background graphics" off). */
export const EXACT_COLOR: CSSProperties = {
  WebkitPrintColorAdjust: 'exact',
  printColorAdjust: 'exact',
};

/* ------------------------------ Types ------------------------------ */

/** The gym fields a card needs. A full Gym row also fits. */
export type CardGym = Pick<Gym, 'name' | 'tagline' | 'logo_url' | 'accent_color' | 'phone' | 'address' | 'city'>;

export type CardSide = 'front' | 'back';

export interface MemberCardProps {
  side: CardSide;
  member: MemberWithRelations;
  gym: CardGym;
  /** PNG data URL of the member's QR code. Null while it is being generated. */
  qrDataUrl: string | null;
  /** Twelve months of fees for the year printed on the back. */
  feeGrid: FeeGridYear;
  /** False prints empty boxes, for cards where the months are stamped by hand. Default true. */
  showFeeStatus?: boolean;
  /** Print mode: square corners, because the card is die-cut after printing. */
  print?: boolean;
}

/* ------------------------------ Colour helpers ------------------------------ */

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Text colour that stays readable on top of a hex colour: near black on light colours, white on dark ones. */
export function readableInk(hex: string): string {
  if (!HEX_COLOR.test(hex)) return CARD_COLORS.nearBlack;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  return luminance > 0.4 ? CARD_COLORS.nearBlack : CARD_COLORS.white;
}

/** The gym's accent colour (neon red by default) and the ink to use on top of it. */
export function resolveCardAccent(gym: Pick<CardGym, 'accent_color'>): { accent: string; ink: string } {
  const accent = HEX_COLOR.test(gym.accent_color) ? gym.accent_color : CARD_COLORS.lime;
  return { accent, ink: readableInk(accent) };
}

/** "Block 5, Shah Faisal Colony, Karachi" from the gym address and city. Empty text when both are missing. */
export function gymAddressLine(gym: Pick<CardGym, 'address' | 'city'>): string {
  return [gym.address, gym.city]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(', ');
}

/* ------------------------------ Scaling wrapper ------------------------------ */

export interface ScaledCardProps {
  /** Screen scale: 1 = 428 px wide. Ignored in print mode. */
  scale?: number;
  /** Exact print size: 85.6 x 54 mm. */
  print?: boolean;
  className?: string;
  children: ReactNode;
}

/** Fits the fixed design canvas into the screen preview size, or into exactly 85.6 x 54 mm for print. */
export function ScaledCard({ scale = 1, print = false, className, children }: ScaledCardProps) {
  const factor = print ? CARD_PRINT_SCALE : scale;
  const boxStyle: CSSProperties = print
    ? { width: `${CARD_WIDTH_MM}mm`, height: `${CARD_HEIGHT_MM}mm` }
    : { width: CARD_DESIGN_WIDTH * factor, height: CARD_DESIGN_HEIGHT * factor };

  return (
    <div className={cn('relative overflow-hidden', className)} style={boxStyle}>
      <div
        style={{
          width: CARD_DESIGN_WIDTH,
          height: CARD_DESIGN_HEIGHT,
          transform: `scale(${factor})`,
          transformOrigin: 'top left',
        }}
      >
        {children}
      </div>
    </div>
  );
}

/* ------------------------------ Shared building blocks ------------------------------ */

export interface CardSurfaceProps {
  accent: string;
  print: boolean;
  label: string;
  children: ReactNode;
}

/**
 * The card background: near black with a soft lime glow, a slanted lime band and a thin lime line at the bottom.
 * `surface-dark` keeps the white logo text readable even when the dashboard uses the light theme.
 */
export function CardSurface({ accent, print, label, children }: CardSurfaceProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className="surface-dark relative overflow-hidden font-sans text-white"
      style={{
        ...EXACT_COLOR,
        width: CARD_DESIGN_WIDTH,
        height: CARD_DESIGN_HEIGHT,
        borderRadius: print ? 0 : 18,
        backgroundColor: CARD_COLORS.nearBlack,
        backgroundImage: `radial-gradient(circle at 92% 8%, ${accent}33 0%, transparent 46%), radial-gradient(circle at 0% 100%, ${accent}1F 0%, transparent 42%)`,
      }}
    >
      <div
        aria-hidden="true"
        style={{
          ...EXACT_COLOR,
          position: 'absolute',
          top: -30,
          right: 70,
          width: 46,
          height: 340,
          background: `linear-gradient(180deg, ${accent}55, ${accent}00)`,
          transform: 'skewX(-18deg)',
        }}
      />
      <div
        aria-hidden="true"
        style={{ ...EXACT_COLOR, position: 'absolute', left: 0, right: 0, bottom: 0, height: 5, backgroundColor: accent }}
      />
      <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
    </div>
  );
}

/** Roll number pill, for example GYM-0007. */
export function RollPill({ rollNo, accent, ink }: { rollNo: string; accent: string; ink: string }) {
  return (
    <span
      className="font-mono font-bold tabular-nums"
      style={{
        ...EXACT_COLOR,
        backgroundColor: accent,
        color: ink,
        borderRadius: 999,
        padding: '5px 12px',
        fontSize: 13,
        lineHeight: 1,
        letterSpacing: '0.04em',
      }}
    >
      {rollNo}
    </span>
  );
}

/** Small label above a value, for example PACKAGE / Monthly. */
export function CardField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ minWidth: 0 }}>
      <p
        style={{
          fontSize: 9,
          lineHeight: 1.2,
          fontWeight: 600,
          letterSpacing: '0.16em',
          textTransform: 'uppercase',
          color: CARD_COLORS.mutedGray,
        }}
      >
        {label}
      </p>
      <p
        className={cn('line-clamp-2 break-words', mono && 'font-mono tabular-nums')}
        style={{ marginTop: 2, fontSize: 13, lineHeight: 1.25, fontWeight: 600, color: CARD_COLORS.white }}
      >
        {value}
      </p>
    </div>
  );
}

/** Member name, up to two lines. */
export function CardName({ name }: { name: string }) {
  return (
    <h3
      className="line-clamp-2 break-words"
      style={{
        fontSize: 22,
        lineHeight: 1.1,
        fontWeight: 700,
        letterSpacing: '-0.02em',
        color: CARD_COLORS.white,
      }}
    >
      {name}
    </h3>
  );
}

/** Member photo with a lime frame. Initials show when there is no photo or it fails to load. */
export function CardPhoto({ name, photoUrl, accent, width = 96, height = 120 }: {
  name: string;
  photoUrl: string | null;
  accent: string;
  width?: number;
  height?: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPhoto = Boolean(photoUrl) && photoUrl !== failedUrl;

  return (
    <div
      style={{
        ...EXACT_COLOR,
        position: 'relative',
        flexShrink: 0,
        width,
        height,
        overflow: 'hidden',
        borderRadius: 16,
        border: `2px solid ${accent}`,
        backgroundColor: CARD_COLORS.darkGray,
      }}
    >
      {showPhoto && photoUrl ? (
        // Photos come from the gym's own storage; the optimiser is skipped so any host works.
        <Image
          src={photoUrl}
          alt=""
          fill
          sizes={`${width}px`}
          unoptimized
          loading="eager"
          onError={() => setFailedUrl(photoUrl)}
          className="object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 34,
            fontWeight: 700,
            color: accent,
          }}
        >
          {initials(name)}
        </span>
      )}
    </div>
  );
}

/**
 * White QR tile (scanners need dark modules on a light background) with a short caption underneath.
 * The code is generated at 512 px and only ever scaled down, and the white tile adds a quiet zone around it,
 * so it stays sharp and scannable on screen and on the printed card.
 */
export function CardQr({ qrDataUrl, caption, size = 96 }: { qrDataUrl: string | null; caption: ReactNode; size?: number }) {
  const inner = size - 10;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, flexShrink: 0, width: size }}>
      <div
        style={{
          ...EXACT_COLOR,
          width: size,
          height: size,
          padding: 5,
          borderRadius: 12,
          backgroundColor: CARD_COLORS.white,
        }}
      >
        {qrDataUrl ? (
          <Image
            src={qrDataUrl}
            alt="Member QR code"
            width={inner}
            height={inner}
            unoptimized
            loading="eager"
            draggable={false}
            style={{ display: 'block', width: inner, height: inner }}
          />
        ) : (
          <div aria-hidden="true" className="skeleton" style={{ width: inner, height: inner, borderRadius: 8 }} />
        )}
      </div>
      <div
        style={{
          fontSize: 9,
          lineHeight: 1.25,
          fontWeight: 600,
          letterSpacing: '0.12em',
          textTransform: 'uppercase',
          textAlign: 'center',
          color: CARD_COLORS.mutedGray,
        }}
      >
        {caption}
      </div>
    </div>
  );
}

/* ------------------------------ Fee grid (back of the card) ------------------------------ */

const CELL_LABEL: Record<Exclude<FeeCellStatus, 'not_due' | 'paid'>, string> = {
  partial: 'PART',
  unpaid: 'DUE',
  waived: 'FREE',
};

function FeeCell({ cell, accent, ink, showStatus }: { cell: FeeMonthCell; accent: string; ink: string; showStatus: boolean }) {
  const status: FeeCellStatus = showStatus ? cell.status : 'not_due';
  const month = MONTH_LABELS_SHORT[cell.month - 1] ?? '';

  let box: CSSProperties = { border: `1px dashed ${CARD_COLORS.mutedGray}99`, color: CARD_COLORS.mutedGray };
  if (status === 'paid') box = { backgroundColor: accent, border: `1px solid ${accent}`, color: ink };
  if (status === 'partial') box = { backgroundColor: CARD_COLORS.warning, border: `1px solid ${CARD_COLORS.warning}`, color: CARD_COLORS.nearBlack };
  if (status === 'unpaid') box = { border: `1.5px solid ${CARD_COLORS.danger}`, color: CARD_COLORS.danger };
  if (status === 'waived') box = { backgroundColor: CARD_COLORS.borderGray, border: `1px solid ${CARD_COLORS.borderGray}`, color: CARD_COLORS.white };

  return (
    <li
      style={{
        ...EXACT_COLOR,
        ...box,
        display: 'flex',
        height: 44,
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        borderRadius: 10,
      }}
    >
      <span style={{ fontSize: 10, lineHeight: 1, fontWeight: 700, letterSpacing: '0.1em' }}>{month}</span>
      <span style={{ display: 'flex', height: 11, alignItems: 'center', fontSize: 8, lineHeight: 1, fontWeight: 700, letterSpacing: '0.08em' }}>
        {status === 'paid' ? (
          <Check aria-label="Paid" strokeWidth={3.5} style={{ width: 11, height: 11 }} />
        ) : status === 'partial' || status === 'unpaid' || status === 'waived' ? (
          CELL_LABEL[status]
        ) : null}
      </span>
    </li>
  );
}

/** JAN to DEC in two rows of six. */
export function FeeGridBlock({ grid, accent, ink, showStatus }: { grid: FeeGridYear; accent: string; ink: string; showStatus: boolean }) {
  return (
    <ol
      aria-label={`Fees ${grid.year}`}
      style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6, listStyle: 'none', margin: 0, padding: 0 }}
    >
      {grid.months.map((cell) => (
        <FeeCell key={cell.month} cell={cell} accent={accent} ink={ink} showStatus={showStatus} />
      ))}
    </ol>
  );
}

/** Top row of the back: "FEES 2026" on the left, roll number on the right. */
export function BackHeader({ year, rollNo, gym, accent }: { year: number; rollNo: string; gym: CardGym; accent: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <Logo variant="mark" height={24} gym={gym} priority />
        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.2em', color: accent }}>FEES {year}</span>
      </div>
      <span className="font-mono tabular-nums" style={{ fontSize: 12, fontWeight: 600, color: CARD_COLORS.mutedGray }}>
        {rollNo}
      </span>
    </div>
  );
}

/** Small heading used on the back of both cards. */
export function BackHeading({ children }: { children: ReactNode }) {
  return (
    <p
      style={{
        marginBottom: 5,
        fontSize: 9,
        lineHeight: 1.2,
        fontWeight: 700,
        letterSpacing: '0.18em',
        textTransform: 'uppercase',
        color: CARD_COLORS.mutedGray,
      }}
    >
      {children}
    </p>
  );
}

/* ------------------------------ Gym card ------------------------------ */

/** Short rules printed on the back. Kept to one line each so the back never overflows. */
const GYM_RULES: readonly string[] = [
  'Personal card, not transferable.',
  'Scan at the gate on entry and exit.',
  'Report a lost card to reception.',
];

/** Lime bullet used in front of every rule line. */
const BULLET = '\u2022';

function GymFront({ member, gym, qrDataUrl, print = false }: Omit<MemberCardProps, 'side' | 'feeGrid' | 'showFeeStatus'>) {
  const { accent, ink } = resolveCardAccent(gym);

  return (
    <CardSurface accent={accent} print={print} label="Gym card, front">
      <div style={{ position: 'absolute', top: 18, left: 22, right: 22, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Logo variant="lockup" height={26} gym={gym} priority />
        <RollPill rollNo={member.roll_no} accent={accent} ink={ink} />
      </div>

      <div style={{ position: 'absolute', top: 66, left: 22, right: 22, display: 'flex', alignItems: 'flex-start', gap: 16 }}>
        <CardPhoto name={member.name} photoUrl={member.photo_url} accent={accent} />

        <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column', gap: 10 }}>
          <CardName name={member.name} />
          <CardField label="Package" value={member.package?.name ?? '-'} />
          <CardField label="Valid till" value={formatDate(member.expiry_date)} mono />
        </div>

        <CardQr qrDataUrl={qrDataUrl} caption="Scan at gate" size={96} />
      </div>

      <div style={{ position: 'absolute', left: 22, right: 22, bottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span
          style={{ fontSize: 9, fontWeight: 600, letterSpacing: '0.24em', textTransform: 'uppercase', color: CARD_COLORS.mutedGray }}
        >
          {gym.tagline?.trim() || 'Fitness \u00B7 Karate'}
        </span>
        <span className="font-mono tabular-nums" style={{ fontSize: 9, color: CARD_COLORS.mutedGray }}>
          Joined {formatDate(member.join_date)}
        </span>
      </div>
    </CardSurface>
  );
}

function GymBack({ member, gym, feeGrid, showFeeStatus = true, print = false }: Omit<MemberCardProps, 'side' | 'qrDataUrl'>) {
  const { accent, ink } = resolveCardAccent(gym);
  const address = gymAddressLine(gym);
  const phone = gym.phone?.trim() ?? '';

  return (
    <CardSurface accent={accent} print={print} label="Gym card, back">
      <div style={{ position: 'absolute', top: 16, left: 22, right: 22 }}>
        <BackHeader year={feeGrid.year} rollNo={member.roll_no} gym={gym} accent={accent} />
      </div>

      <div style={{ position: 'absolute', top: 54, left: 22, right: 22 }}>
        <FeeGridBlock grid={feeGrid} accent={accent} ink={ink} showStatus={showFeeStatus} />
      </div>

      <div style={{ position: 'absolute', top: 164, left: 22, right: 22, display: 'flex', gap: 20 }}>
        <div style={{ flex: 1.25, minWidth: 0 }}>
          <BackHeading>Rules</BackHeading>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
            {GYM_RULES.map((rule) => (
              <li key={rule} style={{ display: 'flex', gap: 6, fontSize: 9.5, lineHeight: 1.45, color: CARD_COLORS.white }}>
                <span aria-hidden="true" style={{ color: accent }}>
                  {BULLET}
                </span>
                {rule}
              </li>
            ))}
          </ul>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <BackHeading>Find us</BackHeading>
          {address && <p style={{ fontSize: 9.5, lineHeight: 1.45, color: CARD_COLORS.white }}>{address}</p>}
          {phone && (
            <p className="font-mono tabular-nums" style={{ marginTop: 3, fontSize: 10, fontWeight: 600, color: accent }}>
              {phone}
            </p>
          )}
        </div>
      </div>
    </CardSurface>
  );
}

/** One face of the gym member card (artwork + the member's details). Render both sides for a printable pair. */
export function GymCard({ side, member, qrDataUrl, feeGrid, showFeeStatus }: MemberCardProps) {
  return <TemplateFace side={side} member={member} qrDataUrl={qrDataUrl} feeGrid={feeGrid} showFeeStatus={showFeeStatus} />;
}
