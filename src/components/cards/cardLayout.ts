/*
 * Where things go on the card artwork (public/brand/card-front.jpg and card-back.jpg, Fitness SCNZ design).
 * Every number is a fraction of the card: x and w of the width, y and h of the height, measured on the artwork.
 * The screen card, the print card and the PDF card all read these same numbers, so they always match.
 * If the artwork is replaced by a different one, only this file needs new numbers.
 */

export interface CardRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const CARD_FRONT_IMAGE = '/brand/card-front.jpg';
export const CARD_BACK_IMAGE = '/brand/card-back.jpg';

/** Width / height of the artwork (2100 x 1200 px = 3.5 x 2 in = 88.9 x 50.8 mm). */
export const CARD_ASPECT = 2100 / 1200;

export const FRONT = {
  /** Red pill, top right: the member number (roll no). */
  pill: { x: 0.6467, y: 0.1425, w: 0.1786, h: 0.0875 } satisfies CardRect,
  /** Photo frame, left. */
  photo: { x: 0.0981, y: 0.3942, w: 0.2105, h: 0.4633 } satisfies CardRect,
  /** Sits on the first line (line at y 0.525): label "MEMBER NAME" and the name. */
  name: { x: 0.365, y: 0.405, w: 0.465, h: 0.112 } satisfies CardRect,
  /** Sits on the second line (y 0.641). */
  rowA: { x: 0.365, y: 0.535, w: 0.465, h: 0.098 } satisfies CardRect,
  /** Sits on the third line (y 0.759). */
  rowB: { x: 0.365, y: 0.652, w: 0.465, h: 0.098 } satisfies CardRect,
  /** Karate only: belt chip under the pill. */
  chip: { x: 0.6467, y: 0.25, w: 0.1786, h: 0.06 } satisfies CardRect,
};

const MONTH_COLUMNS = [0.3705, 0.5071, 0.6443, 0.7805];
const MONTH_ROWS = [0.2708, 0.4208, 0.57];

export const BACK = {
  /** Red pill, top right: "FEES 2026". */
  pill: { x: 0.6538, y: 0.08, w: 0.2357, h: 0.0883 } satisfies CardRect,
  /** Frame for the QR code, left. */
  qr: { x: 0.1062, y: 0.2867, w: 0.2243, h: 0.3933 } satisfies CardRect,
  /** The twelve month boxes, JAN to DEC, left to right then down. */
  months: Array.from({ length: 12 }, (_, index): CardRect => ({
    x: MONTH_COLUMNS[index % 4],
    y: MONTH_ROWS[Math.floor(index / 4)],
    w: 0.1225,
    h: 0.126,
  })),
};

/** CSS percentages for an absolutely positioned box. */
export function rectStyle(rect: CardRect): { left: string; top: string; width: string; height: string } {
  return { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` };
}
