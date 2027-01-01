import { z } from 'zod';
import {
  BATCH_AUDIENCES,
  BELT_KEYS,
  GENDERS,
  GYM_ALLOWED_GENDERS,
  GYM_PLANS,
  MEMBER_STATUSES,
  MEMBER_TYPES,
  ROLES,
  WEEKDAYS,
} from '@/constants/config';
import { normalizePkPhone } from '@/lib/utils';

/* ------------------------------ Enumerations ------------------------------ */

export type MemberType = (typeof MEMBER_TYPES)[number];
export type MemberStatus = (typeof MEMBER_STATUSES)[number];
/** Gym members are always 'male'. Karate students can be 'male' or 'female'. */
export type Gender = (typeof GENDERS)[number];
export type BeltKey = (typeof BELT_KEYS)[number];
export type UserRole = (typeof ROLES)[number];
export type GymPlan = (typeof GYM_PLANS)[number];
/** 'male' = boys and men, 'female' = girls and women, 'mixed' = both. */
export type BatchAudience = (typeof BATCH_AUDIENCES)[number];
export type Weekday = (typeof WEEKDAYS)[number];

/* ------------------------------ Database row types ------------------------------ */
/* Dates are ISO strings: "YYYY-MM-DD" for date columns, full ISO for timestamps (UTC). Money is integer PKR. */

/** A gym (tenant). Branding is read from here with Gymora defaults as fallback. */
export interface Gym {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  logo_url: string | null;
  accent_color: string;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  city: string | null;
  facebook_url: string | null;
  map_url: string | null;
  timezone: string;
  plan: GymPlan;
  created_at: string;
}

/** Login user linked to one gym and one role. */
export interface Profile {
  id: string;
  gym_id: string;
  full_name: string;
  role: UserRole;
  phone: string | null;
  email: string | null;
  photo_url: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Package {
  id: string;
  gym_id: string;
  name: string;
  type: MemberType;
  duration_months: number;
  price: number;
  /** Charged once, together with the first month. Missing means 0. The database column is required. */
  admission_fee?: number;
  features: string[];
  is_active: boolean;
  sort_order: number;
  created_at: string;
}

export interface Batch {
  id: string;
  gym_id: string;
  name: string;
  type: MemberType;
  audience: BatchAudience;
  days: Weekday[];
  start_time: string; // "HH:MM" 24 hour
  end_time: string; // "HH:MM" 24 hour. Earlier than start_time means the batch ends after midnight.
  coach_id: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Member {
  id: string;
  gym_id: string;
  roll_no: string;
  type: MemberType;
  name: string;
  guardian_name: string | null;
  phone: string;
  whatsapp: string | null;
  cnic: string | null;
  address: string | null;
  dob: string | null;
  /** Must be 'male' when type is 'gym'. */
  gender: Gender | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  medical_note: string | null;
  photo_url: string | null;
  package_id: string | null;
  batch_id: string | null;
  belt: BeltKey | null;
  join_date: string;
  expiry_date: string | null;
  status: MemberStatus;
  last_attendance_date: string | null;
  inactive_since: string | null;
  inactive_reason: string | null;
  auto_inactive_exempt: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** Member row joined with its package and batch, used by list and profile screens. */
export interface MemberWithRelations extends Member {
  package: Package | null;
  batch: Batch | null;
}

/* ------------------------------ Validation ------------------------------ */

const isoDate = z.iso.date('Use the format YYYY-MM-DD');
const optionalText = (max: number) => z.string().trim().max(max).optional();

const phoneField = z
  .string()
  .trim()
  .min(1, 'Phone number is required')
  .refine((value) => normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number');

const optionalPhoneField = z
  .string()
  .trim()
  .optional()
  .refine((value) => !value || normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number');

/** CNIC or B-Form: 13 digits, dashes optional. */
const optionalCnicField = z
  .string()
  .trim()
  .optional()
  .refine((value) => !value || /^\d{5}-?\d{7}-?\d$/.test(value), 'CNIC / B-Form must be 13 digits');

const gymGenders: readonly Gender[] = GYM_ALLOWED_GENDERS;

/**
 * Input for creating a member (walk-in form and approved online admissions).
 * Empty optional text fields may arrive as "" from forms; the API converts them to null.
 */
export const newMemberSchema = z
  .object({
    type: z.enum(MEMBER_TYPES),
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    guardian_name: optionalText(100),
    phone: phoneField,
    whatsapp: optionalPhoneField,
    cnic: optionalCnicField,
    address: optionalText(300),
    dob: isoDate.optional().or(z.literal('')),
    gender: z.enum(GENDERS).optional(),
    emergency_contact_name: optionalText(100),
    emergency_contact_phone: optionalPhoneField,
    medical_note: optionalText(500),
    photo_url: z.string().trim().max(500).optional(),
    package_id: z.guid('Choose a package'),
    batch_id: z.guid().optional().or(z.literal('')),
    belt: z.enum(BELT_KEYS).optional(),
    join_date: isoDate,
    notes: optionalText(500),
  })
  .refine((value) => value.type !== 'karate' || Boolean(value.guardian_name?.trim()), {
    path: ['guardian_name'],
    message: 'Guardian name is required for karate students',
  })
  .refine((value) => value.type !== 'gym' || !value.gender || gymGenders.includes(value.gender), {
    path: ['gender'],
    message: 'Gym members must be male',
  });

export type NewMemberInput = z.infer<typeof newMemberSchema>;
