/**
 * App-wide constants for Gymora.
 * Everything is `as const` so values double as TypeScript union types.
 * This file must not import from other project files.
 */

export const APP_NAME = 'Gymora' as const;
export const APP_TAGLINE = 'Smart Gym Management System' as const;

export const APP_TIMEZONE = 'Asia/Karachi' as const;
export const APP_LOCALE = 'en-PK' as const;
export const CURRENCY_CODE = 'PKR' as const;
export const CURRENCY_SYMBOL = 'Rs' as const;

/* ------------------------------ Theme ------------------------------ */

export const THEMES = ['dark', 'light'] as const;
export const DEFAULT_THEME = 'dark' as const;

/** Cookie read by the root layout and written by the theme toggle. */
export const THEME_COOKIE = 'gymora_theme' as const;

/* ------------------------------ Roles ------------------------------ */

export const ROLES = ['owner', 'admin', 'trainer'] as const;

/* ------------------------------ Members ------------------------------ */

/**
 * Sections of the product that can be switched on or off. Karate is OFF for Fitness SCNZ (gym only, for now).
 * Switching it on again brings back the karate pages, belts, karate plans and the karate choice in the forms.
 */
export const FEATURES = {
  karate: false,
  /**
   * The Machines and Gallery sections of the website. They use SAMPLE stock photos until Fitness SCNZ has its own:
   * put the photos in public/images (see public/images/IMAGES.md), then set this to true.
   */
  photoSections: true,
} as const;

export const MEMBER_TYPES = ['gym', 'karate'] as const;

export const MEMBER_TYPE_LABELS = {
  gym: 'Gym',
  karate: 'Karate',
} as const;

export const MEMBER_STATUSES = ['active', 'inactive', 'frozen', 'expired', 'left'] as const;

export const MEMBER_STATUS_LABELS = {
  active: 'Active',
  inactive: 'Inactive',
  frozen: 'Frozen',
  expired: 'Expired',
  left: 'Left',
} as const;

/** Karate students can be male or female, so both values stay. */
export const GENDERS = ['male', 'female'] as const;

/**
 * Gym members are always male. Karate may be male or female.
 * A member of type 'gym' must have gender 'male' (or no gender on old data).
 */
export const GYM_ALLOWED_GENDERS = ['male'] as const;

export const GENDER_LABELS = {
  male: 'Male',
  female: 'Female',
} as const;

/** Roll number format: GYM-0001 / KRT-0001, sequential per gym and type. */
export const ROLL_PREFIX = {
  gym: 'GYM',
  karate: 'KRT',
} as const;

export const ROLL_NUMBER_DIGITS = 4 as const;

/** Memberships ending within this many days show an "expiring soon" warning. */
export const EXPIRING_SOON_DAYS = 7 as const;

/* ------------------------------ Packages ------------------------------ */

export const PACKAGE_DURATIONS = [
  { key: 'monthly', months: 1, label: 'Monthly' },
  { key: 'quarterly', months: 3, label: '3 Months' },
  { key: 'half_yearly', months: 6, label: '6 Months' },
  { key: 'yearly', months: 12, label: 'Yearly' },
] as const;

export const GYM_PLANS = ['starter', 'growth', 'pro'] as const;

export const BATCH_AUDIENCES = ['male', 'female', 'mixed'] as const;

export const BATCH_AUDIENCE_LABELS = {
  male: 'Boys and men',
  female: 'Girls and women',
  mixed: 'Mixed',
} as const;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/* ------------------------------ Gym hours and prices ------------------------------ */

export interface GymSession {
  readonly key: 'morning' | 'evening';
  readonly label: string;
  /** "HH:MM" 24 hour, Asia/Karachi */
  readonly start: string;
  /** "HH:MM" 24 hour. When it is earlier than `start` the session ends on the NEXT calendar day. */
  readonly end: string;
  readonly crossesMidnight: boolean;
}

/** True when the gym never closes (Fitness SCNZ is open 24 hours). The website then says "Open 24 hours". */
export const GYM_OPEN_24H = true as boolean;

/**
 * The two gym sessions the attendance logic works with. For a 24 hour gym they are two halves of the day, so
 * every scan falls inside a session: morning 12 AM - 12 PM, evening 12 PM - 12 AM (ends at midnight, the next day).
 */
export const GYM_SESSIONS: readonly GymSession[] = [
  { key: 'morning', label: 'Morning', start: '00:00', end: '12:00', crossesMidnight: false },
  { key: 'evening', label: 'Evening', start: '12:00', end: '00:00', crossesMidnight: true },
];

export const GYM_WORKING_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const GYM_CLOSED_DAYS: readonly 'sun'[] = [];

/** One line of opening hours for the website. Keep it in sync with GYM_SESSIONS. */
export const GYM_HOURS_TEXT = 'Open 24 hours, every day' as const;

/**
 * Website fallback prices, used only when the database has no package row yet.
 * First payment (admission + first month) is 1000, every month after that is 800.
 */
