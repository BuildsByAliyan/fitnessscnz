import { toDataURL, toString as qrToString } from 'qrcode';
import { QR_PREFIX } from '@/constants/config';
import { parseRollNo } from '@/lib/rollNumber';

/*
 * QR payload on member cards: GYMORA:<gym_slug>:<roll_no>, for example GYMORA:fitness-scnz:GYM-0007.
 * USB scanners type the text like a keyboard (often with a trailing Enter) and a person may also type a plain
 * roll number, so parsing accepts both and cleans up the text first.
 */

const SEPARATOR = ':';
const MAX_CODE_LENGTH = 100;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/* ------------------------------ Build ------------------------------ */

/** The text stored in a member's QR code. The slug is lower-cased and the roll number upper-cased. */
export function buildQrPayload(gymSlug: string, rollNo: string): string {
  const slug = gymSlug.trim().toLowerCase();
  const roll = (parseRollNo(rollNo)?.rollNo ?? rollNo.trim()).toUpperCase();
  return `${QR_PREFIX}${SEPARATOR}${slug}${SEPARATOR}${roll}`;
}

/* ------------------------------ Parse ------------------------------ */

export type ScanParseFailure = 'empty' | 'too_long' | 'invalid' | 'wrong_gym';

export type ParsedScanCode =
  | {
      ok: true;
      /** "qr" for GYMORA:<slug>:<roll>, "roll" for a plain roll number. */
      kind: 'qr' | 'roll';
      /** Canonical roll number, for example "GYM-0007". */
      rollNo: string;
      /** Gym slug read from the QR text. Null for a plain roll number. */
      gymSlug: string | null;
    }
  | { ok: false; reason: ScanParseFailure };

/** Removes control characters (a scanner's Enter or Tab) and surrounding spaces. */
function cleanScannedText(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

/**
 * Reads scanned or typed text. Accepts "GYMORA:fitness-scnz:GYM-0007" and "GYM-0007" (case and leading zeros are forgiven).
 * Pass `expectedGymSlug` to reject a card of another gym with reason "wrong_gym".
 */
export function parseScannedCode(raw: string | null | undefined, expectedGymSlug?: string): ParsedScanCode {
  const text = cleanScannedText(raw ?? '');
  if (text === '') return { ok: false, reason: 'empty' };
  if (text.length > MAX_CODE_LENGTH) return { ok: false, reason: 'too_long' };

  const parts = text.split(SEPARATOR).map((part) => part.trim());

  if (parts.length === 3 && (parts[0] ?? '').toUpperCase() === QR_PREFIX) {
    const slug = (parts[1] ?? '').toLowerCase();
    const parsedRoll = parseRollNo(parts[2]);
    if (!SLUG_PATTERN.test(slug) || !parsedRoll) return { ok: false, reason: 'invalid' };
    if (expectedGymSlug && slug !== expectedGymSlug.trim().toLowerCase()) return { ok: false, reason: 'wrong_gym' };
    return { ok: true, kind: 'qr', rollNo: parsedRoll.rollNo, gymSlug: slug };
  }

  if (parts.length === 1) {
    const parsedRoll = parseRollNo(text);
    if (parsedRoll) return { ok: true, kind: 'roll', rollNo: parsedRoll.rollNo, gymSlug: null };
  }

  return { ok: false, reason: 'invalid' };
}

/** True when the text is a card of this gym or a plain roll number. */
export function isValidScanCode(raw: string | null | undefined, expectedGymSlug?: string): boolean {
  return parseScannedCode(raw, expectedGymSlug).ok;
}

/* ------------------------------ Generate ------------------------------ */

export interface QrImageOptions {
  /** Width of the image in px. Default 320. */
  size?: number;
  /** Quiet zone in modules. Default 2. */
  margin?: number;
  /** Colour of the modules. Default near black, which scanners read best on white. */
  dark?: string;
  /** Background colour. Default white. */
  light?: string;
}

const DEFAULT_DARK = '#0C1010';
const DEFAULT_LIGHT = '#FFFFFF';

function toQrOptions(options: QrImageOptions) {
  return {
    errorCorrectionLevel: 'M' as const,
    width: options.size ?? 320,
    margin: options.margin ?? 2,
    color: { dark: options.dark ?? DEFAULT_DARK, light: options.light ?? DEFAULT_LIGHT },
  };
}

/** PNG data URL of the QR code, ready for <img src> or a PDF image. */
export function generateQrDataUrl(payload: string, options: QrImageOptions = {}): Promise<string> {
  return toDataURL(payload, { ...toQrOptions(options), type: 'image/png' });
}

/** SVG markup of the QR code (sharp at any size, good for print). */
export function generateQrSvg(payload: string, options: QrImageOptions = {}): Promise<string> {
  return qrToString(payload, { ...toQrOptions(options), type: 'svg' });
}
