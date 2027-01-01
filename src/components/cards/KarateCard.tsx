'use client';

import { BELTS } from '@/constants/config';
import { TemplateFace } from '@/components/cards/TemplateFace';
import type { MemberCardProps } from '@/components/cards/GymCard';
import type { BeltKey } from '@/types/member';

/*
 * Karate student card. It uses the same artwork as the gym card (see TemplateFace.tsx) and adds a belt chip
 * under the member number on the front. Karate is for boys, girls, men and women, so nothing here depends on gender.
 */

/* ------------------------------ Types ------------------------------ */

/** One belt exam row, as stored in belt_exams. */
export interface CardBeltExam {
  id: string;
  from_belt: BeltKey;
  to_belt: BeltKey;
  date: string;
  result: 'pass' | 'fail' | 'pending';
}

export interface KarateCardProps extends MemberCardProps {
  /** Full name of the coach of the student's batch. Null when the batch has no coach. */
  coachName: string | null;
  /** Belt exams of the student. The latest ones are printed on the back. */
  exams: readonly CardBeltExam[];
}

/* ------------------------------ Helpers ------------------------------ */

function beltInfo(belt: BeltKey | null): (typeof BELTS)[number] {
  return BELTS.find((item) => item.key === belt) ?? BELTS[0];
}

/** One face of the karate student card: the same artwork as the gym card, plus the belt chip on the front. */
export function KarateCard({ side, member, qrDataUrl, feeGrid, showFeeStatus }: KarateCardProps) {
  const belt = member.belt ? beltInfo(member.belt) : null;
  return (
    <TemplateFace
      side={side}
      member={member}
      qrDataUrl={qrDataUrl}
      feeGrid={feeGrid}
      showFeeStatus={showFeeStatus}
      chip={belt ? { label: belt.label, color: belt.color, ink: belt.ink } : null}
    />
  );
}
