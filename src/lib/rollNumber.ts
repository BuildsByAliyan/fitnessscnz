import { MEMBER_TYPES, ROLL_NUMBER_DIGITS, ROLL_PREFIX } from '@/constants/config';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import type { MemberType } from '@/types/member';

/*
 * Roll numbers: GYM-0001 for gym members and KRT-0001 for karate students.
 * They are sequential per gym and type. The database creates them (function next_roll_number plus a trigger
 * on members), so these helpers only format, read and check them, and can ask the database for the next one.
 */

/** A roll number split into its parts. */
export interface ParsedRollNo {
  type: MemberType;
  /** The running number, for example 12 for "GYM-0012". */
  sequence: number;
  /** The canonical text, for example "GYM-0012". */
  rollNo: string;
}

const PREFIX_TO_TYPE: Record<string, MemberType> = {
  [ROLL_PREFIX.gym]: 'gym',
  [ROLL_PREFIX.karate]: 'karate',
};

const ROLL_PATTERN = new RegExp(`^(${MEMBER_TYPES.map((type) => ROLL_PREFIX[type]).join('|')})[-\\s]?(\\d{1,9})$`, 'i');

/** Formats a member type and a running number: formatRollNo('gym', 7) -> "GYM-0007". */
export function formatRollNo(type: MemberType, sequence: number): string {
  const safe = Number.isFinite(sequence) && sequence > 0 ? Math.floor(sequence) : 0;
  return `${ROLL_PREFIX[type]}-${String(safe).padStart(ROLL_NUMBER_DIGITS, '0')}`;
}

/**
 * Reads a roll number typed or scanned by a person. Case, spaces and missing leading zeros are forgiven:
 * "gym-7", "GYM 0007" and "gym0007" all give GYM-0007. Returns null when the text is not a roll number.
 */
export function parseRollNo(text: string | null | undefined): ParsedRollNo | null {
  if (!text) return null;
  const match = ROLL_PATTERN.exec(text.trim());
  if (!match) return null;

  const type = PREFIX_TO_TYPE[(match[1] ?? '').toUpperCase()];
  const sequence = Number(match[2]);
  if (!type || !Number.isSafeInteger(sequence) || sequence < 1) return null;

  return { type, sequence, rollNo: formatRollNo(type, sequence) };
}

/** True when the text is a valid roll number (see parseRollNo for what is accepted). */
export function isValidRollNo(text: string | null | undefined): boolean {
  return parseRollNo(text) !== null;
}

/** The canonical form of a roll number ("gym-7" -> "GYM-0007"), or null when it is not valid. */
export function normalizeRollNo(text: string | null | undefined): string | null {
  return parseRollNo(text)?.rollNo ?? null;
}

/** Which member type a roll number belongs to, or null when it is not valid. */
export function rollNoType(text: string | null | undefined): MemberType | null {
  return parseRollNo(text)?.type ?? null;
}

/**
 * Server helper: asks the database for the next free roll number of a gym and type (owner and admin only).
 * Normally nothing needs to call this, because inserting a member without a roll_no lets the database fill it.
 * Use it to show a preview. The number is not reserved until a member row is saved.
 */
export async function getNextRollNo(
  supabase: GymoraSupabaseClient,
  gymId: string,
  type: MemberType,
): Promise<string> {
  const { data, error } = await supabase.rpc('next_roll_number', { p_gym_id: gymId, p_type: type });

  if (error) throw new Error(`Could not create a roll number: ${error.message}`);
  if (typeof data !== 'string' || !isValidRollNo(data)) {
    throw new Error('The database returned an invalid roll number.');
  }
  return data;
}