/** Karate: 6600 at joining (admission 5100 + first month 1500), then 1500 every month. */
export const KARATE_PRICING = {
  firstPayment: 6600,
  monthlyFee: 1500,
  admissionFee: 5100,
} as const;

/** PLACEHOLDER prices: replace with the real Fitness SCNZ fees (also in supabase/seed.sql, or in the app's Settings). */
export const GYM_PRICING = {
  firstPayment: 1000,
  monthlyFee: 800,
  admissionFee: 200,
} as const;

/* ------------------------------ Karate belts ------------------------------ */

/** Belt ladder from lowest to highest. `ink` is the readable text colour on top of the belt colour. */
export const BELTS = [
  { key: 'white', label: 'White', color: '#FFFFFF', ink: '#0C1010' },
  { key: 'yellow', label: 'Yellow', color: '#FFD60A', ink: '#0C1010' },
  { key: 'orange', label: 'Orange', color: '#FF8C00', ink: '#0C1010' },
  { key: 'green', label: 'Green', color: '#2E9E44', ink: '#FFFFFF' },
  { key: 'blue', label: 'Blue', color: '#1E6FD9', ink: '#FFFFFF' },
  { key: 'brown', label: 'Brown', color: '#7A4A21', ink: '#FFFFFF' },
  { key: 'black', label: 'Black', color: '#111111', ink: '#FFFFFF' },
] as const;

export const BELT_KEYS = ['white', 'yellow', 'orange', 'green', 'blue', 'brown', 'black'] as const;

/**
 * Belt exam fee in PKR, by the belt the student is trying for. A student gets the belt that matches how he or she
 * performs; the fee depends on that belt. White is the starting belt, so it has no exam. The owner can still change
 * the amount for one exam when scheduling it.
 */
export const BELT_EXAM_FEES: Readonly<Record<(typeof BELT_KEYS)[number], number>> = {
  white: 0,
  yellow: 1000,
  orange: 2000,
  green: 3000,
  blue: 4000,
  brown: 5000,
  black: 25000,
};

/* ------------------------------ Fees ------------------------------ */

export const FEE_STATUSES = ['paid', 'unpaid', 'partial', 'waived'] as const;

export const FEE_STATUS_LABELS = {
  paid: 'Paid',
  unpaid: 'Unpaid',
  partial: 'Partial',
  waived: 'Waived',
} as const;

export const PAYMENT_METHODS = ['cash', 'easypaisa', 'jazzcash', 'bank'] as const;

export const PAYMENT_METHOD_LABELS = {
  cash: 'Cash',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
  bank: 'Bank transfer',
} as const;

export const MONTH_LABELS_SHORT = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
] as const;

export const MONTH_LABELS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/* ------------------------------ Attendance ------------------------------ */

/**
 * Sessions are derived from the check-in hour (0-23, Asia/Karachi).
 * Night (21 to 5) includes the 00:00 - 01:00 hour of the evening gym session.
 * `gymOpen: false` marks hours when the gym is closed (only a manual entry can land there), so the UI can hide it.
 */
export const SESSIONS = [
  { key: 'morning', label: 'Morning', startHour: 5, endHour: 12, gymOpen: true },
  { key: 'afternoon', label: 'Afternoon', startHour: 12, endHour: 16, gymOpen: false },
  { key: 'evening', label: 'Evening', startHour: 16, endHour: 21, gymOpen: true },
  { key: 'night', label: 'Night', startHour: 21, endHour: 5, gymOpen: true },
] as const;

export const ATTENDANCE_METHODS = ['qr', 'roll', 'manual'] as const;

/** Prefix of the text encoded in member QR codes: GYMORA:<gym_slug>:<roll_no> */
export const QR_PREFIX = 'GYMORA' as const;

/* ------------------------------ Notifications ------------------------------ */

export const WHATSAPP_MODES = ['link', 'api'] as const;

/* ------------------------------ Default settings ------------------------------ */

/** Used when a gym has no settings row yet. Times are 24 hour "HH:MM" in Asia/Karachi. */
export const DEFAULT_SETTINGS = {
  // opening_time = morning start, closing_time = evening end (01:00 means 1 AM of the NEXT day).
  opening_time: '00:00',
  closing_time: '00:00',
  // A 24 hour gym has no closing hour. This is only the daily clean-up of visits somebody forgot to check out of.
  auto_checkout_time: '04:00',
  morning_start: '00:00',
  morning_end: '12:00',
  evening_start: '12:00',
  evening_end: '00:00',
  working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  allow_unpaid_entry: true,
  double_scan_gap_minutes: 2,
  two_scanner_mode: false,
  auto_inactive_enabled: true,
  inactive_after_days: 30,
  inactive_warning_days: 20,
  inactive_final_warning_days: 27,
  apply_to_gym: true,
  apply_to_karate: false,
  exempt_paid_members: false,
  reactivation_requires_new_admission: false,
  fee_due_day: 10,
  fee_reminder_days_before: 3,
  whatsapp_mode: 'link',
} as const;

/** Choices offered in Settings for the auto-inactive rule. */
export const INACTIVE_AFTER_DAYS_OPTIONS = [15, 30, 45, 60] as const;
