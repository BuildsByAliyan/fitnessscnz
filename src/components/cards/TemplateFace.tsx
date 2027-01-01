'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { BACK, CARD_BACK_IMAGE, CARD_FRONT_IMAGE, FRONT, rectStyle, type CardRect } from '@/components/cards/cardLayout';
import { formatDate, initials } from '@/lib/utils';
import type { FeeCellStatus, FeeGridYear } from '@/types/fee';
import type { MemberWithRelations } from '@/types/member';

/*
 * One face of the member card (gym and karate use the same one): the artwork from public/brand/card-*.jpg with the
 * member's own details placed on top. Where each detail goes is set in cardLayout.ts.
 * The face is drawn on a fixed 500 x 286 px canvas; ScaledCard (GymCard.tsx) fits it to the screen or to print.
 */

export const TEMPLATE_WIDTH = 500;
export const TEMPLATE_HEIGHT = 286;

const ACCENT = '#FF1F3D';
const PAID_GREEN = '#22C55E';
const INK = '#0C1010';
/** A font stack that also shapes Urdu and Arabic names correctly. */
const TEXT_FONT = '"Segoe UI", "Noto Sans Arabic", "Noto Nastaliq Urdu", Tahoma, system-ui, Arial, sans-serif';

const EXACT: CSSProperties = { WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' };

export interface TemplateFaceProps {
  side: 'front' | 'back';
  member: MemberWithRelations;
  qrDataUrl: string | null;
  feeGrid: FeeGridYear;
  /** False leaves the month boxes empty, for cards where the months are stamped by hand. */
  showFeeStatus?: boolean;
  /** Karate cards: belt chip under the member number. */
  chip?: { label: string; color: string; ink: string } | null;
}

function Box({ rect, style, children }: { rect: CardRect; style?: CSSProperties; children?: ReactNode }) {
  return (
    <div style={{ position: 'absolute', ...rectStyle(rect), ...style }}>
      {children}
    </div>
  );
}

function nameSize(name: string): number {
  const length = name.trim().length;
  if (length <= 15) return 20;
  if (length <= 20) return 17;
  return 14;
}

/** A small red label over a white value, sitting on one of the lines of the artwork. */
function Row({ rect, label, value, big = false }: { rect: CardRect; label: string; value: string; big?: boolean }) {
  return (
    <Box rect={rect} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', minWidth: 0, paddingBottom: 3 }}>
      <span style={{ color: ACCENT, fontSize: 7.5, fontWeight: 700, letterSpacing: '0.18em', lineHeight: 1.2 }}>{label}</span>
      <span
        dir="auto"
        style={{
          display: 'block',
          fontFamily: TEXT_FONT,
          fontSize: big ? nameSize(value) : 14,
          fontWeight: big ? 800 : 700,
          lineHeight: 1.15,
          textTransform: big ? 'uppercase' : undefined,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          unicodeBidi: 'plaintext',
        }}
      >
        {value}
      </span>
    </Box>
  );
}

function Photo({ member }: { member: MemberWithRelations }) {
  const [failed, setFailed] = useState<boolean>(false);
  const url = member.photo_url;
  return (
    <Box rect={FRONT.photo} style={{ borderRadius: 9, overflow: 'hidden', backgroundColor: '#3A3A3A' }}>
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={member.name}
          draggable={false}
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        <div style={{ display: 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', color: ACCENT, fontSize: 34, fontWeight: 800 }}>
          {initials(member.name)}
        </div>
      )}
    </Box>
  );
}

function FrontFace({ member, chip }: Pick<TemplateFaceProps, 'member' | 'chip'>) {
  const plan = member.package?.name ?? (member.type === 'karate' ? 'Karate' : 'Gym');
  return (
    <>
      <Box rect={FRONT.pill} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: INK, fontSize: 15, fontWeight: 800, letterSpacing: '0.06em', whiteSpace: 'nowrap' }}>
        {member.roll_no}
      </Box>
      {chip ? (
        <Box
          rect={FRONT.chip}
          style={{
            ...EXACT,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 999,
            backgroundColor: chip.color,
            color: chip.ink,
            border: '1.5px solid rgba(255,255,255,0.65)',
            fontSize: 9,
            fontWeight: 800,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
          }}
        >
          {chip.label} belt
        </Box>
      ) : null}
      <Photo member={member} />
      <Row rect={FRONT.name} label="MEMBER NAME" value={member.name} big />
      <Row rect={FRONT.rowA} label="PLAN" value={plan} />
      <Row rect={FRONT.rowB} label="VALID TILL" value={member.expiry_date ? formatDate(member.expiry_date) : '-'} />
    </>
  );
}

const BADGE: Partial<Record<FeeCellStatus, { background: string; color: string; text: string | null }>> = {
  paid: { background: PAID_GREEN, color: INK, text: null },
  partial: { background: '#FFB020', color: INK, text: 'P' },
  unpaid: { background: '#FFFFFF', color: '#FF1F3D', text: '!' },
  waived: { background: '#8D8D87', color: '#FFFFFF', text: 'W' },
};

function BackFace({ member, qrDataUrl, feeGrid, showFeeStatus = true }: Pick<TemplateFaceProps, 'member' | 'qrDataUrl' | 'feeGrid' | 'showFeeStatus'>) {
  return (
    <>
      <Box rect={BACK.pill} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: INK, fontSize: 15, fontWeight: 800, letterSpacing: '0.08em', whiteSpace: 'nowrap' }}>
        FEES {feeGrid.year}
      </Box>
      <Box rect={BACK.qr} style={{ ...EXACT, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderRadius: 9, padding: 4 }}>
        {qrDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qrDataUrl} alt={`QR code of ${member.roll_no}`} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', imageRendering: 'pixelated', display: 'block' }} />
        ) : null}
      </Box>
      {showFeeStatus
        ? feeGrid.months.map((cell, index) => {
            const badge = BADGE[cell.status];
            const rect = BACK.months[index];
            if (!badge || !rect) return null;
            return (
              <span
                key={cell.month}
                aria-label={`${cell.month}: ${cell.status}`}
                style={{
                  ...EXACT,
                  position: 'absolute',
                  left: `calc(${(rect.x + rect.w) * 100}% - 12px)`,
                  top: `calc(${rect.y * 100}% - 4px)`,
                  display: 'flex',
                  width: 16,
                  height: 16,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 999,
                  backgroundColor: badge.background,
                  color: badge.color,
                  border: '1.5px solid #0C1010',
                  fontSize: 9,
                  fontWeight: 800,
                  lineHeight: 1,
                }}
              >
                {badge.text ?? <Check strokeWidth={4} style={{ width: 9, height: 9 }} aria-hidden="true" />}
              </span>
            );
          })
        : null}
    </>
  );
}

export function TemplateFace({ side, member, qrDataUrl, feeGrid, showFeeStatus = true, chip = null }: TemplateFaceProps) {
  return (
    <div
      style={{
        ...EXACT,
        position: 'relative',
        width: TEMPLATE_WIDTH,
        height: TEMPLATE_HEIGHT,
        overflow: 'hidden',
        backgroundColor: INK,
        color: '#FFFFFF',
        fontFamily: TEXT_FONT,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={side === 'front' ? CARD_FRONT_IMAGE : CARD_BACK_IMAGE}
        alt=""
        draggable={false}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
      />
      {side === 'front' ? (
        <FrontFace member={member} chip={chip} />
      ) : (
        <BackFace member={member} qrDataUrl={qrDataUrl} feeGrid={feeGrid} showFeeStatus={showFeeStatus} />
      )}
    </div>
  );
}

export default TemplateFace;
